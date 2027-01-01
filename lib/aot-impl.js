'use strict';
const { compileFunction } = require('./compile-fn');

// All ahead-of-time (AOT) code generation lives here so the default and browser
// entries can stay free of `fs`, `path`, and `__dirname`.
// Browser bundles get `lib/aot.browser.js` instead (see package.json `browser`
// field), which throws if anyone tries to call an AOT function from the browser.
//
// Public surface (called by index.js and ata-validator/build):
//   toStandalone(validator)
//   toStandaloneModule(validator, opts)
//   bundle(Validator, schemas, opts)
//   bundleStandalone(Validator, schemas, opts)
//   bundleCompact(Validator, schemas, opts)
//   loadBundle(Validator, mods, schemas, opts)

const { compileToJSCodegenWithErrors, compileToJSCodegen, compileToJSCombined } = require('./js-compiler');
// A module's text is put together and rewritten here with the schema's own
// text in the alphabet of lib/schema-text.js, as the generators write it:
// every value written below goes in through `heldValue`, and the text is
// turned back once, where a writer hands it out (`finished`).
const { held, heldValue, heldText, plain, minifiedLength, NAME_TAIL, DECLINE } = require('./schema-text');
// The import specifier of a runtime. The build's own placeholder, which it
// replaces when it writes the file (lib/aot-build.js), is the one text the
// rewrite looks for and stays as it is.
const specifier = (s) => (/^__ATA_[A-Z_]+__$/.test(s) ? JSON.stringify(s) : heldValue(s));
const VALID_RESULT = Object.freeze({ valid: true, errors: Object.freeze([]) });
const { buildTargetedPositionMap } = require('./data-positions');
const { schemaHash } = require('./schema-hash');
const ATA_VERSION = require('./version');

// The emitters write what the code generator produces, so they register it.
// The browser build loads the generator on demand, once a validator is hot,
// and until it had, bundleStandalone() compiled every schema to a null
// validator without an error: a page calling it got an empty module. Done at
// the first call rather than at load, where a loader that evaluates every
// require first (esm.sh) would hand over the generator half built.
let _codegenReady = false;
function needCodegen() {
  if (_codegenReady) return;
  const core = require('./validator-core.js');
  // ata-validator/aot on its own: no entry has given the core its platform.
  if (!core._internals.host) core._internals.host = require('./host.js');
  if (!core._codegenRegistered()) core._registerCodegen(require('./codegen-engine.js'));
  _codegenReady = true;
}
const safeRegexEngineSource = () => require('./safe-regex').engineSource();
// The verdict a written module carries: compiled again with the cheap-first
// property order (opts.cheapFirst in lib/js-compiler.js), which the runtime
// Validator does not use. The validator's own compile where that one is not
// plain generated code (custom keywords, the closure engine) or declines.
function buildJsFn (v, checks) {
  const jsFn = v._jsFn;
  // `checks`: what an extension asks beside the schema, as lib/js-compiler.js
  // takes it (`woven`). Null where the walk could not take every one of them:
  // never a verdict with one left out.
  if (checks) {
    if (!jsFn || v._engine !== 'codegen' || v._keywords) return null;
    // They were read from a schema: this one, or they belong elsewhere.
    if (JSON.stringify(checks.schema) !== JSON.stringify(v._schemaObj)) return null;
    let o = null;
    try { o = compileToJSCodegen(checks.root, schemaMapOf(v), v._userFormats || undefined, { cheapFirst: true, full: true, written: true, woven: checks }); } catch { o = null; }
    if (!o || typeof o._source !== 'string') return null;
    // Its values are constructors, which the module names as globals.
    o._closures = (o._closures || []).filter((c) => !checks.names.includes(c.name));
    o._globals = checks.names.map((n, i) => `const ${n} = ${checks.globals[i]};\n`).join('');
    return o;
  }
  if (!jsFn || v._engine !== 'codegen' || v._keywords || v._usesKeywords) return jsFn;
  let o = null;
  try { o = compileToJSCodegen(v._schemaObj, schemaMapOf(v), v._userFormats || undefined, { cheapFirst: true }); } catch { o = null; }
  return o && typeof o._source === 'string' ? o : jsFn;
}

// Embedded verbatim in standalone modules so the output file has no runtime
// dependency on ata-validator. ASCII fast-path plus surrogate-aware slow path.
const { shareReports } = require('./bundle-errors');
const _CP_LEN_SOURCE = require('./shared-scanners').CP_LEN_SOURCE;
// The count as the error generator writes it (lib/js-compiler-errors.js).
const ERROR_CP_LEN = 'const _cpLen=(s,e=s.length)=>{for(let i=0;i<e;i++)if((s.charCodeAt(i)&64512)===55296){let n=0;for(const _ of s)n++;return n}return s.length}';

// The linear-time regex engine, embedded in standalone modules whose patterns
// need it so the output does not depend on ata-validator at run time. The text
// is the engine's own function (lib/safe-regex.js), called once for the
// `__ataSafeRe` the emitted code uses. No fs, path or __dirname, so this is
// safe in browser bundles, and the engine has no eval or new Function, so the
// embed is CSP-safe.
let _safeRegexEmbed = null;
function getSafeRegexEmbed() {
  if (_safeRegexEmbed === null) {
    _safeRegexEmbed = 'const __ataSafeRe = (' + safeRegexEngineSource() + ')().compileSafe;';
  }
  return _safeRegexEmbed;
}

// Returns the engine embed when any supplied compiled function references the
// safe matcher (jsFn._usesSafeRe), else an empty string so non-pattern modules
// pay zero bytes.
function safeRePrelude(...fns) {
  return fns.some((f) => f && f._usesSafeRe) ? getSafeRegexEmbed() + '\n' : '';
}

// Serialize the closure variables a compiled function referenced (regexes,
// sets, lookup tables, preprocessor functions) into declarations for load
// scope. Regex lines are no longer inlined into _source, so every emitter
// must declare them exactly once outside the emitted function; inlining them
// in the body recompiled the pattern on every call.
function closureDeclLines(jsFn, declKW) {
  const kw = declKW || 'const';
  const lines = [];
  if (!jsFn || !jsFn._closures || jsFn._closures.length === 0) return lines;
  for (const { name, val } of jsFn._closures) {
    if (Array.isArray(val)) { lines.push(`${kw} ${name} = ${heldValue(val)};`); continue; }
    if (val && val.__ataSafe) {
      lines.push(`${kw} ${name} = __ataSafeRe(${heldValue(val.source)});`);
    } else if (val instanceof RegExp) {
      const flags = val.flags;
      lines.push(`${kw} ${name} = new RegExp(${heldValue(val.source)}${flags ? ', ' + heldValue(flags) : ''});`);
    } else if (val instanceof Set) {
      lines.push(`${kw} ${name} = new Set(${heldValue([...val])});`);
    } else if (typeof val === 'function') {
      // new Function('_ppv', body) — extract body from toString()
      const str = val.toString();
      const m = str.match(/^function[^(]*\([^)]*\)\s*\{([\s\S]*)\}$/);
      const body = m ? m[1].trim() : str;
      lines.push(`${kw} ${name} = function(_ppv) { ${held(body)} };`);
    }
  }
  return lines;
}

// A validator can enforce more than its schema says. `withKeywords` from
// @ata-project/keywords wraps an instance's entry points, and a wrapper
// declares that by setting `_externalChecks`. The emitters below build their
// module from the compiled schema alone, so a wrapped instance would emit a
// module that accepts documents the validator itself rejects. Refuse instead.
// Declining to compile is recoverable. A module that wrongly accepts is not.
// A patternFallback function is the caller's code, which a module that imports
// nothing has no way to call. `'reject'` needs nothing here: the validator
// refused such a pattern when it was built.
function refusePatternCallback(opts) {
  if (opts && typeof opts.patternFallback === 'function') { const fallback = require('./pattern-fallback'); fallback.module(opts); }
}
function assertEmittable(validator, fnName) {
  refusePatternCallback(validator._options);
  if (validator._usesKeywords) {
    throw new Error(fnName + ': a schema that uses custom keywords cannot be compiled into a standalone module (option "keywords")');
  }
  if (validator._externalChecks) {
    throw new Error(fnName + ': this validator enforces checks that are not in its schema, so a standalone module would be weaker than the validator it came from. Those checks come from a wrapper such as withKeywords() from @ata-project/keywords, and JSON Schema has no spelling for them. Compile the unwrapped validator if the extra checks are not needed.');
  }
}

// --- Standalone pre-compilation ---
// Generate a JS module string that can be written to a file.
// On next startup, load with Validator.fromStandalone() -- zero compile time.
function toStandalone(validator) {
  assertEmittable(validator, 'toStandalone');
  validator._ensureCompiled();
  const jsFn = validator._jsFn;
  if (!jsFn || !jsFn._source) return null;
  const src = jsFn._source;
  const hybridSrc = jsFn._hybridSource || '';
  const preambleSrc = jsFn._preambleSource || '';

  // Also capture error function source for zero-compile standalone load
  const jsErrFn = compileToJSCodegenWithErrors(
    typeof validator._schemaObj === 'object' ? validator._schemaObj : {},
    null,
    null,
    { noOrdinal: true },
  );
  const errSrc = jsErrFn && jsErrFn._errSource ? jsErrFn._errSource : '';
  // The schema's errorMessage, put into every rejected result the module
  // hands to Validator.fromStandalone (messagesSkeleton).
  const msgText = messagesSkeleton(validator);
  if (msgText !== null && !errSrc) throw noDetail('toStandalone');

  const closureSrc = closureDeclLines(jsFn).join('\n');
  if (msgText !== null) {
    return `// Auto-generated by ata-validator ${ATA_VERSION}, do not edit
'use strict';
${_CP_LEN_SOURCE}
${safeRePrelude(jsFn, jsErrFn)}${preambleSrc}
${closureSrc ? closureSrc + '\n' : ''}${messagesRuntime('const')}const _ataMsg = _ataMsgFor(${msgText});
const boolFn = function(d) {
  ${src}
};
const hybridFactory = function(R, E) {
  const h = function(d) {
    ${hybridSrc}
  };
  return function(d) { return _ataMsg(h(d)); };
};
const _errFn = function(d, _all) {
  ${errSrc}
};
const errFn = function(d, _all) { return _ataMsg(_errFn(d, _all)); };
module.exports = { boolFn, hybridFactory, errFn };
`;
  }
  return `// Auto-generated by ata-validator ${ATA_VERSION}, do not edit
'use strict';
${_CP_LEN_SOURCE}
${safeRePrelude(jsFn, jsErrFn)}${preambleSrc}
${closureSrc ? closureSrc + '\n' : ''}const boolFn = function(d) {
  ${src}
};
const hybridFactory = function(R, E) {
  return function(d) {
    ${hybridSrc}
  };
};
${errSrc ? `const errFn = function(d, _all) {\n  ${errSrc}\n};` : 'const errFn = null;'}
module.exports = { boolFn, hybridFactory, errFn };
`;
}

// --- Fully standalone module ---
// Generates a self-contained module that can be imported directly without
// pulling in ata-validator at runtime. Browser bundle gets only the
// generated validator (~2 KB typical) instead of the 165 KB compiler.
//
//   import { validate, isValid } from './user-validator.mjs'
//   if (isValid(data)) { ... }
//
// format: 'esm' | 'cjs'. Default 'esm'.
// abortEarly: if true, invalid result is a shared stub; smaller output.

// Custom format functions in standalone output.
//
// 'embed' (default) writes each function's source into the module through
// Function#toString. That only works for a plain function: one that closes
// over nothing and is not rewritten by a coverage or transpile step (istanbul
// injects `cov_` counters; a bundler may hoist helpers). The check below
// rejects those at build time with a named error instead of emitting a module
// that throws on first use.
//
// 'inject' writes no function source. The module exports `setFormats(map)`
// and each format is looked up from that registry when a value is checked,
// so the caller supplies the functions at load time.
// The format name a helper name was made from (js-compiler.js ufName):
// `_uf_` and the name with every character outside [A-Za-z0-9_] written as
// `$` and four hex digits.
function formatFromName(name) {
  return plain(name).slice(4).replace(/\$([0-9a-f]{4})/g, (m, h) => String.fromCharCode(parseInt(h, 16)));
}
function emitFormatDecls(closures, mode, declKW) {
  if (!closures || closures.length === 0) return { decls: '', exportsSetFormats: false };
  if (mode === 'inject') {
    let out = `${declKW} __formats = Object.create(null);\n`;
    out += `function setFormats(map) { for (const k in map) __formats[k] = map[k]; }\n`;
    for (const { name, format } of closures) {
      const key = heldValue(format === null ? formatFromName(name) : format);
      out += `${declKW} ${name} = function (v) { const f = __formats[${key}]; if (typeof f !== 'function') throw new Error('ata: format ' + ${key} + ' is not registered; call setFormats({ [' + ${key} + ']: fn }) before validating'); return f(v); };\n`;
    }
    return { decls: out, exportsSetFormats: true };
  }
  let out = '';
  for (const { name, fn, format } of closures) {
    const src = fn.toString();
    const label = format === null ? name : format;
    if (/\bcov_[A-Za-z0-9_$]+\b/.test(src)) {
      throw new Error(`ata: custom format "${label}" is instrumented for coverage and cannot be embedded; use { formatMode: 'inject' } and register it with setFormats() at load time`);
    }
    try {
      // eslint-disable-next-line no-new-func
      compileFunction('return (' + src + ')');
    } catch {
      throw new Error(`ata: custom format "${label}" has no standalone source (a bound function, a class method, or a native); use { formatMode: 'inject' } and register it with setFormats() at load time`);
    }
    // The function's text is the caller's: written as it is, and not read.
    let text;
    try { text = held(src); } catch (e) { if (e !== DECLINE) throw e; throw new Error(`ata: custom format "${label}" holds a character of the Unicode private use area U+E000 to U+E0FF in its source and cannot be embedded; use { formatMode: 'inject' } and register it with setFormats() at load time`); }
    out += `${declKW} ${name} = ${text};\n`;
  }
  return { decls: out, exportsSetFormats: false };
}

const { cloneExprHeld: cloneExprFor } = require('./clone-emit');

// The schema-source frames the error function names, as `__ataSS[i]`. Each
// is built once, frozen, from a [line, col, text index] row, with every source
// line's text written once. Frozen, so sharing one object between reads is safe.
function sourceFrameDecls(frames, schemaFile) {
  if (!frames || frames.size === 0) return '';
  const texts = [];
  const textIndex = new Map();
  const rows = [];
  // The rows come from the caller's `sourceMap` option. A line or column that
  // is not an integer is written as 0: written as given, a string in one ran
  // as code when the module loaded.
  const int = (n) => (Number.isInteger(n) ? n : 0);
  for (const f of frames.values()) {
    const text = typeof f.text === 'string' ? f.text : '';
    let i = textIndex.get(text);
    if (i === undefined) { i = texts.length; texts.push(text); textIndex.set(text, i); }
    rows[f.index] = `[${int(f.line)},${int(f.col)},${i}]`;
  }
  return `const __ataSF = ${heldValue(schemaFile)};\n` +
    `const __ataSL = ${heldValue(texts)};\n` +
    `const __ataSS = [${rows.join(',')}].map((r) => Object.freeze({ file: __ataSF, line: r[0], col: r[1], text: __ataSL[r[2]] }));\n`;
}

