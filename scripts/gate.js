'use strict';

// The gate: every way this package answers for a schema, against one
// reference, the Validator with default options, on the same documents.
//
// ata answers through many paths: generated code, the interpreted engine, the
// modules `ata build` writes in several forms, the error runtime they share,
// and the backends of ata-validator/ir. A fix made in one of them and not in
// another is the bug this project has had most often, and a suite per path
// does not show it, because each suite has its own documents and its own
// idea of what to compare. Here a path is one entry in PATHS: how to build
// it, and which fields of an error it promises. Adding a path to the package
// means adding it here.
//
// What is compared, for every document: the verdict (isValid and validate),
// the errors' fields the path promises, in order where the path promises
// order, and the document afterwards (defaults filled). A path may decline a
// schema (null), which is counted and never guessed. The one difference
// allowed is the documented one: a module that cannot build error detail
// reports the single ATA9000 error.
//
//   node scripts/gate.js                     the official suite, every dialect
//   node scripts/gate.js --schemastore <dir> SchemaStore's samples as well
//   node scripts/gate.js --paths a,b         only these paths
//   node scripts/gate.js --json <file>       the counts as JSON as well
//   node scripts/gate.js --assert-format-off every path built with
//                                            assertFormat: false (see OFF below)
//
// scripts/gate-report.js writes docs/correctness-report.md from --json.
// tests/test_gate_suite.js runs the first form in `npm test`.

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');

const ROOT = path.join(__dirname, '..');
// Generated code is what the default path is here: the twin that answers a
// schema's first calls with the interpreted engine is off, as in tests/run.js.
process.env.ATA_NO_SMALL_TWIN = '1';
const { Validator } = require(ROOT);
const aot = require(path.join(ROOT, 'lib/aot-impl'));
const build = require(path.join(ROOT, 'build'));
const { fromCompiledPlain } = require(path.join(ROOT, 'lib/compiled-plain'));
const { errorRuntimeSource, runtimeFeatures } = require(path.join(ROOT, 'lib/error-runtime'));
const { stripAnnotationsKeepingDefaults } = require(path.join(ROOT, 'lib/schema-strip'));
const ATA_VERSION = require(path.join(ROOT, 'lib/version'));

const RICH = ['code', 'keyword', 'instancePath', 'schemaPath', 'params', 'message', 'expected', 'received', 'detail', 'suggestion', 'related', 'rank', 'docUrl'];
const MODULE = ['code', 'keyword', 'instancePath', 'schemaPath', 'params', 'message', 'docUrl'];
const PLAIN = ['keyword', 'instancePath', 'schemaPath', 'params', 'message'];
const VERBOSE = RICH.concat(['parentSchema', 'schema', 'data']);
const PLAIN_VERBOSE = PLAIN.concat(['parentSchema', 'schema', 'data']);
// The nodes form (lib/ir/nodes.mjs) gives each error's instancePath and
// message and nothing else of it, branchErrors included.
const NODES = ['instancePath', 'message'];
const pick = (fields) => function f(e) { return fields.map((k) => e[k]).concat([Array.isArray(e.branchErrors) ? e.branchErrors.map(f) : null]); };

// The real path: require.cache is keyed by it, and on macOS the temporary
// directory is reached through a link, so the cache entries below never
// matched and every module loaded from it stayed.
const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ata-gate-')));
let seq = 0;
// Compiled as a file of this package, so a module's `ata-validator/order` import resolves to it.
const loadCjs = (src) => { const m = new Module('gate'); m.filename = path.join(ROOT, 'gate-module.cjs'); m.paths = Module._nodeModulePaths(ROOT); m._compile(src, m.filename); return m.exports; };
// A module that imports a runtime file: both written to a directory of their own.
function loadWithRuntime(src, runtimeName, runtimeSrc) {
  const d = path.join(tmp, String(seq++)); fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(d, runtimeName), runtimeSrc);
  const f = path.join(d, 'm.cjs'); fs.writeFileSync(f, src);
  const m = require(f);
  // Let go of the module both ways it is held: the cache and the gate's own
  // list of children.
  for (const k of Object.keys(require.cache)) if (k.startsWith(d)) delete require.cache[k];
  module.children = module.children.filter((c) => !c.filename.startsWith(d));
  return m;
}

