'use strict';
// The format scanners a compiled module declares at its top level, which a
// compact module (one that imports its errors from the shared runtime of a
// multi-schema build) takes from that runtime instead of carrying its own
// copy: each is written once per output directory, so it is compiled and
// warmed once however many modules use it. A module written for one schema
// alone (no runtime) keeps them inline and imports nothing. The code-point
// count stays in each module: a rejected document read 3.9 percent slower on
// Node 24 with it imported (S258, calls 30,000 to 40,000) and level without.
//
// Each entry is the exact text the code generator hoists, so a module whose
// text holds it word for word can drop it and import the names it declares;
// the runtime declares them from the same text (errorRuntimeSource), so both
// sides run one program. Lazy: the texts are built on first use.
let _list = null;
function sharedScanners () {
  if (_list !== null) return _list;
  const { emailHelper, getFormats } = require('./js-compiler')._internal;
  const f = getFormats();
  _list = [
    { names: ['_em'], text: emailHelper() },
    { names: ['_uu'], text: f.uuidHelperSource('_uu') },
    { names: ['_urlp', '_url'], text: f.urlHelperSource('_url') },
    { names: ['_ip4'], text: 'const _ip4=/' + f.IPV4.source + '/' },
    { names: ['_ip6f'], text: 'const _ip6f=/' + f.IPV6_FULL.source + '/' },
    { names: ['_idna'], text: f.idnaHelperSource('_idna') },
    // The uri helper of a compact module, its walk already the runtime's.
    { names: ['_ufa', '_uriw', '_uri', '_urif'], text: f.uriHelperCompactSource('_uri'), needs: '_ataUriWalk' },
  ];
  return _list;
}

// lib/js-compiler.js _cpLen, as a standalone module embeds it: code points, a
// lone surrogate counting as one.
const CP_LEN_SOURCE = `function _cpLen(s, e = s.length) {
  for (let i = 0; i < e; i++) {
    if (((s.charCodeAt(i) - 0xD800) >>> 0) < 0x400) {
      let n = 0; for (const _ of s) n++; return n;
    }
  }
  return s.length;
}`;

// A compact module's text with each shared text it holds taken out, and the
// names that text declares added to its import of the runtime. Returns
// { src, used } with `used` the indexes of the entries it now imports.
function takeFromRuntime (src, format) {
  const used = [];
  let out = src;
  const list = sharedScanners();
  for (let i = 0; i < list.length; i++) {
    const e = list[i];
    if (!out.includes(e.text)) continue;
    // The module's text comes here as it was put together (lib/aot-impl.js,
    // `_held`): the same text as a value of the schema is not in it.
    const rest = out.split(e.text).join('');
    if (e.names.some((n) => new RegExp(`(^|[^\\w$.])${n.replace(/\$/g, '\\$')}\\b`).test(rest))) { out = rest; used.push(i); } else out = rest;
  }
  if (used.length === 0) return { src: out, used };
  const names = used.flatMap((i) => list[i].names);
  // The walk the uri helper read is now the runtime's own business.
  if (used.some((i) => list[i].needs === '_ataUriWalk') && !/\b_ataUriWalk\b/.test(out.replace(/, uriWalk as _ataUriWalk|, uriWalk: _ataUriWalk/, ''))) out = out.replace(/, uriWalk as _ataUriWalk|, uriWalk: _ataUriWalk/, '');
  if (format === 'cjs') {
    const m = /(?<![^\n])const \{ createErrors: _ataCreateErrors([^}]*)\} = require\(/.exec(out);
    if (m === null) return { src, used: [] };
    out = out.slice(0, m.index) + `const { createErrors: _ataCreateErrors${m[1].replace(/\s+$/, '')}, ${names.join(', ')} } = require(` + out.slice(m.index + m[0].length);
  } else {
    const m = /(?<![^\n])import \{ createErrors as _ataCreateErrors([^}]*)\} from /.exec(out);
    if (m === null) return { src, used: [] };
    out = out.slice(0, m.index) + `import { createErrors as _ataCreateErrors${m[1].replace(/\s+$/, '')}, ${names.join(', ')} } from ` + out.slice(m.index + m[0].length);
  }
  return { src: out, used };
}

// The runtime's side: the texts of the entries at `used` (indexes into the
// list), each once, and the names they declare, for its export list.
function runtimePart (used) {
  const list = sharedScanners();
  const idx = [...new Set(used)].sort((a, b) => a - b).filter((i) => list[i] !== undefined);
  const decl = idx.map((i) => list[i]).map((e) => (e.needs === '_ataUriWalk' ? 'const _ataUriWalk = uriWalk;\n' : '') + e.text + '\n').join('');
  return { decl, names: idx.flatMap((i) => list[i].names) };
}

// The entries a compact module's text imports from the runtime, read off its
// import line.
function usedBy (src) {
  const m = /(?<![^\n])(?:import \{ createErrors as _ataCreateErrors|const \{ createErrors: _ataCreateErrors)([^}]*)\}/.exec(src);
  if (m === null) return [];
  const have = new Set(m[1].split(',').map((x) => x.trim()));
  const list = sharedScanners(); const out = [];
  for (let i = 0; i < list.length; i++) if (list[i].names.every((n) => have.has(n))) out.push(i);
  return out;
}

module.exports = { sharedScanners, takeFromRuntime, runtimePart, usedBy, CP_LEN_SOURCE };