// The one-pass function as the module's error path. The runtime's validate()
// becomes this function once a validator's errors are read (compileToJSCombined):
// it checks and collects in one walk, with a verdict per subtree so an
// accepted subtree is never collected over. The module used to carry the
// older collector instead, which walked everything and built every path: on
// a 175 KB SchemaStore schema and a 15 KB document with two errors, 61 microseconds
// against 12 for this function (a report from a config validator measured
// 2 to 2.7x against the default validator on 84 to 234 KB schemas, and
// guessed at the position pass, which costs 11). The program's closure
// values are written out as declarations, the runtime helpers it shares
// with every other program as their source, and a oneOf/anyOf branch
// verdict compiled on its own as a module of its own inside an IIFE. Null
// where a value has no source form (a custom format, a keyword check), and
// the module keeps the older collector.
// The schemas a reference may name, which the error generators need as well.
function schemaMapOf(v) { return v._schemaMap?.size ? v._schemaMap : null; }
const jsonLiteral = (value) => loadAotOrder().jsonLiteral(value);
const errorProbe = (v) => compileToJSCodegenWithErrors(typeof v._schemaObj === 'object' ? v._schemaObj : {}, schemaMapOf(v), v._userFormats, null);
function onePassCore(validator, opts) {
  if (validator._userFormats && Object.keys(validator._userFormats).length) return null;
  const schemaObj = typeof validator._schemaObj === 'object' ? validator._schemaObj : null;
  if (schemaObj === null) return null;
  let emit;
  try {
    emit = compileToJSCombined(schemaObj, VALID_RESULT, schemaMapOf(validator), null, {
      // runtimeShape: the program the runtime runs, literal for literal (the
      // other shape of this generator is not what validate() runs and is
      // not held to the suite); the codes and links its literals leave out
      // are added once in _ER below.
      moduleShape: true, emit: true, runtimeShape: true, noCounting: true,
      // An ordered module's list is handed out as the program left it.
      listAsWalked: !!(opts && (opts.order === true || opts.plainErrors === true)),
      resultShape: { Rejection: function (e) { this.valid = false; this.errors = e; }, empty: Object.freeze([]), sort: (e) => e, fallback: () => ABORT_SHAPE, verdict: null },
    });
  } catch { return null; }
  if (!emit || typeof emit !== 'object') return null;
  const rt = require('./combined-runtime');
  const { DEQ_HELPER, PTR_ESC_HELPER, OWN_HELPER_CODE } = require('./js-compiler')._helperSources;
  // The helpers' source without their comments and indentation.
  const compact = (fn) => fn.toString().replace(/^\s*\/\/.*$/mg, '').replace(/\n\s*/g, '\n').replace(/\n+/g, '\n');
  const decls = [];
  const args = [];
  const own = new Set();
  const addOwn = (n) => { if (own.has(n)) return; own.add(n); if (n === '_h' || n === '_hall') addOwn('_hop'); if (n === '_ok') { addOwn('_PN'); addOwn('_hop'); } decls.push(OWN_HELPER_CODE[n]); };
  let usesSafeRe = emit.usesSafeRe, usesCollapse = false, srtAt = -1, hasA = false;
  for (let i = 0; i < emit.names.length; i++) {
    const name = emit.names[i], val = emit.values[i];
    if (name === 'R') { args.push('VALID'); continue; }
    if (name === '_cpLen') { args.push('_cpLen'); continue; }
    if (name === '__ataSafeRe') { usesSafeRe = true; args.push('__ataSafeRe'); continue; }
    if (name === '_A') { hasA = true; decls.push('const _A={mo:true,lo:-1,on:0,os:[]};'); args.push('_A'); continue; }
    if (name === '_ap') { decls.push(compact(rt.multiBranch) + '\nconst _ap=' + compact(rt.ap) + ';'); args.push('_ap'); continue; }
    if (name === '_sr') { decls.push('const _sr=' + compact(rt.sr) + ';'); args.push('_sr'); continue; }
    // The checked sort compares with the reader, which a module has no use for.
    if (name === '_srX') { args.push('null'); continue; }
    // Rejections: the plain shape every module reports, with the code and the
    // documentation link the runtime would derive from the keyword.
    if (name === '_ER') { args.push('_ER'); continue; }
    if (name === '_EE') { args.push('Object.freeze([])'); continue; }
    if (name === '_SRT') { srtAt = args.length; args.push('function(e){return e}'); continue; }
    if (name === '_FB') { args.push('function(){return ABORT}'); continue; }
    if (name === '_VF') { args.push('null'); continue; }
    if (name === '_PN') { addOwn('_PN'); args.push('_PN'); continue; }
    if (name === '_OP' || name === '_gp' || name === '_S') { addOwn('_PN'); args.push(name); continue; }
    if (name === '_hop' || name === '_h' || name === '_ok' || name === '_hall' || name === '_xk') { addOwn(name); args.push(name); continue; }
    if (name === '_pe') { decls.push(PTR_ESC_HELPER); args.push('_pe'); continue; }
    if (name === '_deq') { decls.push(DEQ_HELPER); args.push('_deq'); continue; }
    if (name === '_anT') { decls.push('function _anT(){return true}'); args.push('_anT'); continue; }
    if (name === '_anF') { decls.push('function _anF(){return false}'); args.push('_anF'); continue; }
    if (name === '_rb') { decls.push('function _rb(S,m){if(S.length!==m)S.length=m}'); args.push('_rb'); continue; }
    if (name === '__ataCollapse' || name === '__ataMulti') { usesCollapse = true; args.push(name); continue; }
    const expr = serializeClosure(val, name);
    if (expr === null) return null;
    decls.push(`const ${name}=${expr};`);
    args.push(name);
  }
  if (usesCollapse) decls.unshift(require('./branch-collapse').embedSource());
  // The sort the program hands a list to when it cannot order it itself
  // (`_sr` in lib/combined-runtime.js: more than sixteen errors, a site whose
  // place it does not know, a collapsed error with several branch errors).
  // The runtime's reader answers there, and a module has no reader: it left
  // every such list as it came. A module with `plainErrors`, whose errors are
  // handed out as they are, now sorts by the places the program recorded
  // when the program knows every one (each append names a literal place of
  // zero or more; a negative one is unknown or shared, `_so` is one handed to
  // a shared definition's function by its caller): the long lists.
  // Where it does not know them, see `orderImport` below.
  let orderHook = false;
  const emitCode = emit.source;
  const placesKnown = (() => {
    if (usesCollapse || !hasA) return false;
    const appends = emitCode.split('_ap(_A,').length - 1;
    const exact = (emitCode.match(/_ap\(_A,_e,(?:(?!_ap\(_A,)[^])*?,\d+\)\)/g) || []).length;
    return appends === exact && !/,-\d+\)\)|\b_so\b/.test(emitCode);
  })();
  if (opts && opts.plainErrors === true && srtAt !== -1) {
    // A program of at most sixteen sites and no loop never reports more than
    // sixteen errors, and orders every list itself: it gets nothing (a form
    // of a few fields is that program).
    if (placesKnown && emitCode.split('_ap(_A,').length - 1 <= 16 && !/\b(?:for|while)\s*\(/.test(emitCode)) { /* orders itself */ }
    else if (placesKnown) args[srtAt] = 'function(e){const n=e.length,o=_A.os,x=[];if(n!==_A.on)return e;for(let i=0;i<n;i++){if(o[i]<0)return e;x.push(i)}x.sort((a,b)=>o[a]-o[b]||a-b);return x.map((i)=>e[i])}';
    // The older collector's sort carries the ranks in other schemas.
    else if (loadAotOrder().reached(schemaObj, validator._schemaMap).size > 0) return null;
    // Otherwise, where the caller names it (`orderImport`), the module imports
    // the sort and its wrapper hands it the schema (`order`, below): the
    // rank is then in a page once, however many modules need it, and in none
    // that do not.
    else if (typeof opts.orderImport === 'string') { orderHook = true; args[srtAt] = 'function(e){return _ataSK===null?e:_ataOrdered(_ataSK,e)}'; }
  }
  const core = `${decls.join('\n')}\nreturn (function(${emit.names.join(',')}){${emit.source}})(${args.join(',')});`;
  // The keywords and formats the program can report, for the code table.
  const keywords = new Set(), formats = new Set();
  for (const m of core.matchAll(/keyword:'([A-Za-z$]+)'/g)) keywords.add(m[1]);
  // A format's name is the schema's text, held between the generator's quotes.
  for (const m of core.matchAll(/format:'([^']*)'/g)) { const f = plain(m[1]); if (/^[A-Za-z0-9-]+$/.test(f)) formats.add(f); }
  return { core, usesSafeRe, keywords, formats, orderHook };
}
// The error program the runtime runs for a validator whose errors are read,
// as the text of a function of `_R`, the helpers lib/server-errors.js hands
// it. `form`: 'rich', 'plain' (`richErrors: false`) or 'issue' (the issues of
// `~standard`). Null where the generator writes none for this schema, or one
// that holds a value with no text.
function serverProgram(validator, form) {
  if (validator._userFormats && Object.keys(validator._userFormats).length) return null;
  const schemaObj = validator._schemaObj;
  if (schemaObj === null || typeof schemaObj !== 'object') return null;
  const sites = new Map();
  let emit;
  try {
    emit = compileToJSCombined(schemaObj, VALID_RESULT, schemaMapOf(validator), null, { moduleShape: true, emit: true, runtimeShape: true, read: true, rich: form === 'plain' ? false : form === 'issue' ? 'issue' : true, sites });
  } catch { return null; }
  if (!emit || typeof emit !== 'object') return null;
  const decls = [], args = [];
  const shared = require('./server-errors').HELPERS;
  const given = new Map();
  const give = (name, text) => { given.set(name, text); args.push(name); };
  const { pathMaker } = require('./js-compiler-errors')._internal;
  for (let i = 0; i < emit.names.length; i++) {
    const name = emit.names[i], val = emit.values[i];
    if (name === 'R') { give(name, '_R.VALID'); continue; }
    if (name === '_A') { give(name, '_R.state()'); continue; }
    if (name === '_cpLen') { give(name, '_R.cpLen'); continue; }
    if (name === '__ataSafeRe') { give(name, '_R.__ataSafeRe'); continue; }
    // A helper, found by what it is and not by the name the program gives it.
    const known = val !== null && (typeof val === 'function' || typeof val === 'object') ? Object.keys(shared).find((k) => shared[k] === val) : undefined;
    if (known !== undefined) { give(name, `_R.${known}`); continue; }
    let text;
    if (sites.has(val)) text = `_R.site(${sites.get(val).map((x) => x === undefined ? 'void 0' : heldValue(x)).join(',')})`;
    else if (val !== null && typeof val === 'object' && Array.isArray(val.text) && pathMaker(val.make)) text = `_R.kept(${heldValue(val.text)},${heldValue(pathMaker(val.make))},${heldValue(pathMaker(val.far))})`;
    else if (Array.isArray(val) && /^_ph\d/.test(name)) text = `_R.path(${heldValue(val)})`;
    else if (typeof val === 'function' && typeof val._source !== 'string') return null;
    else {
      text = serializeClosure(val, name);
      if (text !== null && typeof val === 'object' && val !== null && Object.isFrozen(val)) text = `_R.frozen(${text})`;
    }
    if (text === null) return null;
    decls.push(`const ${name}=${text};`);
    args.push(name);
  }
  // A pattern among the values is written as a call of the engine as well.
  given.set('__ataSafeRe', '_R.__ataSafeRe');
  // A branch or a definition written as a function of its own reads the helpers
  // too, so a helper one of them names is declared ahead of them all; the others
  // are only handed to the program.
  const text = decls.join('\n');
  let head = '';
  for (const [name, from] of given) {
    if ((name === '__ataSafeRe' && emit.usesSafeRe) || new RegExp(`(?<![\\w$.])${name.replace(/\$/g, '\\$&')}(?![\\w$])`).test(text)) head += `const ${name}=${from};`;
    else if (args.includes(name)) args[args.indexOf(name)] = from;
  }
  return { text: `(_R)=>{${head}${text}\nreturn (function(${emit.names.join(',')}){${emit.source}})(${args.join(',')})}`, noPairs: emit.noPairs };
}

// A validator written for a server, where a check's speed counts and a page's
// bytes do not: the verdict toStandaloneModule writes, and the programs the
// runtime builds its errors with, built at the first rejection whose errors
// are read. validate() answers as the runtime's does, down to the rejection
// that holds its errors back until then. The helpers come from
// ata-validator/compiled-server.
//   plain     the errors of `richErrors: false`
//   checks    an extension's checks, written into the verdict (buildJsFn)
//   issues    false where nothing reads `~standard`: its program is left out
//   verdictOnly  `isValid` alone; the module then imports nothing
//   more      the text of a function that lists the errors of those checks,
//             or null; they follow the schema's own
// Null where any part cannot be written.
function serverModuleText(validator, opts) {
  const { plain: isPlain = false, verdictOnly = false, issues: wantsIssues = true, checks = null, more = null, target } = opts || {};
  if (!verdictOnly && (checks === null) !== (more === null)) throw new Error('serverModuleFor: checks and more go together');
  let verdict = withPatternTables(toStandaloneModule, 1)(validator, { format: 'esm', abortEarly: true, source: false, target, checks });
  if (verdict === null) return null;
  const at = verdict.indexOf('\nconst _w = ');
  const tail = verdict.indexOf('\nfunction isValid(data) { return _v[0](data); }\n');
  if (at < 0 || tail < at || verdict.includes('applyDefaults')) return null;
  verdict = verdict.slice(0, at);
  if (verdictOnly) return `${verdict}\nexport const isValid = _v[0];\n`;
  const errors = serverProgram(validator, isPlain ? 'plain' : 'rich');
  if (errors === null) return null;
  const issues = wantsIssues ? serverProgram(validator, 'issue') : null;
  return `${verdict}
export const isValid = _v[0];
export const validate = /*#__PURE__*/ _ataServer(isValid, {
plain: ${isPlain}, noPairs: ${errors.noPairs},
schema: () => JSON.parse(${jsonLiteral(validator._schemaObj)}),
errors: ${errors.text},
issues: ${issues === null ? 'null' : issues.text},
more: ${more === null ? 'null' : heldText(more)},
});
`.replace("'use strict';\n", "'use strict';\nimport { server as _ataServer } from 'ata-validator/compiled-server';\n");
}

// A closure value as source: a pattern, a name set, a frozen error literal,
// or a verdict compiled on its own (compileToJSCodegen output, which carries
// its source and its own closures). Null for anything else.
function serializeClosure(val, name) {
  if (val === null || val === undefined) return String(val);
  if (val && val.__ataSafe) return `__ataSafeRe(${heldValue(val.source)})`;
  if (val instanceof RegExp) return `new RegExp(${heldValue(val.source)}${val.flags ? ', ' + heldValue(val.flags) : ''})`;
  if (val instanceof Set) return `new Set(${heldValue([...val])})`;
  // A name-to-index table, as the error walk of an object with many optional
  // properties reads its keys through (genCodeCNode).
  if (val instanceof Map) { try { return `new Map(${heldValue([...val])})`; } catch { return null; } }
  if (Array.isArray(val)) return heldValue(val);
  if (typeof val === 'function') {
    if (typeof val._source !== 'string') return null;
    const inner = [];
    if (val._closures) {
      for (const { name: n, val: v } of val._closures) {
        if (n === '__ataSafeRe') continue;
        const e = serializeClosure(v, n);
        if (e === null) return null;
        inner.push(`const ${n}=${e};`);
      }
    }
    return `(function(){${inner.join('\n')}\n${val._preambleSource || ''}return function(d){${val._source}}})()`;
  }
  if (typeof val === 'object') {
    // A frozen error literal of a static site: it gets its code and link
    // here, once, since the module runs in strict mode and could not add
    // them to a frozen object when it is reported.
    let v = val;
    if (typeof val.keyword === 'string' && typeof val.schemaPath === 'string' && val.code === undefined) {
      // The same rule as enrich (lib/enrich-error.js): a property that
      // dependentRequired asks for is `required` with code ATA7005.
      const c = val.keyword === 'required' && val.schemaPath.endsWith('/dependentRequired') ? 'ATA7005' : require('./error-codes').codeFor(val.keyword, val.params && val.params.format);
      if (c !== null) v = Object.assign({ code: c }, val, { docUrl: 'https://ata-validator.com/e/' + c });
    }
    // Only an error literal is frozen. Any other object is state the program
    // writes to (the sampling record of a key walk, {m, c, n, s}): frozen, a
    // write threw in the module's strict mode and the document was reported
    // invalid.
    const lit = typeof val.keyword === 'string' && typeof val.schemaPath === 'string';
    try { const t = heldValue(v); if (t === undefined) return null; return lit ? `Object.freeze(${t})` : `(${t})`; } catch { return null; }
  }
  if (typeof val === 'number' || typeof val === 'boolean' || typeof val === 'string') return heldValue(val);
  return null;
}
// keyword -> code for the one-pass module's rejections (lib/error-codes.js),
// holding only the keywords and formats the program can report.
function codeTableSource(keywords, formats) {
  const { CODES } = require('./error-codes');
  const byKw = {}, byFmt = {};
  // The same first-writer rule as codeFor in lib/error-codes.js.
  for (const code of Object.keys(CODES).sort()) {
    const c = CODES[code];
    if (keywords.has(c.keyword) && byKw[c.keyword] === undefined) byKw[c.keyword] = code;
    if (c.keyword === 'format' && c.format && formats.has(c.format) && byFmt[c.format] === undefined) byFmt[c.format] = code;
  }
  return `const _ataKw = ${JSON.stringify(byKw)};\nconst _ataFmt = ${JSON.stringify(byFmt)};\nfunction _ataCode(k, f) { if (k === 'format' && f) { const h = _ataFmt[f]; return h === undefined ? 'ATA3099' : h; } const h = _ataKw[k]; return h === undefined ? null : h; }\n`;
}

const ABORT_SHAPE = Object.freeze({ valid: false, errors: Object.freeze([Object.freeze({ code: 'ATA9000', message: 'validation failed', keyword: '__abort_early__', path: '' })]) });

// patternProperties keys are tested as validation tests them: on the
// linear engine where validation uses it, the platform RegExp otherwise.
// Called without a matcher, the embedded pass took the RegExp for every
// pattern, and a key that backtracks cost seconds there. A module whose
// declaration names __ataSafeRe carries the engine (callers check).
// Each pattern is a call on its literal, built on the first key it tests, so a
// module with pattern tables finds every one (applyPatternTables). Null where
// every key goes to the platform RegExp.
function keyMatcherText(embedded) {
  const { useSafeEngine } = require('./js-compiler')._internal;
  const safe = new Set();
  const seen = new Set();
  const walk = (n) => {
    if (n === null || typeof n !== 'object' || seen.has(n)) return;
    seen.add(n);
    if (!Array.isArray(n) && n.patternProperties && typeof n.patternProperties === 'object' && !Array.isArray(n.patternProperties)) {
      for (const k of Object.keys(n.patternProperties)) if (useSafeEngine(k)) safe.add(k);
    }
    for (const k of Object.keys(n)) walk(n[k]);
  };
  walk(embedded);
  if (safe.size === 0) return null;
  return `(p) => { switch (p) { ${[...safe].map((k) => `case ${heldValue(k)}: return __ataSafeRe(${heldValue(k)});`).join(' ')} default: return keyPattern(p); } }`;
}

