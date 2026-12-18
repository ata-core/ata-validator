'use strict';

// Every code file in the tarball is reached from what the package names, and
// every file a reached file names is in the tarball. The walk starts at each
// target of the export map (under every condition, wildcards expanded), the
// bin and main fields, follows the package's `browser` field, and reads each
// file's static and dynamic import specifiers, its require() calls and its
// path.join(__dirname, ...) reads. A file packed and reached by none of them
// is bytes nobody can load; a file named and not packed breaks an install.
//
//   node tests/test_pack_reach.js [tarball]
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { packRelease, unpack } = require('../scripts/pack-release');

// Read by name rather than by a specifier: lib/error-runtime.js writes
// `_ataRequire('schema-runtime-entry')` into the modules it generates and
// reads the file's text to put beside it.
const BY_NAME = new Set(['lib/schema-runtime-entry.js']);
// lib/core/table/index.mjs is the table core's index for the repository's
// tests; npm packs it whatever `files` says.
const KEPT = new Set(['lib/core/table/index.mjs']);

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ata-pack-reach-'));
try {
  const tarball = process.argv[2] || packRelease(tmp).file;
  const root = unpack(tarball, path.join(tmp, 'unpacked'));
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  const browser = pkg.browser && typeof pkg.browser === 'object' ? pkg.browser : {};
  const starts = new Set();
  const missing = [];
  const target = (x) => {
    if (typeof x === 'string') {
      if (!x.includes('*')) return void starts.add(path.join(root, x));
      const [a, b] = x.split('*');
      const pre = path.join(root, a);
      const dir = pre.endsWith(path.sep) ? pre : path.dirname(pre);
      let n = 0;
      for (const f of fs.existsSync(dir) ? fs.readdirSync(dir) : []) { const full = path.join(dir, f); if (full.startsWith(pre) && full.endsWith(b)) { starts.add(full); n++; } }
      if (n === 0) missing.push('the export pattern ' + x + ' matches no file');
    } else if (x && typeof x === 'object') for (const v of Object.values(x)) target(v);
  };
  target(pkg.exports);
  if (pkg.main) starts.add(path.join(root, pkg.main));
  for (const b of Object.values(typeof pkg.bin === 'string' ? { b: pkg.bin } : pkg.bin || {})) starts.add(path.join(root, b));

  const SPEC = [
    /require\(\s*['"](\.{1,2}\/[^'"]+)['"]\s*\)/g,
    /(?:import|export)\s*(?:[\w*{}\s,$]*from\s*)?['"](\.{1,2}\/[^'"]+)['"]/g,
    /import\(\s*['"](\.{1,2}\/[^'"]+)['"]\s*\)/g,
  ];
  const JOIN = /path\.join\(__dirname,\s*['"]([^'"]+)['"]\)/g;
  const seen = new Set();
  const rel = (f) => path.relative(root, f).split(path.sep).join('/');
  const resolve = (from, s) => {
    const b = path.resolve(path.dirname(from), s);
    for (const c of [b, b + '.js', b + '.mjs', b + '.cjs', b + '.json', path.join(b, 'index.js')]) {
      if (fs.existsSync(c) && fs.statSync(c).isFile()) {
        const alt = browser['./' + path.relative(root, c).split(path.sep).join('/')];
        if (typeof alt === 'string') walk(path.join(root, alt));
        return c;
      }
    }
    return null;
  };
  const walk = (f) => {
    if (seen.has(f)) return;
    seen.add(f);
    if (!/\.(c|m)?js$/.test(f)) return;
    const text = fs.readFileSync(f, 'utf8');
    for (const re of SPEC) for (const m of text.matchAll(re)) { const r = resolve(f, m[1]); if (r === null) missing.push(rel(f) + ' names ' + m[1]); else walk(r); }
    for (const m of text.matchAll(JOIN)) { const r = resolve(f, './' + m[1]); if (r !== null) walk(r); }
  };
  for (const s of starts) {
    if (fs.existsSync(s)) walk(s);
    else missing.push('the export target ' + path.relative(root, s) + ' is not packed');
  }
  const code = [];
  const list = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) list(p); else if (/\.(c|m)?js$/.test(e.name)) code.push(p); } };
  list(root);
  const unreached = code.filter((f) => !seen.has(f) && !BY_NAME.has(rel(f)) && !KEPT.has(rel(f))).map(rel);
  assert.deepStrictEqual(missing, [], 'named and not packed');
  assert.deepStrictEqual(unreached, [], 'packed and reached from nothing the package names');
  console.log(`ok: ${code.length} code files packed, each reached from the export map, bin or main, and each file they name packed`);
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