// The ES modules of ata-validator/ir, loaded once (main awaits this).
let ir = null; let K = null; let plans = null; let functionBody = null; let nodes = null;
// A file URL: on Windows an absolute path is not one the ESM loader takes.
const at = (f) => require('node:url').pathToFileURL(path.join(ROOT, f)).href;
async function loadIr() {
  ir = await import(at('lib/ir/index.mjs'));
  K = await import(at('lib/kernels/index.mjs'));
  plans = await import(at('lib/kernels/plan-rich.mjs'));
  ({ functionBody } = await import(at('lib/ir/emit.mjs')));
  nodes = { ...(await import(at('lib/ir/nodes.mjs'))), ...(await import(at('lib/ir/nodes-kernel.mjs'))), all: await import(at('lib/kernels/nodes.mjs')) };
  // The 2.0 features, for the v2 paths: loaded here so that a caller that
  // takes PATHS without run() (tests/test_keyword_named_names.js) has them.
  v2f = await import(at('index.v2.features.mjs'));
  ({ featuresFor: tableFor } = await import(at('features/index.mjs')));
}
const irModule = (src) => new Function('K', functionBody(src))(K);
const irData = (src) => { const m = /^import \{([^}]*)\} from "[^"\n]*"\n/.exec(src); return new Function('K', `const {${m[1]}}=K\n` + src.slice(m[0].length).replace(/^export const\{isValid,validate\}=/m, 'const{isValid,validate}=') + 'return{isValid,validate}')(K); };
// A nodes module: its kernel (every check on, or the text written for the
// schema's flags) and its ata-validator/kernels imports handed in.
const nodesKernelOf = (text) => new Function(text.replace(/^export const /gm, 'const ') + '\nreturn {V,O,C,U,L,R,W,nEmail,nUri,nUrl,nUuid,nDate,nDateTime}')();
const nodesModule = (src, N) => new Function('N', 'K', src.replace(/^import \{([^}]*)\} from "ata-validator\/kernels"$/m, 'const {$1}=K').replace(/^import \{([^}]*)\} from "[^"]*"$/m, 'const {$1}=N').replace(/^export const /m, 'const ') + '\nreturn {validate:typeof validate==="undefined"?null:validate,isValid}')(N, K);
// Why the nodes paths declined each schema, by path and reason.
const nodesRefused = {};
// With `verdict`, isValid is the module written for the verdict alone, on the
// kernel without its errors, beside the validate() of the full module.
function nodesPath(useDefaults, flagged, table, fast, verdict) {
  return { fields: NODES, branches: false, ref: { richErrors: false, useDefaults }, fills: true, build: (s, o, name) => {
    const r = nodes.nodeModule(s, { ...o, useDefaults, ...(table ? { table: true, names: true } : {}), ...(fast ? { fast: true } : {}) });
    if (r.source === null) { const m = nodesRefused[name] || (nodesRefused[name] = {}); m[r.refused] = (m[r.refused] || 0) + 1; return null; }
    const m = nodesModule(r.source, flagged ? nodesKernelOf(nodes.nodesKernel(r.flags)) : nodes.all);
    if (!verdict) return m;
    const v = nodes.nodeModule(s, { ...o, useDefaults, only: 'isValid' });
    if (v.source === null || v.flags.__er) throw new Error('the verdict alone is refused where the full module is written: ' + v.refused);
    return { validate: m.validate, isValid: nodesModule(v.source, nodesKernelOf(nodes.nodesKernel(v.flags))).isValid };
  } };
}
const irRefused = (e) => e && typeof e.message === 'string' && e.message.startsWith('ir:');
// The pattern table paths write every pattern that takes the linear engine as
// a table (lib/ir/pattern-table.mjs, patternTables: 'always') wherever each
// pattern of the module has one; where the construction refuses one, the
// module keeps the engine, and that is its answer. How many modules carried
// a table, by path, so that a run where none did is seen, and how many
// carried a table and the engine together, which none may.
// Also, of the modules written for a schema holding a pattern that takes the
// linear engine (`patternLinear`), how many kept the engine
// (`patternEngine`): with every such pattern taken, the modules with a table
// are all of them.
const patternTabled = {};
const patternMixed = {};
const patternLinear = {};
const patternEngine = {};
const linearPattern = (schema) => {
  const seen = new Set();
  const walk = (n) => {
    if (n === null || typeof n !== 'object' || seen.has(n)) return false;
    seen.add(n);
    if (Array.isArray(n)) return n.some(walk);
    if (typeof n.pattern === 'string' && safeEngine(n.pattern)) return true;
    if (n.patternProperties && typeof n.patternProperties === 'object' && !Array.isArray(n.patternProperties) && Object.keys(n.patternProperties).some(safeEngine)) return true;
    return Object.keys(n).some((k) => walk(n[k]));
  };
  return walk(schema);
};
const safeEngine = (p) => { try { return require('../lib/pattern-choice.js').useSafeEngine(p); } catch { return false; } };
const tabled = (name, src, schema) => {
  if (typeof src !== 'string') return src;
  const table = /[\w$]*patternTable[\w$]*\(/.test(src);
  const engine = /compileSafe|__ataSafeRe/.test(src);
  if (schema !== undefined && linearPattern(schema)) {
    patternLinear[name] = (patternLinear[name] || 0) + 1;
    if (engine && !table) patternEngine[name] = (patternEngine[name] || 0) + 1;
  }
  if (!table) return src;
  patternTabled[name] = (patternTabled[name] || 0) + 1;
  if (engine) patternMixed[name] = (patternMixed[name] || 0) + 1;
  return src;
};

// The 2.0 Validator's paths, from a bundle of one of its entries. `rich`: the
// bundle registers the richErrors feature, so the errors carry the rich
// fields; without it they are held to the fields and the key set of the
// Validator's `richErrors: false` errors.
function v2Paths(bundle, label, rich) {
  const F = rich ? RICH : PLAIN;
  const VF = rich ? VERBOSE : PLAIN_VERBOSE;
  const R = (o) => (rich ? o : { ...o, richErrors: false });
  const keys = !rich;
  const v2 = (opts) => async (s, o) => {
    const B = await import(require('node:url').pathToFileURL(bundle).href);
    const out = (e) => { if (e && /^ata2:/.test(String(e.message))) { const k = String(e.message).slice(6, 60); (globalThis.__ata2 || (globalThis.__ata2 = {}))[k] = (globalThis.__ata2[k] || 0) + 1; return true; } return false; };
    try { const v = new B.Validator(s, o ? { ...o, ...opts } : opts); v.isValidObject(null); v.validate(null); return { validate: (d) => v.validate(d), isValid: (d) => v.isValidObject(d) }; } catch (e) { if (out(e)) return null; throw e; }
  };
  return {
    [label]: { fields: F, keys, ref: R(undefined), fills: true, async: true, build: v2(undefined) },
    [label + ', plain errors']: { fields: PLAIN, ref: { richErrors: false }, fills: true, async: true, build: v2({ richErrors: false }) },
    // Without the rich fields, the messages are still the Validator's default ones.
    ...(rich ? {} : { [label + ', messages']: { fields: PLAIN.slice(), fills: true, async: true, build: v2(undefined) } }),
    // A default is filled only when asked for; the paths without the option
    // are held to a document left as it came.
    [label + ', defaults']: { fields: F, keys, ref: R({ useDefaults: true }), fills: true, async: true, build: v2({ useDefaults: true }) },
    [label + ', formats off']: { fields: F, keys, ref: R({ assertFormat: false }), fills: true, async: true, build: v2({ assertFormat: false }) },
    [label + ', verbose']: { fields: VF, keys, ref: R({ verbose: true }), fills: true, async: true, build: v2({ verbose: true }) },
    [label + ', abortEarly']: { fields: MODULE, ref: { abortEarly: true, engine: 'interpreter' }, fills: true, async: true, build: v2({ abortEarly: true }) },
    [label + ', coerce']: { fields: F, keys, ref: R({ coerceTypes: true }), fills: true, async: true, build: v2({ coerceTypes: true }) },
    [label + ', coerce array']: { fields: F, keys, ref: R({ coerceTypes: 'array' }), fills: true, async: true, build: v2({ coerceTypes: 'array' }) },
    [label + ', remove']: { fields: F, keys, ref: R({ removeAdditional: true }), fills: true, async: true, build: v2({ removeAdditional: true }) },
    [label + ', tiered up']: { fields: F, keys, ref: R(undefined), fills: true, async: true, build: async (s, o) => { const b = await v2(undefined)(s, o); if (b === null) return null; const B = await import(require('node:url').pathToFileURL(bundle).href); const v = new B.Validator(s, o); if (!(await v._tierUp())) throw new Error('tier-up refused'); const tag = (f) => (d) => { try { return f(d); } catch (e) { e.message += ' | schema ' + JSON.stringify(s).slice(0, 400) + ' | doc ' + JSON.stringify(d).slice(0, 200); throw e; } }; return { validate: tag((d) => { const r = v.validate(d); if (!r.valid) r.errors.length; return r; }), isValid: tag((d) => v.isValidObject(d)) }; } },
    [label + ', JSON text']: { fields: F, keys, ref: R(undefined), json: true, fills: false, async: true, build: async (s, o) => { const b = await v2(undefined)(s, o); if (b === null) return null; const B = await import(require('node:url').pathToFileURL(bundle).href); const v = new B.Validator(s, o); return { validate: (d) => v.validateJSON(JSON.stringify(d)), isValid: (d) => v.isValidJSON(JSON.stringify(d)) }; } },
    // The first call is validate here, after which an entry may compile its
    // verdicts at a later call.
    [label + ', validate first']: { fields: F, keys, ref: R(undefined), fills: true, async: true, build: async (s, o) => {
      const B = await import(require('node:url').pathToFileURL(bundle).href);
      try { const v = new B.Validator(s, o); v.validate(null); return { validate: (d) => v.validate(d), isValid: (d) => v.isValidObject(d) }; } catch (e) { if (e && /^ata2:/.test(String(e.message))) return null; throw e; }
    } },
  };
}

// The small engine, with every schema-decided group registered (lib/groups.js)
// as the full 2.0 entries have them. Held here: the core paths below load
// copies of their own.
const { createSmall } = require(path.join(ROOT, 'lib/engine-small.js'));
// The 2.0 files are loaded below by path, where no entry has registered
// IDNA2008 for them: they name the stand-in (lib/idna.browser.js), which
// refuses idn-hostname and idn-email until something registers the checks.
// ata-validator/idna does, as the Node entries of the 2.0 Validator do
// (index.v2.node.js), so these paths check what the Validator checks.
require(path.join(ROOT, 'idna.js'));
require(path.join(ROOT, 'lib/validator-small.js')).Validator.use(...require(path.join(ROOT, 'lib/features/groups.js')).all);

// The small core of 2.0.0-rc.1 (lib/validator-small.js) with the features
// named registered, the reference of the core paths registered behind a $ref
// (refMake below). The registry is the module's, and the pieces the engine
// reads are lib/groups.js's, so each set of features gets its own copy of the
// two and of the engine that reads them.
let v2f = null; let tableFor = null;
const cores = new Map();
const FRESH = ['validator-small.js', 'groups.js', 'engine-small.js'].map((f) => path.join(ROOT, 'lib', f));
function coreWith(names) {
  const key = [...names].sort().join(',');
  let V = cores.get(key);
  if (V === undefined) {
    for (const f of FRESH) delete require.cache[f];
    const small = require(FRESH[0]); V = small.Validator;
    if (names.length) V.use(...names.map((n) => v2f[n]));
    for (const f of FRESH) delete require.cache[f];
    cores.set(key, V);
  }
  return V;
}
// The core paths: each schema with options, and optionally registered
// through `schemas` behind a $ref (`wrap`), on the plugin's core (the table
// core, lib/core/table/entry.mjs) with exactly the pieces featuresFor() names,
// against the Validator built the same way. A schema built with fewer pieces
// than it needs is refused, never answered by what an earlier schema
// registered.
const asDoc = (s) => { const id = typeof s.$id === 'string' && s.$id !== '' && s.$id[0] !== '#' ? s.$id : 'https://example.com/gate-root.json'; return [id, id === s.$id ? s : { ...s, $id: id }]; };
const wrapped = (s, opts) => { const [id, doc] = asDoc(s); return [typeof s.$schema === 'string' ? { $schema: s.$schema, $ref: id } : { $ref: id }, { ...opts, schemas: [doc] }]; };
// The caller's documents beside the ones a path registers itself.
const withDocs = (o, given) => (given && given.schemas ? { ...o, schemas: [...(o.schemas || []), ...given.schemas] } : o);
// A boolean schema cannot be a registered document with an $id, so it is given directly.
const isDoc = (s) => s !== null && typeof s === 'object' && !Array.isArray(s);
function corePath(opts, wrap) {
  // `--assert-format-off` (OFF, below) joins the options of every core path.
  const make = (s, given) => { const O = OFF ? { ...OFF, ...opts } : opts; const [r, o] = wrap && isDoc(s) ? wrapped(s, O) : [s, O]; return [r, withDocs(o, given)]; };
  return {
    fields: PLAIN, ref: { ...opts, richErrors: false }, fills: true,
    // Registered behind a $ref, the reference is the 2.0 Validator with every
    // feature but the error-shape ones registered, built the same way: the 1.x
    // Validator reads a relative reference inside a registered document
    // differently (SchemaStore's foundryvtt and cinnamon schemas), which is
    // not a question of features.
    refMake: wrap ? (s, given) => { const [r, o] = make(s, given); try { const v = new (coreWith(FULL))(r, o); v.isValidObject(null); return v; } catch (e) { if (/^ata2:/.test(String(e && e.message))) return null; throw e; } } : null,
    async: true,
    build: async (s, given) => {
      const [r, o] = make(s, given);
      // featuresFor() names what the verdict needs; branches and order, which
      // it never names, give the errors the Validator's anyOf/oneOf details
      // and order, which is what these paths compare.
      // A reference that resolves to nothing is refused (fail closed), and the
      // schema declined, as on the table core paths; any other refusal is a
      // set of pieces featuresFor() got wrong, and throws.
      let v;
      try { const V = await tableWith([...tableFor(r, o), 'branches', 'order']); v = new V(r, o); v.isValidObject(null); v.validate(null); } catch (e) { if (/^ata2: cannot resolve /.test(String(e && e.message))) return null; throw e; }
      return { validate: (d) => v.validate(d), isValid: (d) => v.isValidObject(d) };
    },
  };
}
// The table web engine (lib/core/table/web.mjs), which the integrations'
// wrappers import as ata-validator/v2/web: handed the pieces a schema can
// need, lax among them, against the 2.0 Validator with every feature
// (lib/validator-full.js), plain errors and no default filling, which is
// what it promises to answer as. Its errors are held to the plain fields,
// `code` and `path`, and their key sets. A schema either side refuses
// ("ata2: ...") is declined. `wrap`: the schema registered behind a $ref, as
// the core paths do. `formats`: the caller's own format functions, which
// stand before the built-in checks.
const WEB = PLAIN.concat(['code', 'path']);
let web = null;
function webPath(wrap, formats) {
  const refused = (e) => { if (/^ata2:/.test(String(e && e.message))) return null; throw e; };
  const make = (s, docs) => { const [r, o] = wrap && isDoc(s) ? wrapped(s, {}) : [s, {}]; return [r, withDocs(o, docs)]; };
  const given = formats ? { formats } : {};
  const V2 = () => { const V = require(path.join(ROOT, 'index.v2.full.js')).Validator; V.use(require(path.join(ROOT, 'lib/features/metaschemas.js')).metaschemas); return V; };
  return {
    fields: WEB, keys: true, fills: true, async: true,
    refMake: (s, docs) => { const [r, o] = make(s, docs); try { const v = new (V2())(r, { ...o, ...given, richErrors: false, useDefaults: false }); v.isValidObject(null); return v; } catch (e) { return refused(e); } },
    build: async (s, docs) => {
      if (web === null) {
        const meta = new Map(); require(path.join(ROOT, 'lib/features/metaschemas.js')).metaschemas.add(meta);
        web = { table: (await import(at('lib/core/table/web.mjs'))).compile, pieces: await tablePieces(WEB_PIECES), opts: { meta, checks: { ...require(path.join(ROOT, 'lib/features/formats.js')).formats.checks, ...require(path.join(ROOT, 'lib/features/uri.js')).uri.checks }, safe: require(path.join(ROOT, 'lib/safe-regex.js')).compileSafe, dup: require(path.join(ROOT, 'lib/unique-dup.js')).duplicatePair } };
      }
      const [r, o] = make(s, docs);
      try { const e = web.table(r, { ...web.opts, ...given, schemas: o.schemas, pieces: web.pieces }); e.isValid(null); e.validate(null); return e; } catch (e) { return refused(e); }
    },
  };
}
const FULL = ['errorMessages', 'metaschemas', 'coerceTypes', 'removeAdditional', 'formatsOff', 'formats', 'uri', 'draft7', 'defaults', 'uniqueItems', 'branchCollapse', 'patterns'];
const FMT = { date: (x) => /^\d{4}-\d\d-\d\d$/.test(x), uri: (x) => x.includes(':'), email: (x) => x.includes('@') };
const CORE_PATHS = {
  'v2 core + featuresFor': corePath({}),
  'v2 core + featuresFor, defaults': corePath({ useDefaults: true }),
  'v2 core + featuresFor, formats off': corePath({ assertFormat: false }),
  'v2 core + featuresFor, formats given': corePath({ formats: FMT }),
  'v2 core + featuresFor, schemas map': corePath({}, true),
};

// A path: build(schema) returns { validate, isValid } or null when it declines
// the schema. `fields` are the error fields it promises; `ref` the Validator
// options its answers are those of; `ordered: false` where it promises the
// errors and not their order; `abort` where ATA9000 may stand for the list;
// `json` where it answers JSON text. `fills`: it fills defaults itself; a
// module does not (its caller asks it to), so its reference does not either.
// The table core (lib/core/table/entry.mjs), the 2.0 browser and worker
// Validator from rc.2: its registry is the module's, so one Validator with
// every piece registered but lax (a reference that names nothing is refused,
// as the reference declines it) and the option pieces. Held, as the plugin's
// core is, to the 2.0 Validator with plain errors. That exactly the pieces
// featuresFor() names take a schema, and that one fewer is refused by name,
// is held by tests/test_table_features_for.mjs, whose engine has a registry
// per call.
let tableV = null;
const TABLE_PIECES = ['pattern', 'patterns', 'deepEqual', 'uniqueItems', 'unevaluated', 'more', 'draft7', 'resources', 'dynamic', 'metaschemas', 'formats', 'uri', 'order', 'branches', 'abortEarly', 'defaults', 'coerceTypes', 'removeAdditional', 'richErrors', 'verbose', 'errorMessages', 'formatsOff'];
// What ata-validator/v2/web on the table core is handed beside rc.1's options:
// the keywords rc.1's compile() had built in, its error order and branches,
// and lax, as rc.1 failed a reference that names nothing in place.
const WEB_PIECES = ['pattern', 'deepEqual', 'more', 'unevaluated', 'dynamic', 'resources', 'draft7', 'lax', 'branches', 'order'];
// IDNA2008 registered for the ES module files as for the CommonJS ones above.
// A piece is its module under lib/core/table/pieces, or the format or uri twin
// under lib/features that carries the piece's marks.
const pieceFile = (n) => fs.existsSync(path.join(ROOT, `lib/core/table/pieces/${n}.mjs`)) ? `lib/core/table/pieces/${n}.mjs` : `lib/features/${n}.mjs`;
const tablePieces = async (names) => { await import(at('idna.mjs')); return Promise.all(names.map(async (n) => (await import(at(pieceFile(n))))[n])); };
// The table core with exactly the pieces named: a fresh instance of its entry
// module per set, so each has a registry of its own, as a page that registers
// only those has.
const tables = new Map();
const tableWith = async (names) => {
  const key = [...names].sort().join(',');
  if (!tables.has(key)) { const { Validator } = await import(at('lib/core/table/entry.mjs') + '?with=' + encodeURIComponent(key)); if (names.length) Validator.use(...(await tablePieces(names))); tables.set(key, Validator); }
  return tables.get(key);
};
function tablePath(opts, wrap) {
  const make = (s, given) => { const O = OFF ? { ...OFF, ...opts } : opts; const [r, o] = wrap && isDoc(s) ? wrapped(s, O) : [s, O]; return [r, withDocs(o, given)]; };
  const base = corePath(opts, wrap);
  return {
    fields: PLAIN, ref: { ...opts, richErrors: false }, fills: true, async: true, refMake: base.refMake,
    build: async (s, given) => {
      if (tableV === null) {
        const { Validator } = await import(at('lib/core/table/entry.mjs'));
        Validator.use(...(await tablePieces(TABLE_PIECES)));
        tableV = Validator;
      }
      const [r, o] = make(s, given);
      let v;
      // The richErrors piece is registered, so errors are rich unless asked otherwise.
      try { v = new tableV(r, { ...o, richErrors: false }); v.isValidObject(null); v.validate(null); } catch (e) { if (/^ata2:/.test(String(e && e.message))) return null; throw e; }
      return { validate: (d) => v.validate(d), isValid: (d) => v.isValidObject(d) };
    },
  };
}
const TABLE_PATHS = {
  'table core': tablePath({}),
  'table core, defaults': tablePath({ useDefaults: true }),
  'table core, formats off': tablePath({ assertFormat: false }),
  'table core, formats given': tablePath({ formats: FMT }),
  'table core, schemas map': tablePath({}, true),
};

const PATHS = {
  'interpreted engine': { fields: RICH, fills: true, build: (s, o) => { const v = new Validator(s, { ...o, engine: 'interpreter' }); return { validate: (d) => v.validate(d), isValid: (d) => v.isValidObject(d) }; } },
  'generated code, warm': { fields: RICH, fills: true, build: (s, o) => { const v = new Validator(s, o); for (let i = 0; i < 80; i++) v.isValidObject(i % 2 ? {} : []); return { validate: (d) => v.validate(d), isValid: (d) => v.isValidObject(d) }; } },
  // Under `useDefaults: true`, held to the Validator that fills: the
  // interpreted engine and the generated pass, each against the Validator
  // with the option.
  'interpreted engine, defaults': { fields: RICH, ref: { useDefaults: true }, fills: true, build: (s, o) => { const v = new Validator(s, { ...o, useDefaults: true, engine: 'interpreter' }); return { validate: (d) => v.validate(d), isValid: (d) => v.isValidObject(d) }; } },
  'generated code, defaults': { fields: RICH, ref: { useDefaults: true }, fills: true, build: (s, o) => { const v = new Validator(s, { ...o, useDefaults: true }); for (let i = 0; i < 80; i++) v.isValidObject(i % 2 ? {} : []); return { validate: (d) => v.validate(d), isValid: (d) => v.isValidObject(d) }; } },
  // The small engine (lib/engine-small.js) in the walk's place under the
  // Validator: not wired into the package yet, so it is put there for the
  // build of this one instance. Declined where it takes no part (createSmall
  // returns null and the walk answers).
  'small engine': { fields: RICH, fills: true, build: (s, o) => {
    const im = require(path.join(ROOT, 'lib/interpreter.js'));
    const real = im.createInterpreter; let used = false;
    im.createInterpreter = (schema, args) => { const e = createSmall(schema, args); if (e === null) return real(schema, args); used = true; return e; };
    try { const v = new Validator(s, { ...o, engine: 'interpreter' }); v.isValidObject(null); return used ? { validate: (d) => v.validate(d), isValid: (d) => v.isValidObject(d) } : null; } finally { im.createInterpreter = real; }
  } },
  // Bundles of the 2.0 entries, ESM files that export Validator: the browser
  // entry, which the worker conditions resolve to as well (ATA_V2_BUNDLE),
  // and ata-validator/v2/verdict-core, the same Validator with the verdict
  // core as a second engine (ATA_V2_EDGE_BUNDLE, named when that entry was
  // what the worker conditions resolved to); each also with the richErrors
  // feature registered (ATA_V2_RICH_BUNDLE, ATA_V2_EDGE_RICH_BUNDLE). A feature the
  // entry leaves out throws "ata2: ..." and the schema counts as declined.
  ...(process.env.ATA_V2_BUNDLE ? v2Paths(process.env.ATA_V2_BUNDLE, 'v2 entry', false) : {}),
  ...(process.env.ATA_V2_RICH_BUNDLE ? v2Paths(process.env.ATA_V2_RICH_BUNDLE, 'v2 entry, rich errors', true) : {}),
  ...(process.env.ATA_V2_EDGE_BUNDLE ? v2Paths(process.env.ATA_V2_EDGE_BUNDLE, 'v2 verdict core entry', false) : {}),
  ...(process.env.ATA_V2_EDGE_RICH_BUNDLE ? v2Paths(process.env.ATA_V2_EDGE_RICH_BUNDLE, 'v2 verdict core entry, rich errors', true) : {}),
  ...CORE_PATHS,
  ...TABLE_PATHS,
  'table web engine': webPath(false),
  'table web engine, schemas map': webPath(true),
  'table web engine, formats given': webPath(false, FMT),
  'closure tree': { fields: RICH, fills: true, build: (s, o) => { const v = new Validator(s, { ...o, engine: 'interpreter' }); for (let i = 0; i < 1100; i++) v.isValidObject(i % 2 ? {} : []); return { validate: (d) => v.validate(d), isValid: (d) => v.isValidObject(d) }; } },
  'JSON text': { fields: RICH, json: true, fills: false, build: (s, o) => { const v = new Validator(s, o); return { validate: (d) => v.validateJSON(JSON.stringify(d)), isValid: (d) => v.isValidJSON(JSON.stringify(d)) }; } },
  'plain errors': { fields: PLAIN, ref: { richErrors: false }, fills: true, build: (s, o) => { const v = new Validator(s, { ...o, richErrors: false, engine: 'interpreter' }); return { validate: (d) => v.validate(d), isValid: (d) => v.isValidObject(d) }; } },
  'module': { fields: MODULE, abort: true, ref: { useDefaults: false }, build: (s, o) => { const src = aot.toStandaloneModule(new Validator(s, o), { format: 'cjs', order: true, onWarning() {} }); return src ? loadCjs(src) : null; } },
  'module, one pass': { fields: MODULE, abort: true, ref: { useDefaults: false }, ordered: false, build: (s, o) => { const src = aot.toStandaloneModule(new Validator(s, o), { format: 'cjs', onePass: true, onWarning() {} }); return src ? loadCjs(src) : null; } },
  'module, pattern tables': { fields: MODULE, abort: true, ref: { useDefaults: false }, build: (s, o, name) => { const src = tabled(name, aot.toStandaloneModule(new Validator(s, o), { format: 'cjs', order: true, patternTables: 'always', onWarning() {} }), s); return src ? loadCjs(src) : null; } },
  // The engine inside a module, as every module had it before tables: still
  // what a refused pattern, a large page and patternTables: 'never' write.
  'module, pattern engine': { fields: MODULE, abort: true, ref: { useDefaults: false }, build: (s, o, name) => { const src = tabled(name, aot.toStandaloneModule(new Validator(s, o), { format: 'cjs', order: true, patternTables: 'never', onWarning() {} }), s); return src ? loadCjs(src) : null; } },
  'module, plain errors': { fields: PLAIN, ref: { richErrors: false }, fills: true, build: (s, o) => {
    // The module that stands for `new Validator(schema)`: it takes no options.
    if (o !== undefined || !build.compiledEligible(s)) return null;
    const src = build.compiledModuleFor(s, { format: 'cjs', plainErrors: true, order: true });
    if (!src) return null;
    const v = fromCompiledPlain(loadCjs(src), build.compiledSchemaFor(s), { richErrors: false });
    // A one-pass program that does not know every error site's place leaves
    // some lists as it found them (lib/compiled-plain.js): no order promised.
    const unordered = false;
    return { ordered: !unordered, validate: (d) => v.validate(d), isValid: (d) => v.isValidObject(d) };
  } },
  'compact module': { fields: MODULE, abort: true, ref: { useDefaults: false }, build: (s, o) => {
    const v = new Validator(s, o); const src = aot.toCompactModule(v, { format: 'cjs', errorRuntime: './ata-errors.cjs' });
    return src ? loadWithRuntime(src, 'ata-errors.cjs', errorRuntimeSource('cjs', ATA_VERSION, runtimeFeatures([stripAnnotationsKeepingDefaults(v._schemaObj)]), false)) : null;
  } },
  // The compact module `ata build` writes for a multi-schema directory: its
  // scanners and code-point count taken from the runtime beside it.
  'compact module, scanners from the runtime': { fields: MODULE, abort: true, ref: { useDefaults: false }, build: (s, o) => {
    // As `ata build` does it: the cut is made while the schema's own text is
    // still in the generators' alphabet (lib/schema-text.js), and the text is
    // finished after it.
    const v = new Validator(s, o); const raw = aot.toCompactModule(v, { format: 'cjs', errorRuntime: './ata-errors.cjs', _held: true });
    if (!raw) return null;
    const ss = require(path.join(ROOT, 'lib/shared-scanners')); const src = aot._finished(ss.takeFromRuntime(raw, 'cjs').src);
    return loadWithRuntime(src, 'ata-errors.cjs', errorRuntimeSource('cjs', ATA_VERSION, runtimeFeatures([stripAnnotationsKeepingDefaults(v._schemaObj)]), false, ss.usedBy(src)));
  } },
  'schema module': { fields: MODULE, abort: true, ref: { useDefaults: false }, build: (s, o) => {
    const v = new Validator(s, o); const src = aot.toSchemaModule(v, { format: 'cjs', runtime: './ata-errors.cjs' });
    return src ? loadWithRuntime(src, 'ata-errors.cjs', errorRuntimeSource('cjs', ATA_VERSION, runtimeFeatures([stripAnnotationsKeepingDefaults(v._schemaObj)]), true)) : null;
  } },
  'ir module': { fields: RICH, ref: { useDefaults: true }, fills: true, build: (s, o) => { try { return irModule(ir.specialize(s, { useDefaults: true, ...o, verdict: true })); } catch (e) { if (irRefused(e)) return null; throw e; } } },
  'ir module, plain errors': { fields: PLAIN, ref: { richErrors: false, useDefaults: true }, fills: true, build: (s, o) => { try { return irModule(ir.specialize(s, { useDefaults: true, ...o, verdict: true, richErrors: false })); } catch (e) { if (irRefused(e)) return null; throw e; } } },
  'ir module, pattern tables': { fields: PLAIN, ref: { richErrors: false, useDefaults: true }, fills: true, build: (s, o, name) => { try { return irModule(tabled(name, ir.specialize(s, { useDefaults: true, ...o, verdict: true, richErrors: false, patternTables: 'always' }), s)); } catch (e) { if (irRefused(e)) return null; throw e; } } },
  'ir module, pattern engine': { fields: PLAIN, ref: { richErrors: false, useDefaults: true }, fills: true, build: (s, o, name) => { try { return irModule(tabled(name, ir.specialize(s, { useDefaults: true, ...o, verdict: true, richErrors: false, patternTables: 'never' }), s)); } catch (e) { if (irRefused(e)) return null; throw e; } } },
  // The module a page's build writes (the plugin, `ata build`): no verdict
  // procedure, so isValid runs the error-gathering one with no list, and the
  // smaller format checks.
  'ir module, page build': { fields: PLAIN, ref: { richErrors: false, useDefaults: true }, fills: true, build: (s, o) => { try { return irModule(ir.specialize(s, { useDefaults: true, ...o, richErrors: false, smallFormats: true })); } catch (e) { if (irRefused(e)) return null; throw e; } } },
  // The same page build when the page calls one method (`only`): the verdict
  // procedure alone as isValid, and validate gathering its errors in one pass.
  'ir module, one export': { fields: PLAIN, ref: { richErrors: false, useDefaults: true }, fills: true, build: (s, o) => { try { const v = irModule(ir.specialize(s, { useDefaults: true, ...o, richErrors: false, smallFormats: true, only: 'isValid' })); const c = irModule(ir.specialize(s, { useDefaults: true, ...o, richErrors: false, smallFormats: true, only: 'validate' })); return { isValid: v.isValid, validate: c.validate }; } catch (e) { if (irRefused(e)) return null; throw e; } } },
  // `prefer: 'size'`, which `ata build --target browser` chooses from: its own
  // email expression, length bounds and ownership test.
  'ir module, one export, size': { fields: PLAIN, ref: { richErrors: false, useDefaults: true }, fills: true, build: (s, o) => { try { const v = irModule(ir.specialize(s, { useDefaults: true, ...o, richErrors: false, smallFormats: true, only: 'isValid', prefer: 'size' })); const c = irModule(ir.specialize(s, { useDefaults: true, ...o, richErrors: false, smallFormats: true, only: 'validate', prefer: 'size' })); return { isValid: v.isValid, validate: c.validate }; } catch (e) { if (irRefused(e)) return null; throw e; } } },
  'ir closures': { fields: RICH, ref: { useDefaults: true }, fills: true, build: (s, o) => { try { return ir.compileClosures(s, { useDefaults: true, ...o }); } catch (e) { if (irRefused(e)) return null; throw e; } } },
  'ir table': { fields: RICH, ref: { useDefaults: true }, fills: true, build: (s, o) => { const t = ir.tableModule(s, { useDefaults: true, ...o }); return t === null ? null : irData(t); } },
  'ir table, plain errors': { fields: PLAIN, ref: { richErrors: false, useDefaults: true }, fills: true, build: (s, o) => { const t = ir.tableModule(s, { useDefaults: true, ...o, richErrors: false }); return t === null ? null : irData(t); } },
  'ir plan as JSON': { fields: RICH, ref: { useDefaults: true }, fills: true, async: true, build: async (s, o) => { const p = ir.tablePlan(s, { useDefaults: true, ...o }); return p === null ? null : plans.fromPlan(JSON.parse(JSON.stringify(p))); } },
  'ir closure module': { fields: PLAIN, ref: { richErrors: false, useDefaults: true }, build: (s, o) => { const t = ir.closureModule(s, { useDefaults: true, ...o, richErrors: false }); return t === null ? null : irData(t); } },
  // The nodes form: the kernel with every check on, the kernel written for
  // the schema's checks alone (what a page's build writes), and without
  // default filling.
  'nodes': nodesPath(true, false),
  "nodes, kernel for the schema's checks": nodesPath(true, true),
  'nodes, no defaults': nodesPath(false, true),
  // The same nodes as one table, each written once (`table`), and their
  // property names as one list (`names`).
  'nodes, one table': nodesPath(true, true, true),
  // A closed object's verdict in one walk of its keys (`fast`).
  'nodes, fast': nodesPath(true, true, false, true),
  // The verdict alone (`only: 'isValid'`), on a kernel without errors.
  'nodes, verdict': nodesPath(true, true, false, false, true),
};

// Differences that are known and written down where they are made, by the
// kind of document. They are counted and shown apart, and do not fail the
// gate; removing an entry here is how one of them gets fixed. None now: an
// array with an own named key was one (generated code read it as an object).
const KNOWN = {};
const ORACLE = 'Validator, formats accepting';

// Schemas whose errors come in a different order from generated code than
// from the interpreted walk (same errors, same verdict). Open, not decided.
const KNOWN_ORDER = [
  // A $ref to an embedded resource that holds a $dynamicRef: the errors name
  // paths in two resources, and neither engine has a rank for them.
  'unevaluatedItems with $dynamicRef (2020-12)',
  // Its v1 twin, written with the bare anchor name v1 uses.
  'v1/unevaluatedItems.json: unevaluatedItems with $dynamicRef',
];

// `--assert-format-off`: every path is built with `assertFormat: false` and
// held to the Validator built the same way, and that Validator is held to one
// that does not go through the option at all: the default one, given a
// function that accepts for every format the schema names. The first has the
// formats taken out of the schema it reads; the second checks every format
// and hears yes. They must agree on every document: a format left asserted
// anywhere a reference can reach shows as a document the first rejects.
let OFF;
const FORMAT_NAMES = Object.keys(require(path.join(ROOT, 'lib/js-compiler'))._internal.FORMAT_CODEGEN);
function everyFormatAccepts(schema) {
  const formats = {};
  for (const n of FORMAT_NAMES) formats[n] = () => true;
  for (const m of (JSON.stringify(schema) || '').matchAll(/"format":"((?:[^"\\]|\\.)*)"/g)) { try { formats[JSON.parse('"' + m[1] + '"')] = () => true; } catch {} }
  return formats;
}