// The runtime's defaults pass (preprocessSource in lib/codegen-engine.js),
// over the schema the runtime builds it from, as a function the module
// exports as applyDefaults. Not called by validate(): the runtime fills
// defaults before checking only under `useDefaults: true`, and a module
// cannot see that option, so the caller who wants that answer calls
// applyDefaults(data) first. Empty where the schema has no
// default, or where the pass declines it (a schema object containing itself).
const targetsOf = (schema) => require('./interpreter-core')._refInternals.targetsOf(schema);
// A closure pass is built by the module, on its first call, from the schema
// text it embeds and with the functions it carries, and the reader of
// references among them (lib/local-refs.js) is not the one that decided here
// whether there is a pass (targetsOf above, the interpreted engine's). Where
// the two part, the module's builder gives null and the module throws on the
// call: a definition named `#` did that to removeAdditional. So the pass is
// built here once more, the way the module will build it, and a schema it
// does not come out of is refused by the build. `make(schema, target)` is
// the module's call with the build's key matcher.
function passBuilds(what, embedded, make) {
  const parsed = JSON.parse(JSON.stringify(embedded));
  let pass = null;
  try { pass = make(parsed, require('./local-refs').targetsOf(parsed)); } catch {}
  if (pass === null) throw new Error(`toStandaloneModule: ${what} cannot be compiled into a standalone module for this schema: the pass is not built from the schema text the module carries; validate with the runtime Validator`);
}
function defaultsDecl(validator) {
  const { resolveSchemaForPreprocess } = require('./validator-core')._internals;
  const schema = resolveSchemaForPreprocess(validator._schemaObj, validator._schemaMap);
  let src = null;
  try { src = require('./codegen-engine').preprocessHeld(schema, { useDefaults: true }); } catch {}
  if (src !== null) return `function applyDefaults(d) {\n${src}\n}\n`;
  // The generated pass declines a recursive reference and keys matched by
  // patterns; the runtime fills those with the closure pass, so the module
  // carries it, as its own text (lib/defaults.js), with its schema less the
  // descriptive keywords, `default` kept. Built on the first call.
  const defaults = require('./defaults');
  if (defaults.buildDefaultsApplier(schema, targetsOf(schema)) === null) return '';
  const embedded = require('./schema-strip').stripAnnotationsKeepingDefaults(schema);
  passBuilds('applyDefaults', embedded, (doc, target) => defaults.buildDefaultsApplier(doc, target));
  const text = jsonLiteral(embedded);
  const match = keyMatcherText(embedded);
  const build = `(s) => buildDefaultsApplier(s, targetsOf(s)${match === null ? '' : ', ' + match})`;
  return `const _ataDefaults = (function () {\nconst MAX_DEPTH = ${defaults.MAX_DEPTH};\n${loadAotOrder().take('local-refs.js', ['uriOf', 'targetsOf'])}\n${loadAotOrder().take('defaults-core.js', ['buildDefaultsApplier', 'isObj', 'entriesOf', 'setOwn', 'reachGraph', 'holdsDefault', 'reachesDefault', 'keyPattern', 'copyOf', 'endless', 'compileNode'])}\nreturn ${build};\n})();\n` +
    `let _ataFill;\nfunction applyDefaults(d) { (_ataFill || (_ataFill = _ataDefaults(JSON.parse(${text}))))(d); }\n`;
}

// The closure coercion pass (lib/mutators.js) as a module carries it, built on
// the first call, or null where the schema has nothing to convert.
function coercionDecl(schema, wrap, patternOf) {
  if (require('./mutators').buildCoercer(schema, wrap, targetsOf(schema), patternOf) === null) return null;
  const embedded = require('./schema-strip').stripAnnotationsKeepingDefaults(schema);
  passBuilds('coerceTypes', embedded, (doc, target) => require('./mutators').buildCoercer(doc, wrap, target, patternOf));
  const text = jsonLiteral(embedded);
  const { take } = loadAotOrder();
  return `const _ataCoercer = (function () {\nconst MAX_DEPTH = ${require('./defaults').MAX_DEPTH};\n${take('local-refs.js', ['uriOf', 'targetsOf'])}\n${take('defaults-core.js', ['isObj', 'entriesOf', 'reachGraph', 'keyPattern'])}\n${take('branch-facts.js', ['fitsType', 'typesOf', 'inPlace', 'scalarsOf', 'branchFacts', 'admits'])}\n${take('mutators.js', ['convertTo', 'coerceTo', 'reachesCoercion', 'buildCoercer', 'coercePlace', 'coerceInner'])}\nreturn (s) => buildCoercer(s, ${wrap}, targetsOf(s), ${keyMatcherText(embedded) || 'keyPattern'});\n})();\n` +
    `let _ataCo;\nfunction _ataCoerce(d) { (_ataCo || (_ataCo = _ataCoercer(JSON.parse(${text}))))(d); }\n`;
}

// The closure pass of removeAdditional as a module's own text, for a schema
// the generated pass declines and for 'failing', or null when it has nothing
// to remove. The subschemas 'failing' asks about are modules in the module,
// handed out in the order the pass asks for them, which is the order it asked
// in here: over a copy that holds each object once for each place it stands
// in, as the parsed text does. An object two places shared was asked about
// once here and twice there.
function removalDecl(validator, schema, mode) {
  const { heldBy, buildRemover } = require('./remove-additional');
  const internals = require('./validator-core')._internals;
  const Validator = validator.constructor;
  const checks = [];
  const compiled = class { constructor(s, o) { this.v = new Validator(s, o); } isValidObject() { checks.push(this.v); return true; } };
  const held = heldBy(schema, validator._schemaMap, compiled, validator._options || {});
  const from = new Map();
  const spread = (v) => {
    if (v === null || typeof v !== 'object') return v;
    const out = Array.isArray(v) ? v.map(spread) : Object.fromEntries(Object.entries(v).map(([k, x]) => [k, spread(x)]));
    from.set(out, v);
    return out;
  };
  const tree = spread(schema);
  if (buildRemover(tree, targetsOf(tree), internals._removalPattern, mode, (sub) => held(from.get(sub))(undefined)) === null) return null;
  const texts = checks.map((v) => {
    const kept = _regexScanners;
    let text;
    try { text = toStandaloneModule(v, { format: 'cjs', abortEarly: true }); } finally { _regexScanners = kept; }
    if (text === null) throw new Error("toStandaloneModule: removeAdditional: 'failing' cannot be compiled into a standalone module for this schema: an additionalProperties schema has no generated check; validate with the runtime Validator");
    return `(function () {\nconst module = { exports: {} };\n${text}\nreturn module.exports.isValid;\n})()`;
  });
  const embedded = require('./schema-strip').stripAnnotationsKeepingDefaults(schema);
  // The module hands its checks out in the order its pass asks for them: as
  // many must be asked for as were written.
  let asked = 0;
  passBuilds('removeAdditional', embedded, (doc, target) => { const pass = buildRemover(doc, target, internals._removalPattern, mode, () => { asked++; return () => true; }); return pass !== null && asked === checks.length ? pass : null; });
  const text = jsonLiteral(embedded);
  const { take } = loadAotOrder();
  return { decl: `const _ataRemover = (function () {\nconst MAX_DEPTH = ${require('./defaults').MAX_DEPTH};\n${take('local-refs.js', ['uriOf', 'targetsOf'])}\n${take('defaults-core.js', ['isObj', 'entriesOf', 'reachGraph', 'keyPattern'])}\n${take('branch-facts.js', ['fitsType', 'typesOf', 'inPlace', 'scalarsOf', 'branchFacts', 'admits'])}\n${take('remove-additional.js', ['buildRemover', 'pointed', 'shutFalse', 'shutAll', 'closed', 'deletes', 'matchesAny', 'compileNode'])}\nconst checks = [${texts.join(',\n')}];\nlet n = 0;\nreturn (s) => buildRemover(s, targetsOf(s), ${keyMatcherText(embedded) || 'keyPattern'}, ${JSON.stringify(mode)}, () => checks[n++]);\n})();\n` +
    `let _ataRm;\nfunction _ataRemove(d) { (_ataRm || (_ataRm = _ataRemover(JSON.parse(${text}))))(d); }\n` };
}

// What a bundled validator runs on the data before it checks it, for the
// options the caller of bundleStandalone named: the runtime's pass for
// `coerceTypes`, `removeAdditional` and `useDefaults: true`, as one generated
// function (preprocessSource), in the runtime's order. A bundle used to leave
// coerceTypes and removeAdditional out without a word, and then rejected what
// the runtime accepts. Where the generated pass declines (a recursive
// reference, keys matched by patterns) the module carries the closure pass for
// coerceTypes as its own text, as applyDefaults does; where the declined part is
// removeAdditional's and the runtime would change the data, there is nothing
// to carry it in, and the bundle refuses. `useDefaults` alone runs applyDefaults.
// Returns { decl, call }, the call naming the data parameter `arg`.
function bundlePreprocess(validator, opts, fillDecl, label, arg = 'd') {
  const coerceTypes = opts && opts.coerceTypes ? opts.coerceTypes : false;
  const removeAdditional = opts && opts.removeAdditional ? opts.removeAdditional : false;
  const useDefaults = !!(opts && opts.useDefaults === true);
  if (!coerceTypes && !removeAdditional) return { decl: '', call: useDefaults && fillDecl ? `applyDefaults(${arg});` : '' };
  const internals = require('./validator-core')._internals;
  // A bundle registers each of its schemas for the others; for the passes a
  // schema is not among the documents registered with it, as at runtime.
  const own = validator._schemaObj, others = new Map(validator._schemaMap);
  for (const [id, s] of others) if (s === own || (own && own.$id !== undefined && s && s.$id === own.$id)) others.delete(id);
  const schema = internals.resolveSchemaForPreprocess(own, others);
  let src = null;
  try { src = require('./codegen-engine').preprocessHeld(schema, { coerceTypes, removeAdditional, useDefaults }); } catch { src = null; }
  if (src !== null) return { decl: `function _ataPre(d) {\n${src}\n}\n`, call: `_ataPre(${arg});` };
  let removal = null;
  if (removeAdditional) {
    try { removal = require('./codegen-engine').preprocessHeld(schema, { removeAdditional }); } catch {}
    removal = removal === null ? removalDecl(validator, schema, removeAdditional) : { decl: `function _ataRemove(d) {\n${removal}\n}\n` };
  }
  const coercer = coerceTypes ? coercionDecl(schema, coerceTypes === 'array', internals._removalPattern) : null;
  if (coercer !== null || removal !== null) {
    // The runtime's order: 'failing' asks whether a value holds, so it goes last.
    const steps = [coercer === null ? '' : '_ataCoerce(d);\n', useDefaults && fillDecl ? 'applyDefaults(d);\n' : ''];
    if (removal !== null) steps.splice(removeAdditional === 'failing' ? 2 : 0, 0, '_ataRemove(d);\n');
    return { decl: `${coercer === null ? '' : coercer}${removal === null ? '' : removal.decl}function _ataPre(d) {\n${steps.join('')}}\n`, call: `_ataPre(${arg});` };
  }
  return { decl: '', call: useDefaults && fillDecl ? `applyDefaults(${arg});` : '' };
}

// Custom error messages (`errorMessage`), carried into a written module. The
// Validator replaces an error's message in a layer over its error pipeline
// (lib/error-messages.js): the owner of each error is found by walking the
// schema along the error's schemaPath, and its errorMessage picks the text.
// A module did not carry that layer, so every message the schema's author
// wrote was replaced by the default one, without a word. The module now
// carries the same three functions, as their own text so the two cannot
// drift, and the part of the schema they walk: every path that leads to an
// `errorMessage` key, and nothing else. A walk that leaves that part ends on
// a node without an errorMessage in both copies, so the message is the same.
// A schema without the keyword gets no text at all, and its module is the
// one it was before.
function messagesSkeleton(validator) {
  const root = validator._schemaObj;
  if (root === null || typeof root !== 'object') return null;
  // `seen` only stops a walk around a cycle; a schema object that contains
  // itself is refused by every writer before this, as it has no text form.
  const seen = new Set();
  const prune = (n) => {
    if (n === null || typeof n !== 'object' || seen.has(n)) return undefined;
    seen.add(n);
    let out;
    if (Array.isArray(n)) {
      for (let i = 0; i < n.length; i++) {
        const c = prune(n[i]);
        if (c !== undefined) { if (out === undefined) out = []; out[i] = c; }
      }
    } else {
      for (const k of Object.keys(n)) {
        const c = k === 'errorMessage' ? n[k] : prune(n[k]);
        if (c === undefined) continue;
        if (out === undefined) out = {};
        Object.defineProperty(out, k, { value: c, enumerable: true, writable: true, configurable: true });
      }
    }
    seen.delete(n);
    return out;
  };
  const skel = prune(root);
  if (skel === undefined) return null;
  return jsonLiteral(skel);
}
// A schema with errorMessage whose error code the generators decline: the
// module would report every failure as the one ATA9000 error, without the
// messages. Refused by name instead.
const noDetail = (label, a) => new Error(`${label}: ${a ? 'a' : 'this'} schema has errorMessage, and error detail could not be generated for it, so every failure would be the single ATA9000 error without those messages; validate with the runtime Validator`);
// The shared part: `_ataMsgFor(text)` returns the function that puts the
// messages into a rejected result, the schema part parsed on its first use.
function messagesRuntime(declKW) {
  const em = require('./error-messages');
  return `${declKW} _ataMsgFor = (function () {\n${em.resolveOwner.toString()}\n${em.pickMessage.toString()}\n${em.applyErrorMessages.toString()}\n` +
    'return function (text) { let root = null; return function (r) { if (!r || r.valid !== false || !r.errors || !r.errors.length) return r; if (root === null) root = JSON.parse(text); const e = applyErrorMessages(r.errors, root); return e === r.errors ? r : { valid: false, errors: e }; }; };\n})();\n';
}