const clone = (d) => (d === undefined ? d : structuredClone(d));
// A number that is not finite is written as null and read back as null, the
// same text both ways: the replacer throws on it, so it counts as not JSON.
const finiteOnly = (k, v) => { if (typeof v === 'number' && !Number.isFinite(v)) throw new RangeError('not finite'); return v; };
const jsonable = (d) => { try { return JSON.stringify(d, finiteOnly) !== undefined && JSON.stringify(JSON.parse(JSON.stringify(d))) === JSON.stringify(d); } catch { return false; } };

// Documents no sample holds: arrays where objects are expected (defaults
// must stay off them), values JSON cannot hold, a name on the prototype.
function extraDocs(schema) {
  const out = [[[], 'empty array'], [[{}], 'array'], [[[1], { x: 1 }], 'array'], [{}, 'empty object'], [null, 'primitive'], [0, 'primitive'], ['x', 'primitive'], [true, 'primitive']];
  const ks = schema && typeof schema === 'object' && schema.properties && typeof schema.properties === 'object' ? Object.keys(schema.properties) : [];
  if (ks.length) {
    out.push([Object.create({ [ks[0]]: 1 }), 'inherited name'], [{ [ks[0]]: undefined }, 'undefined value'], [Object.defineProperty({}, ks[0], { value: [], enumerable: false }), 'hidden name'], [Object.assign([1], { [ks[0]]: {} }), 'array with a named key']);
  }
  // Numbers that are not finite, where a numeric keyword could meet them.
  // JSON.stringify has no spelling for
  // them, so the paths that answer JSON text leave these out.
  if (NUMERIC.test(JSON.stringify(schema) || '')) {
    for (const x of [-Infinity, Infinity, NaN]) {
      out.push([x, 'non-finite number'], [[x], 'non-finite number']);
      if (ks.length) out.push([{ [ks[0]]: x }, 'non-finite number']);
    }
  }
  return out;
}
const NUMERIC = /"(?:minimum|maximum|exclusiveMinimum|exclusiveMaximum|multipleOf)":/;

// The numeric keywords against numbers that are not finite, in every place a
// keyword can stand, with and without a type beside them: the family
// tests/test_non_finite_numbers.js holds to the rule, here held to the
// Validator on every path, errors included.
function nonFiniteFamily() {
  const out = [];
  const values = (k) => [-Infinity, Infinity, NaN, -0, Number.MAX_VALUE, Number.MIN_VALUE, k === 'multipleOf' ? 4 : 3, k === 'multipleOf' ? 3 : 2.5];
  const places = {
    root: [(l) => l, (v) => v], property: [(l) => ({ properties: { n: l } }), (v) => ({ n: v })], item: [(l) => ({ items: l }), (v) => [v]],
    allOf: [(l) => ({ allOf: [l, {}] }), (v) => v], anyOf: [(l) => ({ anyOf: [l, { type: 'string' }] }), (v) => v], oneOf: [(l) => ({ oneOf: [l, { type: 'string' }] }), (v) => v],
    if: [(l) => ({ if: l, else: false }), (v) => v], not: [(l) => ({ not: { not: l } }), (v) => v], ref: [(l) => ({ $defs: { x: l }, properties: { n: { $ref: '#/$defs/x' } } }), (v) => ({ n: v })],
    additionalProperties: [(l) => ({ additionalProperties: l }), (v) => ({ n: v })], patternProperties: [(l) => ({ patternProperties: { '^n': l } }), (v) => ({ n: v })],
    prefixItems: [(l) => ({ prefixItems: [l] }), (v) => [v]], contains: [(l) => ({ contains: l, minContains: 2 }), (v) => [v, 4]],
  };
  for (const k of ['minimum', 'exclusiveMinimum', 'maximum', 'exclusiveMaximum', 'multipleOf']) {
    for (const t of [undefined, 'number', 'integer']) {
      const leaf = t === undefined ? { [k]: k === 'multipleOf' ? 2 : 3 } : { type: t, [k]: k === 'multipleOf' ? 2 : 3 };
      for (const [pn, [s, d]] of Object.entries(places)) out.push([`non-finite numbers: ${k}${t ? ' with type ' + t : ''} ${pn}`, s(leaf), values(k).map(d)]);
    }
  }
  return out;
}