let _regexScanners = [];
// A program text cut at its top-level declarations: [{ text, names, runs }],
// `runs` where statements that are not declarations follow the declaration (a
// loop that fills a table). null where the text is not one this reads for
// certain, a template with `${}` among them. Strings, comments and regular
// expressions are one token each, so a brace inside one does not count.
const TOKEN = new RegExp(/\s+|\/\/.*|\/\*[^]*?\*\/|"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'|`(?:[^`\\$]|\\.)*`/.source + '|[\\w$' + NAME_TAIL + ']+|[^\\x00-\\x7f]+|[^"\'`]', 'y');
const REGEX = /\/(?!\*)(?:[^/\\[\n]|\\.|\[(?:[^\]\\\n]|\\.)*\])+\/\w*/y;
const WORD = /^[\w$]/;
function topLevelParts(text) {
  const parts = [];
  let part = null;
  let depth = 0;
  let prev = ';';
  let declaring = false; // inside a const, let or var at the top level
  let naming = false;    // the next token is the name declared
  for (let i = 0; i < text.length;) {
    // Whether an operand is over here: a `/` divides then, and `function`
    // starts a declaration, with or without a semicolon before it.
    const over = /^[\w$)\]}"'`/\u0080-\uffff]/.test(prev) && !/^(?:return|typeof|case|in|of|void|delete|else)$/.test(prev);
    TOKEN.lastIndex = REGEX.lastIndex = i;
    const m = (!over && REGEX.exec(text)) || TOKEN.exec(text);
    if (m === null) return null;
    const t = m[0];
    const at = i;
    i += t.length;
    if (/^(?:\s|\/[/*])/.test(t)) continue;
    if (depth === 0) {
      const kw = /^(?:const|let|var)$/.test(t);
      if (kw || (t === 'function' && (!declaring || over))) {
        if (part !== null) part.text = text.slice(part.at, at);
        parts.push(part = { at, text: '', names: [], runs: false });
        declaring = kw;
        naming = true;
      } else if (part === null || (naming && !WORD.test(t))) return null;
      else if (naming) {
        part.names.push(t);
        naming = false;
      } else if (declaring && t === ',') naming = true;
      else if (WORD.test(t) && (/^(?:for|if|while|do|try|switch)$/.test(t) || (!declaring && /[;}]/.test(prev)))) part.runs = true;
      if (t === ';') declaring = false;
    }
    if (/^[([{]$/.test(t)) depth++;
    else if (/^[)\]}]$/.test(t) && --depth < 0) return null;
    prev = t;
  }
  if (part !== null) part.text = text.slice(part.at);
  return depth !== 0 ? null : parts;
}

const VALID_SOURCE = `const VALID = Object.freeze({ valid: true, errors: Object.freeze([]) });
`;
const ABORT_SOURCE = `const ABORT = Object.freeze({
  valid: false,
  errors: Object.freeze([Object.freeze({
    code: 'ATA9000',
    message: 'validation failed',
    keyword: '__abort_early__',
    path: '',
  })]),
});
`;

const WORDS = new RegExp('[\\w$' + NAME_TAIL + ']+', 'g');
const wordsOf = (t) => new Set(t.match(WORDS));
// (text) => the parts it reads, directly or through others, in their order.
function readsOf(parts) {
  const owner = new Map(parts.flatMap((p) => p.names.map((n) => [n, p])));
  const ownersOf = (t) => [...wordsOf(t)].map((w) => owner.get(w)).filter(Boolean);
  const edges = new Map(parts.map((p) => [p, ownersOf(p.text)]));
  // Statements after a declaration may fill what another one declares: the
  // two stay together.
  for (const p of parts) if (p.runs) for (const q of [...edges.get(p)]) edges.get(q).push(p);
  return (text) => {
    const seen = new Set(ownersOf(text));
    for (const p of seen) for (const q of edges.get(p)) seen.add(q);
    return parts.filter((p) => seen.has(p));
  };
}
const textOf = (parts) => parts.map((p) => p.text.trim() + '\n').join('');

// How many names a module's verdict may hand its errors before the list
// costs a page more than the closed scope saves it.
const SCOPE_NAMES = 10;
// Past this many characters a module fills most of gzip's 32 KB window by
// itself, and the next one no longer finds it there.
const SCOPE_CHARS = 20000;

// A module's program in two closed scopes, one for the verdict with its
// helpers and one for the errors. A bundler renames top-level names apart
// from every other module's, so ten modules came out as ten different texts;
// names in a closed scope are renamed alike, and gzip then finds the second
// module in the first. Two scopes rather than one, so a page that imports
// `isValid` alone still drops the errors. null: the module keeps its
// declarations at the top level.
function scopedCore(reach, src, errors, validBody) {
  // Every declaration goes to the scope that reads it: the verdict's where the
  // verdict does, the errors' where only they do. A bundler drops an unread
  // function at the top level of a module and keeps it inside another one.
  const verdict = reach(src);
  const errorDecls = textOf(reach(errors).filter((p) => !verdict.includes(p)));
  const errorWords = wordsOf(errorDecls + errors);
  const used = verdict.flatMap((p) => p.names).filter((n) => errorWords.has(n));
  if (used.length > SCOPE_NAMES) return null;
  const list = ['_fn', ...used].join(',');
  const text = `const _v = /*#__PURE__*/ (function() {
${textOf(verdict)}const _fn = function(d) {
  ${src}
};
return [${list}];
})();
const _w = /*#__PURE__*/ (function() {
${VALID_SOURCE}${errors === '' ? ABORT_SOURCE : ''}const [${list}] = _v;
${errorDecls}${errors}return function(data) { ${validBody}; };
})();
function isValid(data) { return _v[0](data); }
function validate(data) { return _w(data); }`;
  return text.length > SCOPE_CHARS ? null : text;
}

// The same two scopes with validate() as one program (lib/module-program.js):
// each stands alone, so a page that calls one of the two functions carries one
// walk of the schema. Null where that program is not written for the schema.
function programCore(schema, reach, src, ordinals, orderDecl) {
  const program = require('./module-program').moduleProgram(schema, { ordinals });
  if (program === null) return null;
  const parts = topLevelParts(_CP_LEN_SOURCE + '\n' + program.decls);
  if (parts === null) return null;
  const verdict = `const _v = /*#__PURE__*/ (function() {
${textOf(reach(src))}return function(d) {
  ${src}
};
})();
`;
  const validate = `const _w = /*#__PURE__*/ (function() {
${VALID_SOURCE}${textOf(readsOf(parts)(program.body))}${orderDecl}return function(d) {
let _e=null;
${program.body}return _e===null?VALID:{valid:false,errors:${orderDecl === '' ? '_e' : '_ataOrder(_e)'}};
};
})();
function isValid(data) { return _v(data); }
function validate(data) { return _w(data); }`;
  // A page that calls one of the two drops the other, so each is measured alone.
  return Math.max(verdict.length, validate.length) > SCOPE_CHARS ? null : verdict + validate;
}

const NO_DETAIL = 'error detail could not be generated for this schema; failures report the single ATA9000 error (the verdict is exact). The runtime Validator gives the detail.';
function toStandaloneModule(validator, opts) {
  _regexScanners = [];
  let text = standaloneModuleText(validator, opts);
  if (typeof text !== 'string') return text;
  // A module that does not take the scanner calls the expression the code
  // generator registered beside it (`_psN` is `_reN`'s scanner): the text an
  // earlier version wrote.
  text = asExpressions(text, _regexScanners);
  return opts && opts.target === 'node' ? require('./v8-forms').moduleText(text) : text;
}
function asExpressions(text, names) {
  for (const name of names) text = text.split(name + '(').join('_re' + name.slice(3) + '.test(');
  return text;
}
function standaloneModuleText(validator, opts) {
  assertEmittable(validator, 'toStandaloneModule');
  validator._ensureCompiled();
  const jsFn = buildJsFn(validator, opts && opts.checks);
  if (!jsFn || !jsFn._source) return null;
  const format = (opts && opts.format) || 'esm';
  // A compact module (toCompactModule) carries the verdict and its schema, and
  // takes its errors from the shared runtime at this import specifier.
  const errorRuntime = opts && typeof opts._errorRuntime === 'string' ? opts._errorRuntime : null;
  const vopts = validator._options || {};
  // The validator's own options that shape its results are the module's
  // too: under `abortEarly` it hands out the stub, under `richErrors: false`
  // the plain errors (as `plainErrors` writes them). `verbose` adds each
  // error's parentSchema, which a module does not carry: refused by name.
  // A module used to take none of them and answer as a default validator.
  if (vopts.verbose) throw new Error('toStandaloneModule: the validator has verbose: true, and a module does not carry parentSchema; write the module from a validator without verbose');
  const abortEarly = !!(opts && opts.abortEarly) || vopts.abortEarly === true || errorRuntime !== null;
  const source = !!(opts && opts.source);
  const sourceMap = opts && opts.sourceMap ? opts.sourceMap : null;
  const schemaFile = opts && opts.schemaFile ? opts.schemaFile : null;
  // The validator's own coerceTypes and removeAdditional run before every
  // check, as they do in the validator; a module used to leave them out and
  // reject what the validator accepts. Its defaults are filled before every
  // check under `useDefaults: true` (below, once the module's defaults pass
  // is known); otherwise validate() leaves the data as it is and the module
  // exports applyDefaults for a caller who wants them.
  let pre = bundlePreprocess(validator, { coerceTypes: vopts.coerceTypes, removeAdditional: vopts.removeAdditional }, '', 'toStandaloneModule', 'data');
  // The schema's errorMessage, for a module that hands out errors (an
  // abort-early module hands out the stub, which no message replaces).
  const msgText = abortEarly && errorRuntime === null ? null : messagesSkeleton(validator);
  const src = jsFn._source;

  let errCore = '';
  let jsErrFn = null;
  const sourceFrames = new Map();
  // Schema-source frames are attached by the older collector only; a module
  // built with them keeps it. Otherwise the one-pass function takes the
  // error path when asked for (`onePass: true`) and when the older collector
  // declines the schema, where the module reported one stub error before.
  // Not by default elsewhere: the one-pass program carries a verdict per
  // subtree and a counting copy per branch, and its module is 1.3 to 1.7
  // times the older one, gzipped, which a bundle notices more than it
  // notices a rejected document's cost. A build that validates large
  // documents against large schemas asks for it.
  let onePass = null;
  let ordered = false;
  // `plainErrors`: the errors in the runtime's `richErrors: false` shape, as
  // the one-pass program writes them before codes and links are stamped on.
  // A wrapper that hands them out as they are (ata-validator/compiled-plain)
  // then carries no error pipeline of its own.
  // A validator with `richErrors: false` gets the plain errors too, from
  // whichever generator the module would have used.
  const plainAsked = !!(opts && opts.plainErrors === true);
  const plainErrors = plainAsked || (vopts.richErrors === false && !abortEarly);
  const wantOnePass = plainAsked || (opts && opts.onePass === true) ? 'always' : (opts && opts.onePass === false) ? 'never' : 'auto';
  // Asked for explicitly, the one-pass function wins over schema-source
  // frames, which `ata compile` writes by default outside production; the
  // caller is told, since it asked for both.
  if (wantOnePass === 'always' && source && sourceMap && schemaFile) {
    if (opts && typeof opts.onWarning === 'function') opts.onWarning('schema-source frames are not written with the one-pass error function; the module carries the one-pass function and no frames (pass --no-source to silence this)', { kind: 'source-frames' });
  }
  if (!abortEarly && (wantOnePass === 'always' || !(source && sourceMap && schemaFile)) && wantOnePass !== 'never') {
    let errLen = 1;
    if (wantOnePass === 'auto') {
      const probe = errorProbe(validator);
      errLen = probe && probe._errSource ? probe._errSource.length : 0;
    }
    if (wantOnePass === 'always' || errLen === 0) onePass = onePassCore(validator, opts);
  } else if (msgText !== null && !abortEarly && wantOnePass === 'auto') {
    // Schema-source frames keep the older collector. Where it declines a
    // schema with errorMessage, the module would carry neither the errors
    // nor the messages: the one-pass function is taken instead, without the
    // frames, and the caller is told.
    const probe = errorProbe(validator);
    if (!(probe && probe._errSource)) {
      onePass = onePassCore(validator, opts);
      if (onePass !== null && opts && typeof opts.onWarning === 'function') opts.onWarning('schema-source frames are not written: the older error collector declines this schema, and its errorMessage needs error detail, so the module carries the one-pass function and no frames', { kind: 'source-frames' });
    }
  }
  if (onePass !== null && plainErrors) {
    errCore = `const _ER = function(e) { this.valid = false; this.errors = e; };\n` +
      `const _vC = (function() {\n${onePass.core}\n})();\n`;
  } else if (onePass !== null) {
    errCore = `function _ataStamp(e) { for (let i = 0; i < e.length; i++) { const x = e[i]; if (x.code === undefined) { const c = x.keyword === 'required' && typeof x.schemaPath === 'string' && x.schemaPath.endsWith('/dependentRequired') ? 'ATA7005' : _ataCode(x.keyword, x.params && x.params.format); if (c !== null) { x.code = c; x.docUrl = 'https://ata-validator.com/e/' + c; } } else if (x.docUrl === undefined) x.docUrl = 'https://ata-validator.com/e/' + x.code; if (x.branchErrors !== undefined) _ataStamp(x.branchErrors); } }\n` +
      `const _ER = function(e) { _ataStamp(e); this.valid = false; this.errors = e; };\n` +
      `${codeTableSource(onePass.keywords, onePass.formats)}const _vC = (function() {\n${onePass.core}\n})();\n`;
  } else if (!abortEarly) {
    // With `order: true` the module hands its errors out in the runtime's
    // order (lib/aot-order.js); without it, in the collector's, as it always
    // did, since the sort costs every module bytes (12.6% over SchemaStore's,
    // gzipped, most of it the key skeleton of schemas with references) and a
    // reader that sorts (fromCompiled) does not need it. Where the module
    // sorts by each error site's ordinal, the collector writes it (`_o`).
    const schemaForErrors = typeof validator._schemaObj === 'object' ? validator._schemaObj : {};
    // A module with `plainErrors` whose one-pass program has no source form
    // (a closure value that cannot be written out) takes this collector. Its
    // errors are then put in the runtime's order and lose their code and
    // link below, as the module promises: they came out in the collector's
    // order with both, which is not what `richErrors: false` answers (there
    // only a collapsed anyOf or oneOf error keeps its code).
    ordered = !!(opts && opts.order === true) || plainErrors;
    const noOrdinal = !ordered || !loadAotOrder().wantsOrdinals(schemaForErrors);
    jsErrFn = compileToJSCodegenWithErrors(
      schemaForErrors,
      schemaMapOf(validator),
      validator._userFormats,
      (source && sourceMap && schemaFile) ? { sourceMap, schemaFile, frames: sourceFrames, noOrdinal } : { noOrdinal },
    );
    const errSrc = jsErrFn && jsErrFn._errSource ? jsErrFn._errSource : '';
    if (errSrc && jsErrFn._errFactory) {
      // The helpers (patterns, name sets, definition and branch functions) are
      // built once, not on every call. With $defs the
      // cycle guard's state sits beside them, so a call made while one is
      // running takes a function from a fresh factory call.
      // Built on the first error read rather than at import, so a page that
      // only ever accepts pays nothing for them at load.
      const fac = jsErrFn._errFactory;
      errCore = jsErrFn._errGuarded
        ? `const _mkErr = function() {\n  ${fac}\n};\nlet _errMain = null;\nlet _errBusy = false;\nconst errFn = function(d, _all) { if (_errBusy) return _mkErr()(d, _all); if (_errMain === null) _errMain = _mkErr(); _errBusy = true; try { return _errMain(d, _all); } finally { _errBusy = false; } };\n`
        : `const _mkErr = function() {\n  ${fac}\n};\nlet _errMain = null;\nconst errFn = function(d, _all) { return (_errMain || (_errMain = _mkErr()))(d, _all); };\n`;
    } else if (errSrc) {
      errCore = `const errFn = function(d, _all) {\n  ${errSrc}\n};\n`;
    } else if (msgText !== null) {
      // Every failure would be the one ATA9000 error, with none of the
      // messages the schema's author wrote: refused by name instead.
      throw noDetail('toStandaloneModule');
    } else if (opts && typeof opts.onWarning === 'function') {
      // The caller asked for error detail and is not getting it: the error
      // generator declined this schema (unevaluated* and a few other shapes),
      // and a standalone module has no interpreted engine to fall back to the
      // way the runtime validator does. The module still ships, with the
      // verdict exact, but every failure reports the single ATA9000 stub.
      // Silence here cost a user a debugging session; hence the channel.
      // The second argument names which capability degraded, so a build that
      // requested several can tell this warning from a parse decline instead
      // of treating any warning as "errors degraded".
      opts.onWarning(
        NO_DETAIL,
        { kind: 'error-detail' }
      );
    }
  }

  // Schema-source frames are baked as literals inside each emitted error so
  // consumers don't need a runtime lookup. We still expose the schema file
  // as a sentinel constant when --source is on — handy for introspection
  // and visible in source graphs. With --no-source, the constant is omitted
  // entirely so size budgets and grep-based "is this source-mapped?" checks
  // both work.
  const schemaSourceConst = (source && schemaFile)
    ? `const __ATA_SCHEMA_SOURCE__ = ${heldValue({ file: schemaFile })};\n` + sourceFrameDecls(sourceFrames, schemaFile)
    : '';

  // Serialize closure vars referenced in _fn body: regex, sub-validators, sets.
  let closureDecls = '';
  {
    const lines = closureDeclLines(jsFn);
    if (lines.length) closureDecls = lines.join('\n') + '\n';
    if (jsFn._globals) closureDecls = jsFn._globals + closureDecls;
  }

  // A few helpers are self-contained and named the same wherever they appear,
  // the email check being the big one at about 2.7 KB. The boolean function
  // and the error function each hoisted their own copy, so every module that
  // used a format carried it twice. They are declared once at module scope
  // here and removed from both bodies. Everything else in the preamble stays
  // where it is: emitConstant and the generated branch checks name things per
  // compilation, and two of them at module scope would collide.
  const sharedDecls = [];
  {
    const seen = new Set();
    for (const fn of [jsFn, jsErrFn]) {
      if (!fn || !fn._sharedHelpers) continue;
      for (const h of fn._sharedHelpers) if (!seen.has(h)) { seen.add(h); sharedDecls.push(h); }
    }
    if (sharedDecls.length && errCore) {
      for (const h of sharedDecls) errCore = errCore.split(h).join('');
    }
  }
  // Both functions count code points the same way under one name. The
  // module declares it once and the errors read that one.
  if (errCore && onePass === null) errCore = errCore.replace(ERROR_CP_LEN, '');
  // A module asks for every error, so a check never stops the walk. Only the
  // functions of anyOf and oneOf branches are asked for less. Two modules of a
  // page compress as one where the first lies within gzip's 32 KB, and these
  // returns were a tenth of the errors' text.
  if (onePass === null && !errCore.includes('_bpth')) errCore = errCore.split('});if(!_all)return{valid:false,errors:_e}').join('})');
  // A compact module takes the URI walk from the runtime it imports rather
  // than carrying the factory's text (about 1.3 KB gzipped per module).
  let usesUriWalk = false;
  // The texts as hoisted, which the preamble filter below matches against.
  const sharedHoisted = sharedDecls.slice();
  if (errorRuntime !== null && sharedDecls.length) {
    const fs0 = require('./formats-source');
    const full = fs0.uriHelperSource('_uri');
    for (let i = 0; i < sharedDecls.length; i++) {
      if (sharedDecls[i] === full) { sharedDecls[i] = fs0.uriHelperCompactSource('_uri'); usesUriWalk = true; }
    }
  }
  // The email check a self-contained module carries is its own text
  // (lib/module-email.js); a compact one takes the runtime's.
  if (errorRuntime === null) for (let i = 0; i < sharedDecls.length; i++) if (sharedDecls[i].startsWith('function _em(')) sharedDecls[i] = require('./module-email').EMAIL_HELPER;
  const sharedBlock = sharedDecls.length ? sharedDecls.join('\n') + '\n' : '';

  // Hoisted oneOf/anyOf branch checks live in the boolean fn's preamble (the
  // runtime emits them before the function). The standalone module must declare
  // them at module scope too, or _fn references undefined names (e.g. _af1_b0).
  const sharedSet = new Set(sharedHoisted);
  // A pattern read by its automaton (lib/pattern-scanners.js): a compact
  // module takes the scanner from the runtime it imports, which holds it once
  // for every module of the build. A standalone module, which would carry the
  // automaton's text alone, gets the pattern's expression back as the code
  // generator wrote it before (`_psN(x)` becomes `_psN.test(x)` below).
  let usesPatternScanner = false;
  const regexScanners = _regexScanners;
  const scanners = require('./pattern-scanners');
  const compactPart = (part) => {
    const m = /^const (_ps\d+)=([\s\S]*)$/.exec(part);
    if (m === null) return part;
    const texts = require('./pattern-texts.js');
    const i = texts.findIndex((p) => scanners.scannerFor(p) === m[2]);
    if (i < 0) return part;
    // Only the runtime `ata build` writes beside its modules (its placeholder
    // specifier, replaced at write time) holds the scanners, and only where a
    // schema needs one; ata-validator/error-runtime does not hand them out
    // (every bundle would carry them), so any other module drops the scanner
    // and calls the expression.
    if (errorRuntime !== '__ATA_ERROR_RUNTIME__') { regexScanners.push(m[1]); return null; }
    usesPatternScanner = true;
    return `const ${m[1]}=_ataPatternScanner(${i})`;
  };
  const preambleParts = jsFn._preambleParts
    ? jsFn._preambleParts.filter((part) => !sharedSet.has(part)).map(compactPart).filter((part) => part !== null)
    : null;
  const preambleBody = preambleParts !== null
    ? (preambleParts.length ? preambleParts.join('\n  ') + '\n  ' : '')
    : (jsFn._preambleSource || '');
  const preambleDecls = preambleBody || (jsFn._preambleGuard || '')
    ? (jsFn._preambleParts ? (jsFn._preambleGuard || '') + preambleBody : preambleBody) + '\n'
    : '';

  // User-supplied format functions are referenced as _uf_<name> by both the
  // boolean (_fn) and error (errFn) bodies. Embed them via Function#toString
  // so the standalone module stays self-contained.
  const fmt = emitFormatDecls(jsFn._formatClosures, opts && opts.formatMode, 'const');
  const formatDecls = fmt.decls;

  // A compact module takes the linear-time pattern engine from the runtime,
  // which carries it anyway, instead of embedding a copy (2.9 KB gzipped,
  // minified) in every module that has a pattern the platform RegExp does not
  // run.
  let usesSafeRe = errorRuntime !== null && ((jsFn && jsFn._usesSafeRe) || (jsErrFn && jsErrFn._usesSafeRe));
  let compactCore = '';
  // A compact module's defaults pass: built by the runtime from the schema
  // the module embeds for its errors, on the first applyDefaults call. The
  // module used to carry the pass as generated code (defaultsDecl), 108 KB
  // for pantsbuild's schema, beside a runtime that had the schema; now the
  // `default` keywords stay in the embedded copy and the runtime derives it.
  let compactFill = '';
  if (errorRuntime !== null) {
    const { stripAnnotations, stripAnnotationsKeepingDefaults } = require('./schema-strip');
    const { isV1Dialect } = require('./dialect');
    const sch = validator._schemaObj;
    const rtDefaults = require('./defaults').buildDefaultsApplier(sch, targetsOf(sch)) !== null;
    // Embedded as JSON text and parsed: a literal would turn a "__proto__"
    // key into the object's prototype, and V8 reads JSON faster than an
    // object literal of the same size.
    const text = jsonLiteral(rtDefaults ? stripAnnotationsKeepingDefaults(sch) : stripAnnotations(sch));
    if (rtDefaults) compactFill = 'let _ataFill = null;\nfunction applyDefaults(d) { if (_ataFill === null) _ataFill = _ataCreateDefaults(JSON.parse(_ataSchema)); _ataFill(d); }\n';
    const v1 = sch !== null && typeof sch === 'object' && isV1Dialect(sch);
    // No embedded resource and no anchor anywhere (a key of that name inside
    // a value counts too): the runtime can skip indexing the schema.
    const flat = (() => {
      const seen = new Set();
      const walk = (n, root) => {
        if (n === null || typeof n !== 'object' || seen.has(n)) return true;
        seen.add(n);
        if (Array.isArray(n)) return n.every((x) => walk(x, false));
        if ('$anchor' in n || '$dynamicAnchor' in n || (!root && '$id' in n)) return false;
        return Object.keys(n).every((k) => walk(n[k], false));
      };
      return walk(stripAnnotations(sch), true);
    })();
    const rtOpts = [v1 ? 'v1: true' : '', flat ? 'flat: true' : ''].filter(Boolean).join(', ');
    // Nothing of it runs at import: the schema is parsed and the runtime
    // set up on the first rejected document whose errors are read, so a
    // module that only accepts costs no more to load than its verdict.
    compactCore = `const _ataSchema = ${text};\nlet _ataErrs = null;\nfunction _ataErrors(d) { if (_ataErrs === null) _ataErrs = _ataCreateErrors(JSON.parse(_ataSchema)${rtOpts ? ', { ' + rtOpts + ' }' : ''}); return _ataErrs(d); }\n`;
  }
  const plainCollector = plainErrors && onePass === null && errorRuntime === null;
  const orderDecl = errCore && ordered && errorRuntime === null && onePass === null
    ? loadAotOrder().orderDecl(validator._schemaObj, validator._schemaMap) + (plainCollector ? 'function _ataPlain(l) { for (let i = 0; i < l.length; i++) { const { docUrl, ...e } = l[i]; if (Array.isArray(e.branchErrors)) e.branchErrors = _ataPlain(e.branchErrors); else delete e.code; l[i] = e; } return l; }\n' : '')
    : '';
  // Asked for and not given: stub errors, the one-pass function, or no error
  // code generated. The caller is told rather than handed the collector's
  // order as if it were the runtime's. Errors from the shared runtime come in
  // the runtime's order already (errorsOf in lib/error-runtime-entry.js).
  if (opts && opts.order === true && orderDecl === '' && errorRuntime === null && !plainErrors && typeof opts.onWarning === 'function') {
    opts.onWarning('errors are not in the runtime order: order applies to modules with generated error code, not to stub errors or the one-pass function', { kind: 'order' });
  }
  const validBody = errorRuntime !== null
    ? 'if (_fn(data)) return VALID; const e = _ataErrors(data); return e === null ? ABORT : { valid: false, errors: e }'
    : onePass !== null
    ? 'return _vC(data)'
    : errCore
      ? (orderDecl !== '' ? `return _fn(data) ? VALID : { valid: false, errors: ${plainCollector ? '_ataPlain(_ataOrder(errFn(data, true).errors))' : '_ataOrder(errFn(data, true).errors)'} }` : 'return _fn(data) ? VALID : { valid: false, errors: errFn(data, true).errors }')
      : 'return _fn(data) ? VALID : ABORT';

  // parse(): validate, then hand back a copy holding only the properties the
  // schema declares. Off by default: it costs bytes in every emitted module,
  // and the reason to compile a schema ahead of time is usually to ship as
  // little as possible. Ask for it with { parse: true }.
  // Local acyclic $refs are inlined first, so the schemas generators emit
  // ($defs + $ref everywhere) still get a parse(). When the clone is still
  // not provable, the decline is loud: the caller asked for parse and is not
  // getting it, and discovering that by reading the export list cost a user
  // an afternoon. Same channel as the error-detail decline above.
  let cloneExpr = null;
  if (opts && opts.parse) {
    const baseSchema = typeof validator._schemaObj === 'object' ? validator._schemaObj : null;
    cloneExpr = baseSchema ? cloneExprFor(baseSchema, vopts.useDefaults === true) : null;
    if (!cloneExpr && typeof opts.onWarning === 'function') {
      opts.onWarning(
        'parse() could not be generated for this schema: the rebuild is only emitted where the allowed key set is provable, and a remaining $ref (cyclic, external, or carrying constraining siblings), patternProperties, applicators next to an open key set, or an unconstrained additionalProperties makes it someone else\'s decision. The module ships without a parse export; validate and strip with the runtime Validator instead.',
        { kind: 'parse' }
      );
    }
  }
  // Named _ataParse rather than parse: the emitted module also carries the
  // safe-regex prelude, which has a module-scope parse() of its own for
  // reading patterns. A second declaration of that name shadowed it and the
  // prelude called this one instead, reaching _fn before its initialiser ran.
  // With a pass before the check (the validator's coerceTypes or
  // removeAdditional, and its defaults under useDefaults: true), the
  // runtime's parse() takes its verdict on a filled copy of the input and
  // checks the copy it hands back too (buildParse in lib/codegen-engine.js).
  // Checked on the raw input, a default that makes a conditional apply was
  // missed and parse() returned what validate() refuses after the fill.
  const fillDecl = compactFill !== '' ? compactFill : defaultsDecl(validator);
  const fills = !!fillDecl && vopts.useDefaults === true;
  // Under useDefaults: true every check fills first, as the validator does:
  // a default that fails its own schema was accepted by the module and
  // rejected by the validator.
  if (fills) pre = bundlePreprocess(validator, { coerceTypes: vopts.coerceTypes, removeAdditional: vopts.removeAdditional, useDefaults: true }, fillDecl, 'toStandaloneModule', 'data');
  // The defaults and coercion passes test patternProperties keys on the linear engine
  // where validation does; the module then carries the engine.
  const fillSafeRe = fillDecl.includes('__ataSafeRe(') || pre.decl.includes('__ataSafeRe(');
  if (fillSafeRe && errorRuntime !== null) usesSafeRe = true;
  const parseCore = !cloneExpr
    ? ''
    : !fills && pre.decl === ''
      ? `function _ataParse(data) {\n  if (!_fn(data)) { const e = new Error('validation failed'); e.name = 'AtaValidationError'; throw e; }\n  return ${cloneExpr};\n}\n`
      : `function _ataParse(data) {
  let doc;
  try { doc = structuredClone(data); } catch (_) { doc = undefined; }
  if (doc === undefined && data !== undefined) throw new TypeError('parse() is not available for this value: it cannot be copied to fill its defaults before the check. Use validate() instead.');
  if (doc !== null && typeof doc === 'object') { ${pre.decl !== '' ? '_ataPre(doc); ' : ''}${fills ? 'applyDefaults(doc); ' : ''}}
  if (!_fn(doc)) { const e = new Error('validation failed'); e.name = 'AtaValidationError'; throw e; }
  const out = ${cloneExpr};
  if (!_fn(out)) throw new TypeError('parse() is not available for this value: the copy that keeps the declared properties is not one the schema accepts. Use validate() instead.');
  return out;
}
`;

  // validateJSON(): parse the text, validate, and on failure attach a
  // dataFrame (byte offset, line, col, source line) to every error by
  // walking the original text once. Off by default for the same reason as
  // parse(): it costs bytes in every emitted module. Ask for it with
  // { positions: true }. The walker is the runtime's buildTargetedPositionMap,
  // embedded verbatim via toString so the two cannot drift; that is why the
  // function in lib/data-positions.js must stay self-contained. It is given the
  // pointers the errors name, which is the only thing this module looks up, so a
  // subtree that cannot hold one is scanned to its end and never walked: framing
  // an error went from 8.02x a JSON.parse of the document to 1.72x, and 3.11x in
  // the worst case of a pointer at the very end. It is also 125 characters
  // smaller than the full-map builder it replaces. Bytes are read as UTF-8,
  // strictly; bytes that are not UTF-8 leave the text empty, which does not
  // parse (a lossy read validated U+FFFD in their place).
  const positionsCore = !(opts && opts.positions) ? '' : `const _ataPosMap = ${buildTargetedPositionMap.toString()};
function _ataFrame(p) { const f = { byteOffset: p.byteOffset, length: p.length, line: p.line, col: p.col, text: p.text }; if (p.textCol !== undefined) f.textCol = p.textCol; return f; }
function validateJSON(text) {
  let s = '', data;
  try { s = text instanceof Uint8Array ? new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(text) : String(text); } catch (_) {}
  try { data = JSON.parse(s); } catch (e) {
    const nl = s.indexOf(String.fromCharCode(10));
    let frame = { byteOffset: 0, length: s.length, line: 1, col: 1, text: nl === -1 ? s : s.slice(0, nl) };
    try { const m = _ataPosMap(s, new Set([''])); if (m['']) frame = _ataFrame(m['']); } catch (_) {}
    return { valid: false, errors: [{ code: 'ATA9001', message: 'invalid JSON document', keyword: '__parse__', path: '', instancePath: '', dataFrame: frame }] };
  }
  const r = validate(data);
  if (r.valid || !r.errors || !r.errors.length) return r;
  let map;
  const _want = new Set();
  for (const e of r.errors) _want.add(e.instancePath != null ? e.instancePath : (e.path || ''));
  try { map = _ataPosMap(s, _want); } catch (_) { return r; }
  const errors = r.errors.map((e) => {
    const ptr = e.instancePath != null ? e.instancePath : (e.path || '');
    const p = map[ptr];
    return p ? Object.assign({}, e, { dataFrame: _ataFrame(p) }) : e;
  });
  return { valid: false, errors };
}
`;

  const baseNames = cloneExpr ? 'validate, isValid' : 'validate, isValid';
  // The content hash of the schema this module was compiled from, over the
  // schema as the caller wrote it (before dialect normalization), so a build
  // can compare it against schemaHash(currentSchema) and know the module is
  // stale without embedding its own fingerprint.
  const hashSrc = hashOf(validator);
  // The schema hash answers "is this module built from a different schema" and
  // nothing else. Upgrading ata and not re-running the generate step leaves the
  // hash matching, so the stale module reads as current. The module cannot ask
  // the installed ata itself, since it imports nothing, so it carries the
  // version that wrote it and a build compares that too.
  const hashDecl = `const schemaHash = ${JSON.stringify(hashSrc)};\nconst ataVersion = ${JSON.stringify(ATA_VERSION)};\n`;

  let names = fmt.exportsSetFormats ? baseNames + ', setFormats' : baseNames;
  if (fillDecl) names += ', applyDefaults';
  names += ', schemaHash, ataVersion';
  if (positionsCore) names += ', validateJSON';
  const orderHook = onePass !== null && onePass.orderHook === true;
  if (orderHook) names += ', order';
  const orderImport = !orderHook ? '' : (format === 'esm' ? `import { ordered as _ataOrdered } from ${specifier(opts.orderImport)};\n` : `const { ordered: _ataOrdered } = require(${specifier(opts.orderImport)});\n`) + 'let _ataSK = null;\nfunction order(s) { _ataSK = s; }\n';
  const parseAlias = cloneExpr ? ', _ataParse as parse' : '';
  const parseProp = cloneExpr ? ', parse: _ataParse' : '';
  const exports = format === 'esm'
    ? `export { ${names}${parseAlias} };\nexport default { ${names}${parseProp} };\n`
    : `module.exports = { ${names}${parseProp} };\nmodule.exports.default = module.exports;\n`;

  let degradedNote = (!abortEarly && !errCore)
    ? `// NOTE: ${NO_DETAIL}\n`
    : '';
  if (opts && opts.parse && !cloneExpr) {
    degradedNote += '// NOTE: parse() was requested but could not be generated for this schema;\n// the module has no parse export. Validate and strip with the runtime Validator.\n';
  }
  const decls = `${closureDecls}${sharedBlock}${preambleDecls}${formatDecls}`;
  // The closed scopes are for the plain shape of a module. One with a pass
  // before the check, messages, parse(), positions or settable formats has
  // more code that reads the helpers, and keeps them at the top level.
  const plainShape = errorRuntime === null && onePass === null && msgText === null && pre.decl === '' && pre.call === '' && parseCore === '' && positionsCore === '' && !fillDecl && !fmt.exportsSetFormats && schemaSourceConst === '';
  // Cut by the names it reads, so a scanner's name has to be its expression's
  // by now: a scope that read `_psN` was written without `_reN`.
  const verdictSrc = asExpressions(src, regexScanners);
  const parts = errorRuntime === null ? topLevelParts(_CP_LEN_SOURCE + '\n' + asExpressions(decls, regexScanners)) : null;
  const reach = parts !== null ? readsOf(parts) : null;
  const oneProgram = plainShape && parts !== null && jsErrFn !== null && errCore !== '' && !plainErrors && jsFn._formatClosures == null
    && !(source && sourceMap && schemaFile) && !(validator._userFormats && Object.keys(validator._userFormats).length > 0)
    ? programCore(validator._schemaObj, reach, verdictSrc, ordered && loadAotOrder().wantsOrdinals(validator._schemaObj), orderDecl)
    : null;
  const scoped = oneProgram !== null ? oneProgram : plainShape && parts !== null ? scopedCore(reach, verdictSrc, errCore + orderDecl, validBody) : null;
  // Without the closed scopes the declarations stay at the top level, less
  // those nothing in the module reads: a bundler keeps an unread
  // `new RegExp(...)` or `Object.freeze(...)`, which may have effects.
  const tail = `${errCore}${orderDecl}${compactCore}${pre.decl}function isValid(data) { ${pre.call}return _fn(data); }
${msgText === null ? `function validate(data) { ${pre.call}${validBody}; }` : `${messagesRuntime('const')}const _ataMsg = _ataMsgFor(${msgText});\nfunction _ataCheck(data) { ${pre.call}${validBody}; }\nfunction validate(data) { const r = _ataCheck(data); return r.valid ? r : _ataMsg(r); }`}`;
  const read = scoped !== null || parts === null ? null : reach([verdictSrc, tail, parseCore, positionsCore, fillDecl || '', names].join('\n'));
  const kept = read === null ? decls : textOf(read);
  const core = scoped !== null ? scoped : `${VALID_SOURCE}${read === null || /\bABORT\b/.test(tail) ? ABORT_SOURCE : ''}${kept}const _fn = function(d) {
  ${src}
};
${tail}`;
  // Asked of the text as well: a pattern under unevaluatedItems is written by a
  // walk of its own, which the two functions did not count.
  const coreSafeRe = core.includes('__ataSafeRe(');
  if (coreSafeRe && errorRuntime !== null) usesSafeRe = true;
  return `// Auto-generated by ata-validator ${ATA_VERSION}, do not edit.
${errorRuntime === null ? (orderHook ? '// Schema is embedded; the module imports the error sort from ata-validator/order.' : '// Schema is embedded; runtime has zero dependency on ata-validator.') : '// Compact module: the verdict and the schema; errors come from the runtime it imports.'}
// Re-run the build after upgrading ata: the version above is what wrote this.
${degradedNote}'use strict';
${orderImport}${errorRuntime === null ? '' : format === 'esm' ? `import { createErrors as _ataCreateErrors${usesSafeRe ? ', compileSafe as _ataCompileSafe' : ''}${usesUriWalk ? ', uriWalk as _ataUriWalk' : ''}${usesPatternScanner ? ', patternScanner as _ataPatternScanner' : ''}${compactFill !== '' ? ', createDefaults as _ataCreateDefaults' : ''} } from ${specifier(errorRuntime)};\n` : `const { createErrors: _ataCreateErrors${usesSafeRe ? ', compileSafe: _ataCompileSafe' : ''}${usesUriWalk ? ', uriWalk: _ataUriWalk' : ''}${usesPatternScanner ? ', patternScanner: _ataPatternScanner' : ''}${compactFill !== '' ? ', createDefaults: _ataCreateDefaults' : ''} } = require(${specifier(errorRuntime)});\n`}${parts !== null ? '' : _CP_LEN_SOURCE}
${errorRuntime !== null ? (usesSafeRe ? 'const __ataSafeRe = _ataCompileSafe;\n' : '') : oneProgram !== null && !oneProgram.includes('__ataSafeRe') ? '' : safeRePrelude(jsFn, jsErrFn, (onePass !== null && onePass.usesSafeRe) || fillSafeRe || coreSafeRe ? { _usesSafeRe: true } : null)}${schemaSourceConst}${core}
${parseCore}${positionsCore}${fillDecl}${hashDecl}${exports}`;
}

// The error runtime and the order helpers are required by their literal
// names: an executable compiled ahead of time (Bun) loads a module from a
// computed path by throwing, and warns about every such require at build
// time. Both modules read the library's own files with fs at build time;
// a bundle for a runtime without fs is kept away from lib/aot-order.js by
// the package's `browser` field, and lib/error-runtime.js loads fs only in
// the functions that read files.
function loadErrorRuntime() { return require('./error-runtime'); }
function loadAotOrder() { return require('./aot-order'); }

// The schema hash a module stamps, once per validator: a plugin writes both
// modules of a schema (self-contained and compact) from one validator, and
// hashing a large schema canonically is not free.
const _hashes = new WeakMap();
function hashOf(validator) {
  let h = _hashes.get(validator);
  if (h === undefined) {
    h = schemaHash(validator._rawSchema !== undefined ? validator._rawSchema : validator._schemaObj);
    _hashes.set(validator, h);
  }
  return h;
}

// True when every $ref and $dynamicRef in the schema resolves inside it, by
// the interpreter's own resolver.
function hasRefKey(n, seen) {
  if (n === null || typeof n !== 'object' || seen.has(n)) return false;
  seen.add(n);
  if (Array.isArray(n)) { for (const x of n) if (hasRefKey(x, seen)) return true; return false; }
  if ('$ref' in n || '$dynamicRef' in n) return true;
  for (const k of Object.keys(n)) if (hasRefKey(n[k], seen)) return true;
  return false;
}

// miss: an object that gets `ref`, the first reference that does not resolve.
function refsResolveWithin(schema, registry, miss) {
  // No reference anywhere (a key of that name inside a value counts too):
  // nothing to resolve, and no index to build.
  if (!registry && !hasRefKey(schema, new Set())) return true;
  const { indexSchemas, resolveRef } = require('./interpreter-core')._refInternals;
  let state;
  try { state = indexSchemas(schema, registry || null); } catch { return false; }
  for (const [node, base] of state.nodeBase) {
    if (node === null || typeof node !== 'object') continue;
    for (const k of ['$ref', '$dynamicRef']) {
      const r = node[k];
      if (r === undefined) continue;
      if (typeof r !== 'string') return false;
      let hit;
      try { hit = resolveRef(r, base, state); } catch { if (miss) miss.ref = r; return false; }
      if (hit.node === undefined) { if (miss) miss.ref = r; return false; }
    }
  }
  return true;
}

const COMPACT_OPTIONS = new Set(['engine', 'strictSchema', 'logger', 'source']);
// registryMode: for a schema module that resolves its references against the
// build's registry (toSchemaModule with `registry`): schemas registered beside
// the root are allowed, and every reference has to land in the schema or in
// one of them.
function compactDecline(validator, registryMode) {
  // Options are allowed by name, not refused by name: one this list does not
  // know (assertFormat: false, baseURI, a future one) may change what the
  // verdict means, and the runtime would not know to follow it.
  // What the validator registers beside its schema (a meta-schema it
  // resolves, for one) is known only once it has compiled.
  validator._ensureCompiled();
  const o = validator._options || {};
  for (const k of Object.keys(o)) {
    if (o[k] === undefined || COMPACT_OPTIONS.has(k) || (registryMode === true && k === 'schemas')) continue;
    return 'option ' + k;
  }
  if (validator._usesKeywords || validator._externalChecks) return 'custom keywords';
  if (validator._userFormats && Object.keys(validator._userFormats).length) return 'custom formats';
  if (registryMode !== true && schemaMapOf(validator)) return 'schemas registered beside the root';
  if (validator._schemaObj === null || typeof validator._schemaObj !== 'object') return 'boolean schema';
  // The runtime has the embedded schema and nothing else: a reference that
  // lands outside it (a meta-schema the runtime Validator resolves from its
  // vendored copies, a schema registered later) would come back unresolved,
  // and the errors with it. The check runs on the schema as embedded.
  const { stripAnnotations } = require('./schema-strip');
  let registry = null;
  if (registryMode === true && schemaMapOf(validator)) {
    registry = new Map();
    for (const [id, sub] of validator._schemaMap) registry.set(id, stripAnnotations(sub));
  }
  if (!refsResolveWithin(stripAnnotations(validator._schemaObj), registry)) return registry ? 'a reference outside the schema and the registry' : 'a reference outside the schema';
  // The schema goes into the module as JSON, which has no spelling for a
  // number that is not finite. A schema given as an object can hold one; such
  // a schema is not written as a module.
  if (holdsNonFinite(validator._schemaObj, new Set()) || (registry !== null && [...registry.values()].some((x) => holdsNonFinite(x, new Set())))) return 'a number JSON cannot write';
  return null;
}
function holdsNonFinite(v, seen) {
  if (typeof v === 'number') return v - v !== 0;
  if (v === null || typeof v !== 'object' || seen.has(v)) return false;
  seen.add(v);
  for (const k in v) if (holdsNonFinite(v[k], seen)) return true;
  return false;
}

// A module that carries its verdict and its schema without the descriptive
// keywords, and imports its errors from the shared runtime at `errorRuntime`
// (written beside it by the build, see errorRuntimeSource). Null when the
// validator cannot be written this way; the caller writes the
// self-contained module instead.
// The validator options a module that takes its errors (or its verdict) from
// the shared runtime cannot answer as the validator does: the runtime hands
// out a default validator's errors on the document as given. Such a
// validator is written self-contained (toStandaloneModule), which applies
// them or refuses.
function runtimeOptionsDecline(validator, verdictToo) {
  const o = validator._options || {};
  if (o.abortEarly === true || o.richErrors === false || o.verbose) return true;
  return !!verdictToo && (!!o.coerceTypes || !!o.removeAdditional || o.useDefaults === true);
}

function toCompactModule(validator, opts) {
  assertEmittable(validator, 'toCompactModule');
  if (!opts || typeof opts.errorRuntime !== 'string') throw new TypeError('toCompactModule: opts.errorRuntime (the import specifier of the error runtime) is required');
  if (compactDecline(validator) !== null) return null;
  if (runtimeOptionsDecline(validator, false)) return null;
  return toStandaloneModule(validator, { format: opts.format, formatMode: opts.formatMode, target: opts.target, _errorRuntime: opts.errorRuntime });
}

// A schema module: the schema without its descriptive keywords and a few lines
// that hand it to the runtime at `opts.runtime`, which answers both the
// verdict and the errors with the interpreted engine. Smaller and quicker to
// load than generated code, slower per check once warm (about five times on
// SchemaStore documents). Answers as toCompactModule's module does. Null
// where toCompactModule would be null.
function toSchemaModule(validator, opts) {
  assertEmittable(validator, 'toSchemaModule');
  if (!opts || typeof opts.runtime !== 'string') throw new TypeError('toSchemaModule: opts.runtime (the import specifier of the schema runtime) is required');
  // opts.registry: the import specifier of the build's registry module (the
  // array of schemas, written by errorRegistrySource), for schemas that
  // reference each other by $id. The module then names its schema by $id and
  // carries no copy of it.
  const registry = typeof opts.registry === 'string' ? opts.registry : null;
  if (compactDecline(validator, registry !== null) !== null) return null;
  if (runtimeOptionsDecline(validator, true)) return null;
  const format = opts.format || 'esm';
  const { stripAnnotations, stripAnnotationsKeepingDefaults } = require('./schema-strip');
  const { isV1Dialect } = require('./dialect');
  const sch = validator._schemaObj;
  const msgText = messagesSkeleton(validator);
  // A schema with a default keeps its `default` keywords in the copy the
  // module embeds, and the runtime builds the defaults pass from that copy
  // on the first applyDefaults call. The module used to carry the pass as
  // generated code, 108 KB for pantsbuild's schema, beside a runtime that
  // had the schema. With a registry the module names its schema and holds
  // no copy, and the registry drops defaults, so those modules keep the
  // written pass (defaultsDecl).
  const hasDefaults = registry === null && require('./defaults').buildDefaultsApplier(sch, targetsOf(sch)) !== null;
  const stripped = hasDefaults ? stripAnnotationsKeepingDefaults(sch) : stripAnnotations(sch);
  const text = jsonLiteral(stripped);
  const seen = new Set();
  const flatWalk = (n, root) => {
    if (n === null || typeof n !== 'object' || seen.has(n)) return true;
    seen.add(n);
    if (Array.isArray(n)) return n.every((x) => flatWalk(x, false));
    if ('$anchor' in n || '$dynamicAnchor' in n || (!root && '$id' in n)) return false;
    return Object.keys(n).every((k) => flatWalk(n[k], false));
  };
  const ownId = registry !== null && typeof sch.$id === 'string' ? sch.$id : null;
  const rtOpts = [isV1Dialect(sch) ? 'v1: true' : '', registry === null && flatWalk(stripped, true) ? 'flat: true' : '', registry !== null ? 'registry: _ataRegistry' : '', ownId !== null ? 'id: ' + heldValue(ownId) : ''].filter(Boolean).join(', ');
  const hashSrc = hashOf(validator);
  const spec = specifier(opts.runtime);
  const regSpec = registry !== null ? specifier(registry) : null;
  const imp = (format === 'esm'
    ? `import { createValidator as _ataCreateValidator } from ${spec};\n`
    : `const { createValidator: _ataCreateValidator } = require(${spec});\n`)
    + (regSpec === null ? '' : format === 'esm' ? `import _ataRegistry from ${regSpec};\n` : `const _ataRegistry = require(${regSpec});\n`);
  let fillDecl = hasDefaults ? 'function applyDefaults(d) { _ataGet().applyDefaults(d); }\n' : defaultsDecl(validator);
  // No verdict code here to carry the linear engine; the defaults pass
  // brings its own when it tests keys on it.
  if (fillDecl.includes('__ataSafeRe(')) fillDecl = getSafeRegexEmbed() + '\n' + fillDecl;
  const expNames = 'validate, isValid' + (fillDecl ? ', applyDefaults' : '') + ', schemaHash, ataVersion';
  const exp = format === 'esm'
    ? `export { ${expNames} };\nexport default { ${expNames} };\n`
    : `module.exports = { ${expNames} };\nmodule.exports.default = module.exports;\n`;
  return `// Auto-generated by ata-validator ${ATA_VERSION}, do not edit.
// Schema module: the schema; the verdict and the errors come from the runtime it imports.
// Re-run the build after upgrading ata: the version above is what wrote this.
'use strict';
${imp}const VALID = Object.freeze({ valid: true, errors: Object.freeze([]) });
const ABORT = Object.freeze({ valid: false, errors: Object.freeze([Object.freeze({ code: 'ATA9000', message: 'validation failed', keyword: '__abort_early__', path: '' })]) });
let _ataV = null;
function _ataGet() { return _ataV !== null ? _ataV : (_ataV = _ataCreateValidator(${ownId !== null ? 'null' : 'JSON.parse(' + text + ')'}${rtOpts ? ', { ' + rtOpts + ' }' : ''})); }
function isValid(data) { return _ataGet().isValid(data); }
${msgText === null ? '' : `${messagesRuntime('const')}const _ataMsg = _ataMsgFor(${msgText});\n`}function validate(data) { const v = _ataGet(); if (v.isValid(data)) return VALID; const e = v.errors(data); return e === null ? ABORT : ${msgText === null ? '{ valid: false, errors: e }' : '_ataMsg({ valid: false, errors: e })'}; }
${fillDecl}const schemaHash = ${JSON.stringify(hashSrc)};
const ataVersion = ${JSON.stringify(ATA_VERSION)};
${exp}`;
}

// The registry module schema modules import when their schemas reference each
// other: every schema of the build, without its descriptive keywords, as one
// array the runtime turns into its id-to-schema table.
function registrySource(schemas, format) {
  const { stripAnnotations } = require('./schema-strip');
  const text = jsonLiteral(schemas.map((x) => stripAnnotations(x && x._schemaObj !== undefined ? x._schemaObj : x)));
  const head = `// Auto-generated by ata-validator ${ATA_VERSION}, do not edit.\n// The schemas of one build, which its schema modules resolve references against.\n'use strict';\n`;
  return format === 'cjs'
    ? head + `module.exports = JSON.parse(${text});\n`
    : head + `export default JSON.parse(${text});\n`;
}

// Bundle multiple validators into a single JS file for fast startup.
// Usage:
//   const bundle = Validator.bundle([schema1, schema2, ...]);
//   fs.writeFileSync('validators.js', bundle);
//   // On startup:
//   const validators = Validator.loadBundle(require('./validators.js'), [schema1, schema2, ...]);
function bundle(Validator, schemas, opts) {
  refusePatternCallback(opts);
  if (opts && opts.keywords && Object.keys(opts.keywords).length > 0) {
    throw new Error('bundle: custom keywords cannot be compiled into a standalone module (option "keywords")');
  }
  const parts = schemas.map((schema) => {
    const v = new Validator(schema, opts);
    const standalone = toStandalone(v);
    if (!standalone) return 'null';
    return (
      '(function(){' +
      standalone
        .replace("'use strict';", '')
        .replace('module.exports = ', 'return ') +
      '})()'
    );
  });
  return "'use strict';\nmodule.exports = [\n" + parts.join(',\n') + '\n];\n';
}

// The Validator options a bundle applies to what each validator hands out,
// as the Validator does: under `abortEarly` a rejection is the stub. Under
// `richErrors: false` the errors would have to be the plain ones, which a
// bundle does not write: refused by name, with `verbose` where the bundle
// does not carry parentSchema. A bundle used to answer as a default
// validator under all three.
const ABORT_SRC = "Object.freeze({valid:false,errors:Object.freeze([Object.freeze({code:'ATA9000',message:'validation failed',keyword:'__abort_early__',path:''})])})";
function bundleResultOptions(opts, label, verbose) {
  if (opts && opts.richErrors === false) throw new Error(`${label}: richErrors: false cannot be written into a bundle, whose errors are the rich ones; validate with the runtime Validator, or write each schema with toStandaloneModule`);
  if (opts && opts.verbose && !verbose) throw new Error(`${label}: verbose: true cannot be written into this bundle, which does not carry parentSchema; use bundleStandalone`);
  return !!(opts && opts.abortEarly === true);
}

// A bundle entry with no validator behind it. The slot used to hold `null`:
// the build succeeded and the first call threw a TypeError in the program that
// loaded the file. The build fails instead, and names every such schema.
function generationBlocked() {
  try { if (compileFunction('return 1')() === 1) return ''; } catch { /* the reason below */ }
  return 'this process blocks code generation from strings, and the build step needs it; what it writes runs under it';
}
// `onMissing: 'null'` asks for the empty slot, for a caller that bundles schemas
// it may never call and checks each slot itself. It is about a schema: where
// the process blocks code generation every slot would be empty.
function refuseMissing(entries, schemas, label, opts) {
  const at = [];
  for (let i = 0; i < entries.length; i++) if (!entries[i]) at.push(i);
  if (at.length === 0) return;
  const blocked = generationBlocked();
  if (!blocked && opts && opts.onMissing === 'null') return;
  const named = at.slice(0, 10).map((i) => {
    const id = schemas[i] && schemas[i].$id;
    return typeof id === 'string' ? `${i} (${JSON.stringify(id)})` : i;
  }).join(', ') + (at.length > 10 ? ` and ${at.length - 10} more` : '');
  throw new Error(`${label}: no validator could be generated for the schema${at.length > 1 ? 's' : ''} at index ${named}: ${blocked || 'the compiler does not support it. Use the runtime Validator'}`);
}

// Zero-dependency self-contained bundle — no require('ata-validator') needed at runtime.
// opts.format: 'cjs' (default) or 'esm'.
// opts.formats: { name: fn } — embedded in the output via Function#toString.
// opts.order: true hands each validator's errors out in the runtime's order,
// as toStandaloneModule does (lib/aot-order.js).
// Each validator of a schema with a default carries `applyDefaults(data)`, the
// runtime's defaults pass, as a property; validate does not run it unless
// `useDefaults: true` is passed. `coerceTypes` and `removeAdditional` run
// before the check, as at runtime (bundlePreprocess).
function bundleStandalone(Validator, schemas, opts) {
  refusePatternCallback(opts);
  // A custom keyword is a function, and a standalone module imports nothing,
  // so there is no way to carry it. Refuse rather than emit a module that
  // silently ignores the keyword.
  if (opts && opts.keywords && Object.keys(opts.keywords).length > 0) {
    throw new Error('bundleStandalone: custom keywords cannot be compiled into a standalone module (option "keywords")');
  }
  // Cross-schema $ref resolution: only meaningful when at least one schema has
  // an $id. Skip the schemas-as-map plumbing when none of them do.
  const haveIds = schemas.some((s) => s && typeof s === 'object' && s.$id);
  const bundleOpts = haveIds ? { ...(opts || {}), schemas } : (opts || {});
  const format = (opts && opts.format) || 'cjs';
  const R = 'Object.freeze({valid:true,errors:Object.freeze([])})';
  const abortEarly = bundleResultOptions(opts, 'bundleStandalone', true);
  let bundleUsesSafeRe = false;
  let bundleInjects = false;
  let bundleMsgs = false;
  // Pass one compiles; pass two emits. The helpers that several schemas hoist
  // are the same text declaring the same name, so the bundle keeps one copy at
  // module scope, and pass two needs to know the set before it writes anything.
  const ordered = !!(opts && opts.order === true);
  const validatorOpts = ordered ? Object.fromEntries(Object.entries(bundleOpts).filter(([k]) => k !== 'order')) : bundleOpts;
  const compiledEntries = schemas.map((schema) => {
    const v = new Validator(schema, validatorOpts);
    v._ensureCompiled();
    const jsFn = buildJsFn(v);
    if (!jsFn || !jsFn._hybridSource) return null;
    const noOrdinal = !ordered || !loadAotOrder().wantsOrdinals(v._schemaObj);
    // The schema the validator compiled, not the one the caller passed. They
    // differ whenever anything prepared the schema: draft-07 normalization,
    // `format` removed under assertFormat: false, keywords outside the
    // dialect's vocabularies. Reading the original here would leave the
    // boolean path and the error path disagreeing about the same document.
    const jsErrFn = compileToJSCodegenWithErrors(
      v._schemaObj,
      v._schemaMap,
      v._userFormats,
      { noOrdinal },
    );
    if (jsFn._usesSafeRe || (jsErrFn && jsErrFn._usesSafeRe)) bundleUsesSafeRe = true;
    return { v, jsFn, jsErrFn };
  });

  refuseMissing(compiledEntries, schemas, 'bundleStandalone', opts);

  const sharedDecls = [];
  {
    const seen = new Set();
    for (const e of compiledEntries) {
      if (!e) continue;
      for (const fn of [e.jsFn, e.jsErrFn]) {
        if (!fn || !fn._sharedHelpers) continue;
        for (const h of fn._sharedHelpers) if (!seen.has(h)) { seen.add(h); sharedDecls.push(h); }
      }
    }
  }
  const sharedSet = new Set(sharedDecls);

  const fns = compiledEntries.map((e) => {
    if (!e) return 'null';
    const { v, jsFn, jsErrFn } = e;
    let errBody =
      jsErrFn && jsErrFn._errSource
        ? jsErrFn._errSource
        : "return{valid:false,errors:[{code:'error',path:'',message:'validation failed'}]}";
    for (const h of sharedDecls) errBody = errBody.split(h).join('');
    // Custom format closures: embedded, or bound to the bundle-level
    // registry when opts.formats is 'inject'.
    let preamble = '';
    if (jsFn._formatClosures) {
      const f = emitFormatDecls(jsFn._formatClosures, opts && opts.formatMode, 'var');
      preamble = f.decls.replace(/(?<![^\n])var __formats = [^\n]*\n|(?<![^\n])function setFormats[^\n]*\n/g, '');
      if (f.exportsSetFormats) bundleInjects = true;
    }
    // Include hoisted anyOf/oneOf branch helpers (e.g. `_af1_b0`) so the
    // bundle output is self-contained, minus anything lifted to module scope.
    const kept = jsFn._preambleParts
      ? jsFn._preambleParts.filter((part) => !sharedSet.has(part))
      : null;
    const preambleSrc = kept !== null
      ? (jsFn._preambleGuard || '') + (kept.length ? kept.join('\n  ') + '\n  ' : '')
      : (jsFn._preambleSource || '');
    if (preambleSrc) preamble = preamble ? `${preamble}\n${preambleSrc}` : preambleSrc;
    const closureSrc = closureDeclLines(jsFn, 'var').join('\n');
    if (closureSrc) preamble = preamble ? `${preamble}\n${closureSrc}\n` : closureSrc + '\n';
    // The runtime's passes over the data, for the options asked for, and its
    // defaults pass as the validator's applyDefaults.
    const fillDecl = defaultsDecl(v);
    if (fillDecl.includes('__ataSafeRe(')) bundleUsesSafeRe = true;
    const pre = bundlePreprocess(v, opts, fillDecl, 'bundleStandalone');
    if (pre.decl.includes('__ataSafeRe(')) bundleUsesSafeRe = true;
    preamble = preamble ? `${preamble}\n${fillDecl}${pre.decl}` : fillDecl + pre.decl;
    const ret = (body) => fillDecl
      ? `var _f=function(d){${pre.call}${body}};_f.applyDefaults=applyDefaults;return _f`
      : `return function(d){${pre.call}${body}}`;
    // In order: the collector's errors sorted as the runtime sorts them.
    const hasErr = !!(jsErrFn && jsErrFn._errSource);
    // The schema's errorMessage, put into each rejected result as the
    // Validator does (messagesSkeleton).
    const msgText = abortEarly ? null : messagesSkeleton(v);
    if (msgText !== null) {
      if (!hasErr) throw noDetail('bundleStandalone', 1);
      bundleMsgs = true;
      preamble += `var _ataM=_ataMsgFor(${msgText});`;
    }
    const errDecl = ordered && hasErr
      ? `${loadAotOrder().orderDecl(v._schemaObj, v._schemaMap)}var E=function(d){var r=(function(d){var _all=true;${errBody}})(d);return r&&r.errors?{valid:false,errors:_ataOrder(r.errors)}:r};`
      : `var E=function(d){var _all=true;${errBody}};`;
    if (abortEarly) return `(function(R){${preamble}${errDecl}var _ataH=function(d){${jsFn._hybridSource}};${ret('var r=_ataH(d);return r.valid?r:_ataA')}})(R)`;
    if (opts && opts.verbose) {
      // Embed the schema and a small resolver so errors carry parentSchema.
      const schemaLit = heldValue(v._schemaObj);
      return `(function(R){${preamble}var _S=${schemaLit};function _PS(p){if(!p||p[0]!=='#')return undefined;var s=p.slice(1);if(!s)return _S;var ps=s.split('/').slice(1).map(function(x){return x.replace(/~1/g,'/').replace(/~0/g,'~')});var t=_S;for(var i=0;i<ps.length-1;i++){if(t==null||typeof t!=='object')return undefined;t=t[ps[i]]}return t}${errDecl}var _v=function(d){${jsFn._hybridSource}};${ret((msgText !== null ? 'var r=_ataM(_v(d));' : 'var r=_v(d);') + 'if(r&&r.valid===false&&r.errors){var es=[];for(var i=0;i<r.errors.length;i++){var e=r.errors[i];es.push(Object.assign({},e,{parentSchema:_PS(e.schemaPath)}))}return{valid:false,errors:es}}return r')}})(R)`;
    }
    if (msgText !== null) return `(function(R){${preamble}${errDecl}var _ataH=function(d){${jsFn._hybridSource}};${ret("return _ataM(_ataH(d))")}})(R)`;
    return `(function(R){${preamble}${errDecl}${ret(jsFn._hybridSource)}})(R)`;
  });
  const arr = `[${fns.join(',')}]`;
  // The code-point counter the length checks call. toStandaloneModule embeds
  // it; the bundles did not, so a bundled minLength or maxLength threw a
  // ReferenceError on the first string whose length its fast bounds left
  // open (one character under minLength: 1, for one).
  // A pass over the data (removeAdditional: 'failing') declares one of its own,
  // inside its function, where the checks do not see it.
  const cpLenEmbed = /(?<!function )\b_cpLen\(/.test(arr) ? _CP_LEN_SOURCE + '\n' : '';
  const safeEmbed = (bundleUsesSafeRe || arr.includes('__ataSafeRe(') ? getSafeRegexEmbed() + '\n' : '') + cpLenEmbed +
    (sharedDecls.length ? sharedDecls.join('\n') + '\n' : '') + (bundleMsgs ? messagesRuntime('var') : '') + (abortEarly ? `var _ataA=${ABORT_SRC};\n` : '');
  const registry = bundleInjects
    ? `var __formats=Object.create(null);\nfunction setFormats(map){for(var k in map)__formats[k]=map[k]}\n`
    : '';
  if (format === 'esm') {
    const extra = bundleInjects ? 'export { validators, setFormats };' : 'export { validators };';
    return `// Auto-generated by ata-validator ${ATA_VERSION}, do not edit\n${safeEmbed}${registry}const R=${R};\nconst validators=${arr};\nexport default validators;\n${extra}\n`;
  }
  const attach = bundleInjects ? 'module.exports.setFormats=setFormats;\n' : '';
  return `// Auto-generated by ata-validator ${ATA_VERSION}, do not edit\n'use strict';\n${safeEmbed}${registry}var R=${R};\nmodule.exports=[${fns.join(',')}];\n${attach}`;
}

// What a program's factory gets for its E: the result of a rejected document.
const PROGRAM_RESULT = 'function(e){return{valid:false,errors:e}}';

// A schema's one-walk program (lib/module-program.js) for a compact bundle:
// the declarations it reads and the body of its function. null: the bundle
// carries the verdict and the collector of that schema, as it does where
// those two are the shorter text (`pair`): a few nested anyOf and oneOf.
function bundleProgram(schema, pair) {
  const { moduleProgram, holdsRecord } = require('./module-program');
  if (holdsRecord(schema)) return null;
  const program = moduleProgram(schema, { collected: true });
  if (program === null) return null;
  const parts = topLevelParts(_CP_LEN_SOURCE + '\n' + program.decls);
  if (parts === null) return null;
  const read = readsOf(parts)(program.body);
  if (textOf(read).length + program.body.length > pair) return null;
  return { parts: read, body: `let _e=null;\n${program.body}return _e===null?R:E(_e)` };
}

// Writes each program's factory (`factory` of its entry) and returns the text
// the bundle declares once for all of them: the declarations two programs
// share letter for letter, where everything they read is shared as well. A
// name numbered per compilation (`_k12`) stands for something else in every
// schema and stays in its factory, where it also hides a shared one.
function shareProgramDecls(entries, declared) {
  const taken = new Map();
  for (const text of declared) for (const part of topLevelParts(text) || []) for (const name of part.names) taken.set(name, part.text.trim());
  const shared = new Map();
  for (const e of entries) {
    if (!e || !e.program) continue;
    const local = new Set();
    const text = (part) => part.text.trim();
    const owner = new Map(e.program.parts.flatMap((part) => part.names.map((n) => [n, part])));
    const own = (part) => local.has(part) || part.names.some((n) => /\d$/.test(n) || (taken.has(n) && taken.get(n) !== text(part)));
    for (let more = true; more;) {
      more = false;
      for (const part of e.program.parts) {
        if (local.has(part)) continue;
        if (part.runs || own(part) || [...wordsOf(part.text)].some((w) => owner.has(w) && local.has(owner.get(w)))) { local.add(part); more = true; }
      }
    }
    for (const part of e.program.parts) {
      if (local.has(part)) continue;
      for (const n of part.names) {
        if (!taken.has(n)) shared.set(text(part), true);
        taken.set(n, text(part));
      }
    }
    e.factory = textOf(e.program.parts.filter((part) => local.has(part)));
  }
  return [...shared.keys()].map((text) => text + '\n').join('');
}

// Compact bundle: deduplicated code. Shared template functions + per-schema params.
// Much smaller file → faster V8 parse → faster startup.
// opts.format: 'cjs' (default) or 'esm'.
function bundleCompact(Validator, schemas, opts) {
  refusePatternCallback(opts);
  if (opts && opts.keywords && Object.keys(opts.keywords).length > 0) {
    throw new Error('bundleCompact: custom keywords cannot be compiled into a standalone module (option "keywords")');
  }
  const haveIds = schemas.some((s) => s && typeof s === 'object' && s.$id);
  const bundleOpts = haveIds ? { ...(opts || {}), schemas } : (opts || {});
  const format = (opts && opts.format) || 'cjs';
  const abortEarly = bundleResultOptions(opts, 'bundleCompact', false);
  let bundleUsesSafeRe = false;
  // Analyze schemas and group by structure
  const entries = schemas.map((schema) => {
    const v = new Validator(schema, bundleOpts);
    v._ensureCompiled();
    const jsFn = buildJsFn(v);
    if (!jsFn || !jsFn._hybridSource) return null;
    // The schema the validator compiled, not the one the caller passed. They
    // differ whenever anything prepared the schema: draft-07 normalization,
    // `format` removed under assertFormat: false, keywords outside the
    // dialect's vocabularies. Reading the original here would leave the
    // boolean path and the error path disagreeing about the same document.
    const jsErrFn = compileToJSCodegenWithErrors(
      v._schemaObj,
      v._schemaMap,
      v._userFormats,
      { noOrdinal: true },
    );
    // One walk that decides and reports, under the rule a module takes it by
    // (oneProgram in standaloneModuleText), in the order the two functions
    // reported in.
    const program = !abortEarly && jsErrFn && jsErrFn._errSource && jsFn._formatClosures == null
      && !(v._userFormats && Object.keys(v._userFormats).length > 0)
      ? bundleProgram(v._schemaObj, (jsFn._preambleSource || '').length + jsFn._hybridSource.length + shareReports([jsErrFn._errSource]).bodies[0].length) : null;
    if (program === null && (jsFn._usesSafeRe || (jsErrFn && jsErrFn._usesSafeRe))) bundleUsesSafeRe = true;
    // The schema's errorMessage, as in bundleStandalone.
    const msg = abortEarly ? null : messagesSkeleton(v);
    // The runtime's passes over the data for coerceTypes, removeAdditional
    // and useDefaults: true, as bundleStandalone runs them. This bundle used
    // to leave all three out and judge the document as it came.
    const fillDecl = opts && opts.useDefaults === true ? defaultsDecl(v) : '';
    const pre = bundlePreprocess(v, opts, fillDecl, 'bundleCompact');
    const prep = pre.call ? fillDecl + pre.decl + `return function(d){${pre.call}return f(d)};` : null;
    if (prep !== null && prep.includes('__ataSafeRe(')) bundleUsesSafeRe = true;
    if (msg !== null && !(jsErrFn && jsErrFn._errSource)) throw noDetail('bundleCompact', 1);
    // Hoisted anyOf/oneOf branch helpers (e.g. `_af1_b0`) must travel with the
    // hybrid body or it references undefined names. Prepending keeps dedup honest:
    // schemas with different branch sets no longer collide on body alone.
    if (program !== null) return { program, hybridBody: program.body, err: PROGRAM_RESULT, fmt: null, msg, prep, shared: [] };
    return {
      guard: jsFn._preambleGuard || '',
      parts: jsFn._preambleParts || null,
      preamble: jsFn._preambleSource || '',
      closures: closureDeclLines(jsFn, 'var').join('\n'),
      hybridBody: jsFn._hybridSource,
      err: jsErrFn && jsErrFn._errSource ? jsErrFn._errSource : null,
      fmt: jsFn._formatClosures || null,
      msg,
      prep,
      shared: [
        ...(jsFn._sharedHelpers || []),
        ...((jsErrFn && jsErrFn._sharedHelpers) || []),
      ],
    };
  });

  refuseMissing(entries, schemas, 'bundleCompact', opts);

  // A helper hoisted by several schemas is the same text declaring the same
  // name, so the bundle holds one copy at module scope rather than one per
  // schema. The rest of each preamble stays with its schema: those names are
  // per compilation and would collide.
  const sharedDecls = [];
  {
    const seen = new Set();
    for (const e of entries) {
      if (!e) continue;
      for (const h of e.shared) if (!seen.has(h)) { seen.add(h); sharedDecls.push(h); }
    }
  }
  const sharedSet = new Set(sharedDecls);
  const programDecls = shareProgramDecls(entries, sharedDecls);
  for (const e of entries) {
    if (!e || e.program) continue;
    const kept = e.parts ? e.parts.filter((part) => !sharedSet.has(part)) : null;
    const preamble = kept !== null
      ? e.guard + (kept.length ? kept.join('\n  ') + '\n  ' : '')
      : e.preamble;
    // Factory-scope code: guard state, hoisted branch helpers, and the
    // closure declarations (regexes above all), matching where the
    // in-process compiler places them. Keeping them per call recompiled
    // every pattern on every validation.
    e.factory = (preamble ? preamble + '\n' : '') + (e.closures ? e.closures + '\n' : '');
    if (e.err) for (const h of sharedDecls) e.err = e.err.split(h).join('');
  }

  // Deduplicate function bodies — many schemas produce identical or near-identical code
  const bodyMap = new Map(); // body → index
  const bodies = [];
  const errMap = new Map();
  const errBodies = [];

  const indices = entries.map((e) => {
    if (!e) return [-1, -1];
    // The dedupe key must include the factory code: two schemas can emit an
    // identical body that references _re1 with different patterns, and the
    // pattern now lives only in the factory-scope declaration.
    const key = e.factory + '\u0000' + e.hybridBody;
    let hi = bodyMap.get(key);
    if (hi === undefined) {
      hi = bodies.length;
      bodies.push({ factory: e.factory, body: e.hybridBody });
      bodyMap.set(key, hi);
    }
    let ei = -1;
    if (e.err) {
      ei = errMap.get(e.err);
      if (ei === undefined) {
        ei = errBodies.length;
        errBodies.push(e.err);
        errMap.set(e.err, ei);
      }
    }
    return [hi, ei, e.msg, e.prep];
  });

  // Generate compact bundle
  const isEsm = format === 'esm';
  let out = isEsm
    ? `// Auto-generated by ata-validator ${ATA_VERSION}, do not edit\n`
    : `// Auto-generated by ata-validator ${ATA_VERSION}, do not edit\n'use strict';\n`;
  if (bundleUsesSafeRe || entries.some((e) => e !== null && `${e.factory || ''}${e.err || ''}`.includes('__ataSafeRe('))) out += getSafeRegexEmbed() + '\n';
  if (sharedDecls.length) out += sharedDecls.join('\n') + '\n';
  out += programDecls;
  const declKW = isEsm ? 'const' : 'var';
  out += `${declKW} R=Object.freeze({valid:true,errors:Object.freeze([])});\n`;

  // User format functions are referenced as _uf_<name> by the hybrid and error
  // bodies. Collect them across all schemas (deduped by name) and embed via
  // Function#toString so the bundle stays self-contained.
  // One declaration per helper name. The name is one to one with the
  // format name, so two entries under one name are the same format; were
  // they bound to different functions the bundle could not serve both, so
  // that is refused rather than letting one schema run another's checker.
  const fmtSeen = new Map();
  const fmtAll = [];
  for (const e of entries) {
    if (!e || !e.fmt) continue;
    for (const entry of e.fmt) {
      const prev = fmtSeen.get(entry.name);
      if (prev !== undefined) {
        if (prev !== entry.fn) throw new Error(`ata: custom format "${entry.format === null ? formatFromName(entry.name) : entry.format}" is bound to two different functions in this bundle`);
        continue;
      }
      fmtSeen.set(entry.name, entry.fn);
      fmtAll.push(entry);
    }
  }
  const fmtOut = emitFormatDecls(fmtAll, opts && opts.formatMode, declKW);
  out += fmtOut.decls;

  // Shared hybrid factories
  out += `${declKW} H=[\n`;
  out += bodies
    .map((b) => `function(R,E){${b.factory}return function(d){${b.body}}}`)
    .join(',\n');
  out += '\n];\n';

  // Shared error functions
  const reports = shareReports(errBodies.filter((b) => b !== PROGRAM_RESULT));
  out += reports.decls;
  out += `${declKW} EF=[\n`;
  const errTexts = reports.bodies.map((b) => `function(d){var _all=true;${b}}`);
  out += errBodies.map((b) => (b === PROGRAM_RESULT ? b : errTexts.shift())).join(',\n');
  out += '\n];\n';

  // Build validators from shared templates
  const withMsgs = indices.some((x) => x[2] != null);
  if (withMsgs) out += messagesRuntime(declKW) + `${declKW} _ataMsgWrap=function(f,m){return function(d){return m(f(d))}};\n`;
  if (abortEarly) out += `${declKW} _ataA=${ABORT_SRC};\n${declKW} _ataAbortWrap=function(f){return function(d){var r=f(d);return r.valid?r:_ataA}};\n`;
  // The code-point counter, as in bundleStandalone: asked before the passes over
  // the data are written, each of which carries its own.
  const countsPoints = /\b_cpLen\(/.test(out) && !/function _cpLen\b/.test(out);
  const arrBody = indices
    .map(([hi, ei, msg, prep]) => {
      if (hi < 0) return 'null';
      let fn = ei >= 0 ? `H[${hi}](R,EF[${ei}])` : `H[${hi}](R,function(){return{valid:false,errors:[]}})`;
      if (msg != null) fn = `_ataMsgWrap(${fn},_ataMsgFor(${msg}))`;
      if (abortEarly) fn = `_ataAbortWrap(${fn})`;
      if (prep != null) fn = `(function(f){${prep}})(${fn})`;
      if (msg != null || abortEarly || prep != null) return fn;
      if (ei >= 0) return `H[${hi}](R,EF[${ei}])`;
      return `H[${hi}](R,function(){return{valid:false,errors:[]}})`;
    })
    .join(',');
  if (isEsm) {
    out += `const validators=[${arrBody}];\nexport default validators;\nexport { validators${fmtOut.exportsSetFormats ? ', setFormats' : ''} };\n`;
  } else {
    out += `module.exports=[${arrBody}];\n`;
    if (fmtOut.exportsSetFormats) out += 'module.exports.setFormats=setFormats;\n';
  }

  if (countsPoints) {
    const head = isEsm ? 0 : out.indexOf("'use strict';\n") + "'use strict';\n".length;
    const at = isEsm ? out.indexOf('\n') + 1 : head;
    out = out.slice(0, at) + _CP_LEN_SOURCE + '\n' + out.slice(at);
  }
  return out;
}

function loadBundle(Validator, mods, schemas, opts) {
  return schemas.map((schema, i) => {
    if (mods[i]) return Validator.fromStandalone(mods[i], schema, opts);
    return new Validator(schema, opts);
  });
}

// A module written here may end up inline in an HTML page, inside a <script>
// element, and the HTML parser ends that element at the first `</script` it
// sees, whatever JavaScript context it is in. A schema string carrying one, an
// enum value, a pattern, a property name, closed the element early and handed
// the rest of the module to the HTML parser. `<!--` changes how the parser
// reads the element too. Both are written with `\x3C` for the `<`, an escape
// that means the same character in a string, a template and a regular
// expression, with or without the u flag. An escaped `\<`, which the emitters
// do not write but a pattern could carry, has its backslash dropped, since
// `\x3C` already is the escape. A module with neither sequence, which is
// nearly every one, comes back as the same string.
// The match is the `<` and what follows; the backslashes before it are
// counted from the match offset. Matching them as part of the pattern made
// the scan re-read a run of backslashes at every `<` after it, so an enum
// value of 40000 backslashes and `<a` took 6.5 s. One pass, whatever the run.
function htmlSafe(src) {
  if (typeof src !== 'string' || src.indexOf('<') === -1) return src;
  let out = '';
  let last = 0;
  const re = /<(\/script|!--)/gi;
  let m;
  while ((m = re.exec(src)) !== null) {
    const at = m.index;
    let bs = 0;
    while (at - bs - 1 >= last && src.charCodeAt(at - bs - 1) === 92) bs++;
    out += src.slice(last, at - (bs % 2)) + '\\x3C' + m[1];
    last = at + m[0].length;
  }
  return last === 0 ? src : out + src.slice(last);
}
// A surrogate outside a pair has no UTF-8 form: a module holding one, written
// to a file, is read back with U+FFFD in its place, so a property named
// ";\ud800" was reported at "/;\ufffd". The writers put such a character
// into their literals as an escape (ptrSeg in lib/js-compiler-errors.js,
// JSON.stringify everywhere else); this holds every text that leaves to it.
// `\ud800` means the same character in a string, a template and a regular
// expression, with or without the u flag. One that follows an odd run of
// backslashes is itself escaped, and takes that backslash's place. A text
// without one, which is nearly every text, comes back as the same string.
const wellFormed = typeof ''.isWellFormed === 'function' ? (s) => s.isWellFormed() : (s) => !/\p{Cs}/u.test(s);
function surrogateSafe(src) {
  if (typeof src !== 'string' || wellFormed(src)) return src;
  let out = '';
  let last = 0;
  const re = /[\uD800-\uDFFF]/gu;
  let m;
  while ((m = re.exec(src)) !== null) {
    const at = m.index;
    let bs = 0;
    while (at - bs - 1 >= last && src.charCodeAt(at - bs - 1) === 92) bs++;
    out += src.slice(last, at - (bs % 2)) + '\\u' + src.charCodeAt(at).toString(16);
    last = at + 1;
  }
  return out + src.slice(last);
}
// What a writer hands out: the text with the schema's own text turned back
// (lib/schema-text.js), then made safe for a page and for a file. `_held` in
// the options (the build's, lib/aot-build.js) keeps the text as it is written
// here, for a caller that still has a specifier to write into it and finishes
// it itself.
const finished = (text) => surrogateSafe(htmlSafe(plain(text)));
const keepsHeld = (args) => { for (const a of args) if (a !== null && typeof a === 'object' && !Array.isArray(a) && a._held === true) return true; return false; };
// The internal decline never leaves a writer: it is an Error there, as the
// writers' other refusals are.
const htmlSafeResult = (fn) => function () {
  try {
    const text = fn.apply(this, arguments);
    return keepsHeld(arguments) ? text : finished(text);
  } catch (e) {
    if (e !== DECLINE) throw e;
    throw new Error('ata: this schema cannot be written as a module; validate with the runtime Validator');
  }
};
const htmlSafeOnly = (fn) => function () { return htmlSafe(fn.apply(this, arguments)); };

// Pattern tables (lib/pattern-table.js) in a module or bundle `ata build`
// writes. The writers embed the linear engine once, as `__ataSafeRe`, and
// call it on each pattern's literal. With tables the embed is the runner and
// a table for each pattern, and the calls read the table: all or none, so a
// pattern without a table, or a use of the engine other than a call on a
// literal, leaves the engine in. A module that takes the engine from the
// shared error runtime keeps it. 'auto' writes whichever of the two is the
// smaller, by an estimate of the minified bytes: the rest of the text is
// the same in both but for the calls.
function applyPatternTables(text, mode) {
  if (mode === 'never' || typeof text !== 'string') return text;
  const embed = getSafeRegexEmbed();
  const at = text.indexOf(embed);
  if (at < 0 || text.indexOf(embed, at + embed.length) >= 0) return text;
  const rest = text.slice(0, at) + text.slice(at + embed.length);
  // A call on a literal: the pattern is the schema's text, so between the
  // parentheses stands one held piece and nothing else.
  const CALL = /__ataSafeRe\(([^\x00-\x7f]+)\)/g;
  const srcs = new Set();
  for (const m of rest.matchAll(CALL)) { let src; try { src = JSON.parse(plain(m[1])); } catch { return text; } if (typeof src !== 'string') return text; srcs.add(src); }
  if (srcs.size === 0 || /__ataSafeRe\s*\(/.test(rest.replace(CALL, ''))) return text;
  const PT = require('./pattern-table.js');
  const tables = PT.tablesFor(srcs);
  if (tables === null) return text;
  const decl = PT.runnerSource() + '\nconst __ataPatternTables = new Map([' + [...tables].map(([src, expr]) => `[${heldValue(src)},${expr}]`).join(',') + ']);\nconst __ataPT = (s) => __ataPatternTables.get(s);';
  const out = (text.slice(0, at) + decl + text.slice(at + embed.length)).replace(/\b__ataSafeRe\b/g, '__ataPT');
  // Never the engine beside a table.
  if (/compileSafe|__ataSafeRe|instruction budget/.test(out)) return text;
  if (mode === 'always') return out;
  const runner = PT.runnerSource();
  const delta = (minifiedLength(out) - runner.length + PT.SIZES.runner) - (minifiedLength(text) - embed.length + PT.SIZES.engine);
  return delta + PT.AUTO_MARGIN <= 0 ? out : text;
}
// `at`: the position of the writer's options among its arguments.
const withPatternTables = (fn, at) => function () {
  const opts = arguments[at];
  const mode = require('./pattern-table.js').patternTablesMode(opts && typeof opts === 'object' ? opts.patternTables : undefined);
  return applyPatternTables(fn.apply(this, arguments), mode);
};

module.exports = {
  toStandalone: htmlSafeResult(toStandalone),
  toStandaloneModule: htmlSafeResult(withPatternTables(toStandaloneModule, 1)),
  toCompactModule: htmlSafeResult(toCompactModule),
  toSchemaModule: htmlSafeResult(toSchemaModule),
  registrySource: htmlSafeResult(registrySource),
  compactDecline,
  // `schemas`: the validators (or schemas) whose compact modules will import
  // this runtime; parts none of them needs are left out. Omitted, the
  // runtime carries every part.
  // `schemaMode`: the runtime schema modules import, which also answers the
  // verdict (createValidator).
  // The runtime is the library's own files, never in the alphabet: it is not
  // turned back, which would change a character of theirs in U+0080 to U+00FF.
  errorRuntimeSource: htmlSafeOnly((format, schemas, schemaMode) => {
    const er = loadErrorRuntime();
    if (!Array.isArray(schemas)) return er.errorRuntimeSource(format, ATA_VERSION, undefined, !!schemaMode);
    // Walked with `default` kept: a compact module embeds its schema with
    // the defaults when it has any, and asks the runtime for the pass.
    const { stripAnnotationsKeepingDefaults: stripAnnotations } = require('./schema-strip');
    const embedded = schemas.map((x) => stripAnnotations(x && typeof x === 'object' && x._schemaObj !== undefined ? x._schemaObj : x));
    // A module reaches the registered schemas (`schemas` option) through
    // $ref, so what they use the runtime must carry too. Read from the
    // validator's map, since the validator may not have compiled yet: a
    // pattern that lived only in a registered schema was missed, the runtime
    // went out without the pattern engine, and the module matched on the
    // platform RegExp.
    for (const x of schemas) {
      if (!x || typeof x !== 'object' || !(x._schemaMap instanceof Map)) continue;
      for (const ext of x._schemaMap.values()) if (ext && typeof ext === 'object') embedded.push(stripAnnotations(ext));
    }
    const features = er.runtimeFeatures(embedded);
    for (const x of schemas) if (x && x._jsFn && x._jsFn._usesSafeRe) features['safe-regex'] = true;
    return er.errorRuntimeSource(format, ATA_VERSION, features, !!schemaMode);
  }),
  bundle: htmlSafeResult(bundle),
  bundleStandalone: htmlSafeResult(withPatternTables(bundleStandalone, 2)),
  bundleCompact: htmlSafeResult(withPatternTables(bundleCompact, 2)),
  loadBundle,
};

// Every emitter registers the code generator before it runs (needCodegen).
for (const k of Object.keys(module.exports)) {
  const f = module.exports[k];
  if (typeof f === 'function') module.exports[k] = function (...a) { needCodegen(); return f.apply(this, a); };
}
// For the build and the command line only, not part of ata-validator/aot.
Object.defineProperty(module.exports, '_generationBlocked', { value: generationBlocked, enumerable: false });
Object.defineProperty(module.exports, '_finished', { value: finished, enumerable: false });
// For serverModuleFor (lib/aot-build.js), its one way out of the package.
Object.defineProperty(module.exports, '_serverModule', { value: htmlSafeResult(serverModuleText), enumerable: false });
Object.defineProperty(module.exports, '_refsResolveWithin', { value: refsResolveWithin, enumerable: false });
// For tests/test_module_scopes.js.
Object.defineProperty(module.exports, '_topLevelParts', { value: topLevelParts, enumerable: false });