// `format: "url"`, which neither corpus checks: the official suite has no
// schema with it, so a path that does not know the name would accept every
// string here and read as no difference anywhere else. Each place a format
// sits, with strings the fast expressions take, ones only the platform's
// parser takes, and ones it refuses.
function urlFamily() {
  const V = ['https://www.example.com/images/248', 'http://localhost:3000/a?b#c', 'https://my-shop.example.com', 'https://api2.example.com/v1', 'HTTPS://EXAMPLE.COM/', 'https://münchen.de/ü', 'http://127.0.0.1:80', 'https://[::1]/', 'mailto:a@b.co', 'urn:isbn:0451450523', 'https://a.co/%zz', ' https://a.co ',
    '', 'not a url', 'www.example.com', '/a/b', '//a.co/b', 'https://', 'http://a b.co', 'http://a.co:99999/', 'http://1.2.3.999/', 'http://[::1', 'http://xn--a/', 'http:// a.co', 5, null, ['https://a.co']];
  const leaf = { type: 'string', format: 'url' };
  const out = [['url format: no type', { format: 'url' }, V], ['url format: root', leaf, V], ['url format: nullable', { type: ['string', 'null'], format: 'url' }, V], ['url format: with bounds', { ...leaf, minLength: 12, maxLength: 30 }, V], ['url format: with a pattern', { ...leaf, pattern: '^https:' }, V]];
  out.push(['url format: property', { type: 'object', properties: { u: leaf, w: { format: 'url' } }, required: ['u'], additionalProperties: false }, V.map((u) => ({ u })).concat(V.map((w) => ({ u: 'https://a.co', w })))]);
  out.push(['url format: item', { type: 'array', items: leaf }, V.map((u) => ['https://a.co', u])]);
  for (const k of ['anyOf', 'oneOf']) out.push([`url format: ${k}`, { [k]: [leaf, { type: 'null' }] }, V]);
  out.push(['url format: not', { not: leaf }, V], ['url format: if', { if: leaf, then: { maxLength: 20 }, else: { type: 'null' } }, V], ['url format: ref', { $defs: { u: leaf }, type: 'object', properties: { a: { $ref: '#/$defs/u' }, b: { $ref: '#/$defs/u' } } }, V.map((a) => ({ a, b: a }))]);
  out.push(['url format: propertyNames', { propertyNames: { format: 'url' } }, V.filter((u) => typeof u === 'string').map((u) => ({ [u]: 1 }))], ['url format: beside uri', { type: 'object', properties: { a: leaf, b: { type: 'string', format: 'uri' } } }, V.map((a) => ({ a, b: a }))]);
  return out;
}

// Runs every path on one schema. Returns nothing; counts in `stats` and
// pushes what differs to `report`.
// `every`: one schema in that many is checked (the unit suite's share of the run).
let EVERY = 1; let SEEN = 0;
async function check(label, schema, docs, stats, report, only) {
  if (EVERY > 1 && SEEN++ % EVERY !== 0) return;
  // Let the event loop run: a loaded error runtime warms itself up on a
  // timer, and timers that never fire hold every module the run loaded.
  await new Promise((r) => setImmediate(r));
  const refs = new Map();
  const refFor = (opts) => { const k = JSON.stringify(opts || {}); if (!refs.has(k)) { try { refs.set(k, new Validator(schema, OFF ? { ...OFF, ...opts } : opts)); } catch { refs.set(k, null); } } return refs.get(k); };
  if (refFor() === null) return;
  try { refFor().isValidObject(null); } catch { return; }
  stats.schemas++;
  const all = docs.map((d) => [d, 'sample']).concat(extraDocs(schema));
  if (OFF && (!only || only.has(ORACLE))) {
    const st = stats.paths[ORACLE] || (stats.paths[ORACLE] = { taken: 0, declined: 0, docs: 0, diffs: 0, threw: 0, abort: 0, flipped: 0 });
    let oracle = null; let asserting = null;
    try { oracle = new Validator(schema, { formats: everyFormatAccepts(schema) }); oracle.isValidObject(null); asserting = new Validator(schema, {}); } catch { oracle = null; }
    if (oracle === null) st.declined++;
    else {
      st.taken++;
      for (const [d, tag] of all) {
        let want; let got; let was;
        try { want = oracle.validate(clone(d)).valid; was = asserting.validate(clone(d)).valid; } catch { continue; }
        st.docs++;
        try { got = refFor().validate(clone(d)).valid; } catch (e) { st.threw++; st.diffs++; continue; }
        // A document only a format refused: accepted now, and counted.
        if (!was && got) st.flipped++;
        if (got !== want) { st.diffs++; const k = `${ORACLE} | verdict | ${tag}`; stats.kinds[k] = (stats.kinds[k] || 0) + 1; if (!stats.first[k]) stats.first[k] = `${label} | assertFormat: false ${got}, every format accepting ${want} | ${show(d)}`; }
      }
    }
  }
  for (const [name, P] of Object.entries(PATHS)) {
    if (only && !only.has(name)) continue;
    const st = stats.paths[name] || (stats.paths[name] = { taken: 0, declined: 0, docs: 0, diffs: 0, threw: 0, abort: 0 });
    let p;
    // A 2.0 path refuses, when it builds, a schema with a reference that
    // resolves to nothing where failing it could accept (lib/engine-small.js
    // inverted()): declined, and listed, never a difference.
    try { p = P.async ? await P.build(schema, OFF, name) : P.build(schema, OFF, name); } catch (e) {
      const m = String(e && e.message);
      if (/^ata2: cannot resolve /.test(m)) { st.declined++; (stats.refused || (stats.refused = new Map())).set(label, m); continue; }
      st.threw++; if (report.length < 40) report.push(`${name} | ${label} | building threw: ${m.slice(0, 160)}`); continue;
    }
    if (p === null) { st.declined++; continue; }
    const ref = P.refMake ? P.refMake(schema) : refFor(P.ref);
    if (ref === null) { st.declined++; continue; }
    st.taken++;
    const shape = P.branches === false ? (e) => P.fields.map((k) => e[k]) : pick(P.fields);
    for (const [d, tag] of all) {
      // JSON text carries what JSON can: not undefined, a hidden or inherited name, or an array's named key.
      if (P.json && (tag !== 'sample' && tag !== 'array' && tag !== 'empty array' && tag !== 'empty object' && tag !== 'primitive' || !jsonable(d))) continue;
      st.docs++;
      const a = clone(d); const b = clone(d);
      let want; let got; let ok;
      try { want = ref.validate(a); } catch { continue; }
      try { got = p.validate(b); ok = p.isValid(clone(d)); } catch (e) { st.threw++; st.diffs++; if (report.length < 40) report.push(`${name} | ${label} | threw on ${show(d)}: ${String(e && e.message).slice(0, 160)}`); continue; }
      const fail = (what) => { if (KNOWN[tag] !== undefined || (what.startsWith('errors') && KNOWN_ORDER.some((x) => label.endsWith(x)))) { st.known = (st.known || 0) + 1; stats.knownSeen.push({ path: name, label, tag, what: what.split(/[:\n]/)[0] }); return; } st.diffs++; const k = `${name} | ${what.split(/[:\n]/)[0]} | ${tag}`; stats.kinds[k] = (stats.kinds[k] || 0) + 1; if (!stats.first[k]) stats.first[k] = `${label} | ${what} | ${show(d)}`; };
      if (got.valid !== want.valid || ok !== want.valid) { fail(`verdict: Validator ${want.valid}, validate ${got.valid}, isValid ${ok}`); continue; }
      if (!want.valid) {
        if (P.abort && got.errors.length === 1 && got.errors[0].code === 'ATA9000') st.abort++;
        else {
          // A plain error has the plain fields and no others: its keys are compared too.
          const keysOf = (e) => (P.fields === PLAIN || P.keys ? ' keys ' + Object.keys(e).filter((k) => e[k] !== undefined).sort().join(',') + (Array.isArray(e.branchErrors) ? ' [' + e.branchErrors.map(keysOf).join(';') + ']' : '') : '');
          let x = want.errors.map((e) => JSON.stringify(shape(e)) + keysOf(e)); let y = got.errors.map((e) => JSON.stringify(shape(e)) + keysOf(e));
          if (P.ordered === false || p.ordered === false) {
            if (x.join('\n') !== y.join('\n')) st.unordered = (st.unordered || 0) + 1;
            // Without order, at every depth: a collapsed error's branch list is sorted too.
            const canon = (e) => { const r = shape(e); const b = r[r.length - 1]; if (Array.isArray(e.branchErrors)) r[r.length - 1] = e.branchErrors.map(canon).sort(); return JSON.stringify(r) + keysOf(e).replace(/ \[.*$/, ''); };
            x = want.errors.map(canon).sort(); y = got.errors.map(canon).sort();
          }
          if (x.join('\n') !== y.join('\n')) { fail(`errors\n      Validator ${x.join(' ').slice(0, 300)}\n      path      ${y.join(' ').slice(0, 300)}`); continue; }
        }
      }
      if (P.fills && JSON.stringify(a) !== JSON.stringify(b)) fail(`the document afterwards: Validator ${show(a)}, path ${show(b)}`);
    }
  }
}
const show = (d) => { let t; try { t = JSON.stringify(d); } catch { t = undefined; } return (t === undefined ? String(d) : t).slice(0, 100) + (d && typeof d === 'object' ? ' keys ' + JSON.stringify(Object.keys(d)).slice(0, 40) : ''); };

// The official suite through tests/suite-loader.js, the one file that knows
// its layout. The loader gives each schema its dialect's $schema, as
// tests/run_suite.js does: a case's schema rarely declares its own.
const SUITE = require(path.join(ROOT, 'tests/suite-loader'));
async function suite(stats, report, only) {
  if (!SUITE.HAVE_SUITE) return;
  // The dialects this package reads (draft3 is in the suite and is not among them).
  for (const dialect of ['draft2020-12', 'draft2019-09', 'draft7', 'draft6', 'draft4', 'v1']) {
    // Every case at the top level, format assertion cases included; the format
    // assertion cases of optional/; and optional/non-bmp-regex.json, patterns
    // read in unicode mode (issue #94).
    for (const sel of [{ which: 'all' }, { dir: 'optional', which: 'assertion' }, { dir: 'optional', only: (f) => f === 'non-bmp-regex.json' }]) {
      for (const g of SUITE.cases(dialect, sel)) {
        // No registry goes in: a case that needs an external document is left out.
        if (g.externalSchemas || JSON.stringify(g.schema).includes('localhost:1234')) continue;
        await check(`${dialect}/${g.file}: ${g.description}`, g.schema, g.tests.map((t) => t.data), stats, report, only);
      }
    }
  }
}

// SchemaStore: each schema's sample documents and copies of them changed in
// one place, from a generator read at its high bits (its low bits repeat).
async function schemastore(root, stats, report, only) {
  let seed = 11;
  const rnd = (n) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return (seed >>> 12) % n; };
  const BAD = ['', ' ', 'not a uri', 'x y', '2026-13-45', '::::', 'a..b', '-x-', '9'.repeat(40)];
  const mutate = (doc) => {
    const c = structuredClone(doc); const slots = [];
    const walk = (n, depth) => { if (depth > 7 || n === null || typeof n !== 'object') return; for (const k of Object.keys(n)) { slots.push([n, k]); walk(n[k], depth + 1); } };
    walk(c, 0);
    if (slots.length === 0) return 12345;
    const [o, k] = slots[rnd(slots.length)]; const r = rnd(9);
    if (r === 0) o[k] = 12345; else if (r === 1) o[k] = 'zz'; else if (r === 2) o[k] = null; else if (r === 3) o[k] = [1, 'a']; else if (r === 4) o[k] = { bogus: 1 };
    else if (r === 5) { if (Array.isArray(o)) o.splice(+k, 1); else delete o[k]; } else if (r === 6) { if (!Array.isArray(o)) o['zzUnknown' + rnd(9)] = true; } else if (r === 7 && typeof o[k] === 'string') o[k] = BAD[rnd(BAD.length)]; else o[k] = o[k] === true ? false : true;
    return c;
  };
  const dir = path.join(root, 'src/schemas/json');
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.json')).sort()) {
    const name = f.slice(0, -5);
    let schema; try { schema = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')); } catch { continue; }
    const docs = [];
    for (const t of ['src/test', 'src/negative_test']) {
      const td = path.join(root, t, name);
      if (!fs.existsSync(td)) continue;
      for (const x of fs.readdirSync(td).filter((x) => x.endsWith('.json'))) { try { docs.push(JSON.parse(fs.readFileSync(path.join(td, x), 'utf8'))); } catch {} }
    }
    if (docs.length === 0) continue;
    const muts = []; for (const d of docs) for (let i = 0; i < 3; i++) muts.push(mutate(d));
    await check('schemastore/' + name, schema, docs.concat(muts), stats, report, only);
  }
}

async function run(opts) {
  await loadIr();
  const stats = { schemas: 0, paths: {}, kinds: {}, first: {}, knownSeen: [] }; const report = [];
  const only = opts.paths ? new Set(opts.paths) : null;
  EVERY = opts.every > 1 ? opts.every : 1; SEEN = 0;
  OFF = opts.assertFormat === false ? { assertFormat: false } : undefined;
  if (opts.suite !== false) await suite(stats, report, only);
  if (opts.suite !== false) for (const [label, schema, docs] of nonFiniteFamily().concat(urlFamily())) await check(label, schema, docs, stats, report, only);
  if (opts.schemastore) await schemastore(opts.schemastore, stats, report, only);
  fs.rmSync(tmp, { recursive: true, force: true });
  return { stats, report };
}

function summary({ stats, report }) {
  const lines = [`${stats.schemas} schemas, ${Object.keys(stats.paths).length} paths against the Validator`];
  if (globalThis.__ata2) lines.push('  left out: ' + JSON.stringify(globalThis.__ata2));
  if (stats.refused) for (const [label, m] of stats.refused) lines.push(`  refused at build: ${label}: ${m}`);
  for (const [name, s] of Object.entries(stats.paths)) lines.push(`  ${name.padEnd(26)} ${String(s.taken).padStart(5)} schemas (${s.declined} declined) ${String(s.docs).padStart(7)} documents  ${s.diffs} differ${s.threw ? `, ${s.threw} threw` : ''}${s.abort ? `, ${s.abort} as ATA9000` : ''}${s.flipped ? `, ${s.flipped} refused by a format alone and accepted now` : ''}${s.known ? `, ${s.known} known` : ''}${s.unordered ? `, ${s.unordered} in another order where none is promised` : ''}`);
  for (const [name, n] of Object.entries(patternLinear)) lines.push(`  ${name}: ${n} modules for a schema with a linear-engine pattern, ${patternTabled[name] || 0} carried a pattern table, ${patternEngine[name] || 0} the engine${patternMixed[name] ? `, ${patternMixed[name]} a table and the engine together` : ''}`);
  for (const [name, m] of Object.entries(nodesRefused)) { lines.push(`  ${name} declined:`); for (const [why, n] of Object.entries(m).sort((a, b) => b[1] - a[1])) lines.push(`    ${String(n).padStart(5)}  ${why}`); }
  for (const r of report) lines.push('  ' + r);
  // What differs, by path, kind and the kind of document, with the first of each.
  for (const [k, n] of Object.entries(stats.kinds).sort((a, b) => b[1] - a[1])) lines.push(`  ${String(n).padStart(5)}  ${k}\n         ${stats.first[k].slice(0, 700)}`);
  return lines.join('\n');
}

// Which native engine this process can load, and what it found and refused.
// The gate has no path of its own for the buffer APIs; with an engine loaded,
// the JSON text path hands long text to it.
function nativeState() {
  const { env } = require(path.join(ROOT, 'lib/env'));
  if (env('ATA_NO_NATIVE')) return { loaded: false, noNative: true, found: [] };
  const loadNative = require(path.join(ROOT, 'lib/native-load'));
  const names = [...new Set([false, true].map((musl) => loadNative.nativePackageName(process.platform, process.arch, musl)).filter(Boolean))];
  const found = [];
  const probe = (source, load) => { try { const b = load(); found.push({ source, version: typeof b.version === 'function' ? b.version() : null }); } catch {} };
  probe(loadNative.META_PACKAGE, () => { const r = require(loadNative.META_PACKAGE).load(); if (!r.binding) throw new Error(r.reason); return r.binding; });
  for (const n of names) probe(n, () => require(n));
  probe('local build', () => require(path.join(ROOT, 'build', 'Release', 'ata.node')));
  const loaded = loadNative() !== null;
  const used = loaded ? found.find((f) => f.version === ATA_VERSION) : undefined;
  return { loaded, noNative: false, source: used ? used.source : null, found };
}

// What `--json <file>` writes: every count the summary prints, by path, and
// what the run was given, for scripts/gate-report.js.
function record({ stats, report }, opts) {
  const fieldsName = (f) => (f === RICH ? 'rich' : f === MODULE ? 'module' : f === NODES ? 'nodes' : 'plain');
  return {
    format: 'ata-gate/1',
    ata: ATA_VERSION,
    node: process.version,
    platform: process.platform,
    arch: process.arch,
    native: nativeState(),
    given: { suite: opts.suite !== false, schemastore: opts.schemastore || null, paths: opts.paths || null, every: opts.every > 1 ? opts.every : 1, ...(opts.assertFormat === false ? { assertFormat: false } : {}) },
    schemas: stats.schemas,
    paths: Object.entries(stats.paths).map(([name, s]) => {
      // The oracle of `--assert-format-off` is not one of PATHS.
      const P = PATHS[name] || {};
      return { name, fields: fieldsName(P.fields), ordered: P.ordered !== false, abortAllowed: !!P.abort, json: !!P.json, fills: !!P.fills, taken: s.taken, declined: s.declined, docs: s.docs, diffs: s.diffs, threw: s.threw, abort: s.abort, known: s.known || 0, unordered: s.unordered || 0, ...(s.flipped !== undefined ? { flipped: s.flipped } : {}) };
    }),
    kinds: Object.entries(stats.kinds).sort((a, b) => b[1] - a[1]).map(([kind, n]) => ({ kind, n, first: stats.first[kind] })),
    report,
    known: Object.keys(KNOWN),
    knownOrder: KNOWN_ORDER.slice(),
    knownSeen: stats.knownSeen,
  };
}

// `loadIr` and `cleanup` are for a test that builds PATHS on schemas of its
// own: the first loads what the ir paths need, the second removes the
// temporary directory the module paths write to, as run() does.
module.exports = { run, summary, PATHS, patternTabled, patternMixed, patternLinear, patternEngine, nodesRefused, loadIr, cleanup: () => fs.rmSync(tmp, { recursive: true, force: true }) };

if (require.main === module) {
  const argv = process.argv.slice(2);
  const arg = (n) => { const i = argv.indexOf(n); return i === -1 ? undefined : argv[i + 1]; };
  const opts = { schemastore: arg('--schemastore'), paths: arg('--paths') ? arg('--paths').split(';') : undefined, suite: !argv.includes('--no-suite'), assertFormat: argv.includes('--assert-format-off') ? false : undefined, every: Number(arg('--every')) || 1 };
  run(opts).then((r) => {
    console.log(summary(r));
    if (arg('--json')) fs.writeFileSync(arg('--json'), JSON.stringify(record(r, opts), null, 2) + '\n');
    const bad = Object.values(r.stats.paths).reduce((n, s) => n + s.diffs + s.threw, 0);
    process.exit(bad === 0 ? 0 : 1);
  }, (e) => { console.error(e); process.exit(2); });
}
