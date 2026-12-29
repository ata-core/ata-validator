'use strict';

// Every file an export of the package names, and every file those reach
// through a relative import or require, is in the tarball. `exports` and
// `files` are two lists in package.json that nothing else holds together:
// before 2.0.0 `exports` named ./features and ./v2/plugin-core while `files`
// left their targets out, so an installed copy could not load them.
//
// The file list is what `npm pack --dry-run --json` prints. Each target is
// bundled by esbuild from this tree, once for Node and once for a browser
// (which applies the package's `browser` map), and every input it reads must
// be in the list. A target that is a pattern (./features/*) is checked for
// each file it matches in the list.

const assert = require('node:assert');
const { execSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

let esbuild;
try { esbuild = require('esbuild'); } catch { console.log('skip: esbuild is not installed'); process.exit(0); }

const root = path.join(__dirname, '..');
const out = execSync('npm pack --dry-run --json', { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
const parsed = JSON.parse(out);
const manifest = Array.isArray(parsed) ? parsed[0] : parsed[Object.keys(parsed)[0]];
const packed = new Set(manifest.files.map((f) => f.path.split(path.sep).join('/')));
const pkg = require(path.join(root, 'package.json'));

// target file -> the exports that name it
const targets = new Map();
(function walk(node, name) {
  if (typeof node === 'string') { if (!targets.has(node)) targets.set(node, new Set()); targets.get(node).add(name); return; }
  if (node && typeof node === 'object') for (const [k, v] of Object.entries(node)) walk(v, k.startsWith('.') ? k : name);
})(pkg.exports, '.');
for (const t of [pkg.main, pkg.module, pkg.types]) if (t) { const k = './' + t.replace(/^\.\//, ''); if (!targets.has(k)) targets.set(k, new Set(['main'])); }
for (const b of Object.values(pkg.bin || {})) { const k = './' + b.replace(/^\.\//, ''); if (!targets.has(k)) targets.set(k, new Set(['bin'])); }

const files = [];
for (const [t, names] of targets) {
  const rel = t.replace(/^\.\//, '');
  if (!rel.includes('*')) { files.push([rel, names]); continue; }
  const [pre, post] = rel.split('*');
  const matched = [...packed].filter((f) => f.startsWith(pre) && f.endsWith(post) && !f.slice(pre.length, f.length - post.length).includes('/'));
  assert.ok(matched.length > 0, `${[...names].join(', ')}: the pattern ${t} matches no file in the tarball`);
  for (const f of matched) files.push([f, names]);
}

// The 2.0 entries are what the browser and worker conditions name.
const dot = pkg.exports['.'];
assert.strictEqual(dot.browser.import, './index.v2.browser.mjs');
// require(): a bundler sets `module` and gets the 2.0 entry. A loader that does
// not, Jest for one, cannot require the ES module that entry is, and gets the
// CommonJS file 1.x named (tests/test_require_web_conditions.js).
assert.deepStrictEqual([dot.browser.module, dot.browser.require], ['./index.v2.browser.js', './index.js']);
assert.deepStrictEqual([dot['edge-light'].module, dot['edge-light'].require], ['./index.v2.browser.js', './index.edge.js']);
assert.strictEqual(dot.workerd.require, './index.v2.browser.js');
// One engine: the worker conditions name the browser entry's files. The
// Validator with the verdict core as a second engine is an export of its
// own, ata-validator/v2/verdict-core, under every condition.
for (const c of ['workerd', 'edge-light']) {
  assert.strictEqual(dot[c].import, './index.v2.browser.mjs');
}
// ata-validator/v2/verdict-core and ata-validator/v2/plugin-core: the same
// files as before under the browser and worker conditions, and elsewhere
// (Node, a server bundle) an entry that registers IDNA2008 first
// (index.v2.node.js, index.v2.core.node.js), so the 2.0 Validator checks
// idn-hostname and idn-email in Node with no import, as it did.
{
  // Typed by index.v2.edge.d.ts, which declares Validator alone: these files
  // do not export defineSchema, which index.v2.d.ts declares.
  const web = { types: './index.v2.edge.d.ts', import: './index.v2.edge.mjs', require: './index.v2.edge.js' };
  assert.deepStrictEqual(pkg.exports['./v2/verdict-core'], { workerd: web, 'edge-light': web, browser: web, types: './index.v2.edge.d.ts', default: './index.v2.node.js' });
  // A plain file under the web conditions: with `import` alone there, a
  // require fell through to the Node file, which carries IDNA2008.
  const core = './index.v2.core.mjs';
  assert.deepStrictEqual(pkg.exports['./v2/plugin-core'], { types: './index.v2.d.ts', workerd: core, 'edge-light': core, browser: core, default: './index.v2.core.node.js' });
}
// What a platform file is reached by. Not the `imports` field of
// package.json, which 2.0.0-rc.0 used: a resolver that does not read it
// could not load the package at all, since files the Node entry reaches held
// the specifiers. No shipped file holds a `#` specifier and the field is
// gone. The 1.x files name a file the `browser` field maps (lib/idna.js) or
// take it from the entry (core._internals.host, lib/native-slot.js); the 2.0
// files name the stand-in exactly (lib/idna.browser.js).
assert.strictEqual(pkg.imports, undefined, 'package.json has no imports field');
{
  const held = [];
  for (const f of packed) {
    if (!/\.(m?js|cjs)$/.test(f)) continue;
    if (/(?:\brequire\(|\bfrom |\bimport\(|\bimport )\s*['"]#/.test(fs.readFileSync(path.join(root, f), 'utf8'))) held.push(f);
  }
  assert.deepStrictEqual(held, [], 'no shipped file imports a # specifier');
}
assert.strictEqual(pkg.browser['./lib/idna.js'], './lib/idna.browser.js');
assert.strictEqual(pkg.browser['./lib/host.js'], './lib/host.browser.js');
for (const f of ['lib/idna.js', 'lib/idna.browser.js', 'lib/idna-impl.js', 'lib/formats-full.js', 'lib/host.js', 'lib/host.browser.js', 'lib/host.edge.js', 'lib/native-slot.js', 'lib/buffer-slow.js', 'index.v2.node.js', 'index.v2.core.node.js']) assert.ok(packed.has(f), f + ' is in the tarball');
// The 2.0 files do not name lib/formats.js or lib/idna.js, which reach
// IDNA2008 in a build that does not read the `browser` field.
for (const f of ['lib/engine-full.js', 'lib/validator-full.js', 'lib/need-idna.js', 'lib/core/verdict.js', 'lib/core/verdict-more.js', 'lib/core/feature.js', 'lib/formats-full.js', 'lib/fmt/idna.js', 'lib/features/formats.js']) {
  assert.ok(!/require\('(?:\.\.?\/)+(?:formats|idna)(?:\.js)?'\)/.test(fs.readFileSync(path.join(root, f), 'utf8')), f + ' names neither lib/formats.js nor lib/idna.js');
}
for (const c of ['browser', 'workerd', 'edge-light']) assert.strictEqual(dot[c].types, './index.v2.d.ts');
assert.ok(packed.has('index.v2.d.ts'));
// ata-validator/v1: the 1.x entries under every condition, for code that
// needs what the 2.0 entries do not carry.
const v1 = pkg.exports['./v1'];
assert.deepStrictEqual([v1.browser.import, v1.browser.require], ['./index.browser.mjs', './index.js']);
for (const c of ['workerd', 'edge-light']) assert.deepStrictEqual([v1[c].import, v1[c].require], ['./index.edge.mjs', './index.edge.js']);
assert.deepStrictEqual(v1.import, dot.import);
assert.strictEqual(v1.require, dot.require);
{
  const entryOf = (spec, opts) => {
    const r = esbuild.buildSync({ stdin: { contents: `import { Validator } from ${JSON.stringify(spec)}\nglobalThis.V = Validator\n`, resolveDir: root, sourcefile: 'in.mjs' }, bundle: true, write: false, metafile: true, format: 'esm', logLevel: 'silent', ...opts });
    return Object.keys(r.metafile.inputs).filter((k) => /^index\.[\w.]+$/.test(k));
  };
  const WORKER = { platform: 'neutral', conditions: ['workerd', 'worker', 'browser'], mainFields: ['browser', 'module', 'main'] };
  assert.deepStrictEqual(entryOf('ata-validator/v1', { platform: 'browser' }), ['index.browser.mjs']);
  assert.deepStrictEqual(entryOf('ata-validator/v1', WORKER), ['index.edge.mjs']);
  assert.deepStrictEqual(entryOf('ata-validator', { platform: 'browser' }), ['index.v2.browser.mjs']);
  assert.deepStrictEqual(entryOf('ata-validator', WORKER), ['index.v2.browser.mjs']);
  assert.deepStrictEqual(entryOf('ata-validator', { conditions: ['workerd', 'worker', 'browser'] }), ['index.v2.browser.mjs']);
  assert.deepStrictEqual(entryOf('ata-validator', { platform: 'neutral', conditions: ['edge-light'], mainFields: ['module', 'main'] }), ['index.v2.browser.mjs']);
  assert.deepStrictEqual(entryOf('ata-validator/v2/verdict-core', { platform: 'browser' }), ['index.v2.edge.mjs']);
  assert.deepStrictEqual(entryOf('ata-validator/v2/verdict-core', WORKER), ['index.v2.edge.mjs']);
  assert.deepStrictEqual(entryOf('ata-validator/v2/verdict-core', { platform: 'neutral', conditions: ['workerd', 'worker'], mainFields: ['module', 'main'] }), ['index.v2.edge.mjs']);
  assert.deepStrictEqual(entryOf('ata-validator/v2/verdict-core', { platform: 'node' }), ['index.v2.node.js']);
  assert.deepStrictEqual(entryOf('ata-validator/v2/plugin-core', { platform: 'browser' }), ['index.v2.core.mjs']);
  assert.deepStrictEqual(entryOf('ata-validator/v2/plugin-core', WORKER), ['index.v2.core.mjs']);
  assert.deepStrictEqual(entryOf('ata-validator/v2/plugin-core', { platform: 'node' }), ['index.v2.core.node.js']);
  // require() under the web conditions resolves to the same files as import.
  const requireOf = (spec, opts) => {
    const r = esbuild.buildSync({ stdin: { contents: `const { Validator } = require(${JSON.stringify(spec)})\nglobalThis.V = Validator\n`, resolveDir: root, sourcefile: 'in.cjs' }, bundle: true, write: false, metafile: true, format: 'iife', logLevel: 'silent', ...opts });
    return Object.keys(r.metafile.inputs).filter((k) => /^index\.[\w.]+$/.test(k));
  };
  for (const o of [{ platform: 'browser' }, WORKER, { platform: 'neutral', conditions: ['edge-light', 'module'], mainFields: ['module', 'main'] }]) {
    assert.deepStrictEqual(requireOf('ata-validator/v2/plugin-core', o), ['index.v2.core.mjs']);
    assert.deepStrictEqual(requireOf('ata-validator/v2/verdict-core', o), ['index.v2.edge.js']);
    assert.deepStrictEqual(requireOf('ata-validator', o), ['index.v2.browser.js']);
  }
}
// ata-validator/v2: the 2.0 Validator on every platform, the two files the
// browser, workerd and edge-light conditions of the root name, with no
// condition of its own, so Node, a server bundle, a page and a Worker all
// resolve the same file. ata-validator/v2/load is lib/core/load.mjs under
// every condition, where ata-validator/load on Node is the 1.x Validator.
assert.deepStrictEqual(pkg.exports['./v2'], { types: './index.v2.d.ts', import: './index.v2.small.mjs', require: './index.v2.small.js' });
assert.deepStrictEqual(pkg.exports['./v2/load'], { types: './load.d.ts', default: './lib/core/load.mjs' });
for (const f of ['index.v2.browser.mjs', 'index.v2.browser.js', 'index.v2.small.mjs', 'index.v2.small.js', 'index.v2.d.ts', 'index.v2.edge.d.ts', 'lib/core/load.mjs', 'load.d.ts']) assert.ok(packed.has(f), f + ' is in the tarball');
{
  const filesOf = (code, opts, sourcefile) => {
    const r = esbuild.buildSync({ stdin: { contents: code, resolveDir: root, sourcefile }, bundle: true, write: false, metafile: true, format: sourcefile.endsWith('.cjs') ? 'cjs' : 'esm', logLevel: 'silent', ...opts });
    return Object.keys(r.metafile.inputs).filter((k) => k !== sourcefile && !k.startsWith('node_modules/')).sort();
  };
  const WORKER = { platform: 'neutral', conditions: ['workerd', 'worker', 'browser'], mainFields: ['browser', 'module', 'main'] };
  const EDGE = { platform: 'neutral', conditions: ['edge-light'], mainFields: ['module', 'main'] };
  const ALL = [{ platform: 'node' }, { platform: 'browser' }, { platform: 'neutral' }, WORKER, EDGE, { platform: 'node', conditions: ['aot'] }, { platform: 'node', conditions: ['module'] }];
  const imp = "import { Validator } from 'ata-validator/v2'\nglobalThis.V = Validator\n";
  const req = "const { Validator } = require('ata-validator/v2')\nglobalThis.V = Validator\n";
  // The files of the engine alone: the root import reads them and the pieces.
  const inV2 = filesOf(imp, { platform: 'browser' }, 'in.mjs');
  const reqV2 = filesOf(req, { platform: 'browser' }, 'in.cjs');
  assert.ok(inV2.includes('index.v2.small.mjs') && !inV2.some((f) => /pieces|features|twins|idna/.test(f)), 'ata-validator/v2 reads no piece: ' + inV2);
  assert.ok(reqV2.includes('index.v2.small.js'));
  for (const o of ALL) {
    assert.deepStrictEqual(filesOf(imp, o, 'in.mjs'), inV2, 'import of ata-validator/v2 under ' + JSON.stringify(o) + ' reads what it reads in a browser bundle');
    assert.deepStrictEqual(filesOf(req, o, 'in.cjs'), reqV2, 'require of ata-validator/v2 under ' + JSON.stringify(o));
    assert.ok(filesOf("import { load } from 'ata-validator/v2/load'\nglobalThis.L = load\n", o, 'in.mjs').includes('lib/core/load.mjs'), 'ata-validator/v2/load under ' + JSON.stringify(o));
  }
  // Node's own resolution: import and require give the class of the file
  // the browser condition names, one module instance.
  const { execFileSync } = require('node:child_process');
  const out = execFileSync(process.execPath, ['--input-type=module', '-e', `
    import { createRequire } from 'node:module'
    const require = createRequire(${JSON.stringify(require('node:url').pathToFileURL(path.join(root, 'package.json')).href)})
    const a = await import('ata-validator/v2')
    const b = await import(${JSON.stringify(require('node:url').pathToFileURL(path.join(root, 'index.v2.small.mjs')).href)})
    const l = await import('ata-validator/v2/load')
    let c = null
    try { c = require('ata-validator/v2') } catch (e) { c = e.code }
    console.log(JSON.stringify([a.Validator === b.Validator, Object.keys(a).sort(), typeof l.load, c === null || typeof c === 'string' ? c : c.Validator === a.Validator]))
  `], { cwd: root, encoding: 'utf8' }).trim();
  const [same, names, load, viaRequire] = JSON.parse(out);
  assert.strictEqual(same, true, 'ata-validator/v2 in Node is the module index.v2.small.mjs is');
  assert.deepStrictEqual(names, ['Validator', 'defineSchema']);
  assert.strictEqual(load, 'function');
  // require() of an ES module is in Node from 20.19 and 22.12; before those it
  // throws ERR_REQUIRE_ESM, which docs/server-bundles.md states.
  assert.ok(viaRequire === true || viaRequire === 'ERR_REQUIRE_ESM', 'require of ata-validator/v2: ' + viaRequire);
}
// ata-validator/v2/web: compile() on the table core (lib/core/table/web.mjs)
// for the integrations' wrappers, an ES module under every condition with its
// declarations. A page that imports it reads the table engine and the adapter,
// no piece, no CommonJS file and no Validator.
assert.deepStrictEqual(pkg.exports['./v2/web'], { types: './lib/core/web.d.ts', import: './lib/core/table/web.mjs' });
for (const f of ['lib/core/table/web.mjs', 'lib/core/table/engine.mjs', 'lib/core/web.d.ts']) assert.ok(packed.has(f), f + ' is in the tarball');
for (const f of ['lib/validator-small.js', 'lib/engine-small.js']) assert.ok(!packed.has(f), f + ' is not in the tarball');
for (const platform of ['browser', 'node']) {
  const r = esbuild.buildSync({ stdin: { contents: "import { compile } from 'ata-validator/v2/web'\nglobalThis.C = compile\n", resolveDir: root, sourcefile: 'in.mjs' }, bundle: true, write: false, metafile: true, format: 'esm', logLevel: 'silent', platform });
  const inputs = Object.keys(r.metafile.inputs).filter((k) => k !== 'in.mjs').sort();
  // The engine's own helpers under helpers/ (meta, unique) and no file a
  // feature export names, exact or through a pattern.
  const targets = Object.keys(pkg.exports).filter((k) => k.startsWith('./features/') && pkg.exports[k]).map((k) => pkg.exports[k].import.slice(2));
  const exported = (f) => targets.some((t) => { const i = t.indexOf('*'); return i < 0 ? t === f : f.startsWith(t.slice(0, i)) && f.endsWith(t.slice(i + 1)) && f.length >= t.length - 1; });
  assert.ok(inputs.includes('lib/core/table/web.mjs') && inputs.every((k) => k.startsWith('lib/core/table/') && !exported(k)), 'ata-validator/v2/web on ' + platform + ': ' + inputs);
}
// Node keeps the entries it had.
assert.strictEqual(dot.require, './index.js');
assert.strictEqual(dot.import.default, './index.mjs');

const missing = [];
let bundled = 0;
const reached = new Set();
for (const [rel, names] of files) {
  if (!packed.has(rel)) { missing.push(`${rel} (named by ${[...names].join(', ')})`); continue; }
  if (!/\.(m?js|cjs)$/.test(rel)) continue;
  for (const platform of ['node', 'browser']) {
    let r;
    try {
      r = esbuild.buildSync({ entryPoints: [path.join(root, rel)], absWorkingDir: root, bundle: true, write: false, metafile: true, platform, format: 'esm', logLevel: 'silent', packages: 'external', external: ['*.node'] });
    } catch (e) {
      // A Node-only entry (the CLI, the build tools) does not bundle for a
      // browser; a relative import that resolves to nothing is the failure
      // this test is for, on either platform.
      const unresolved = (e.errors || []).filter((x) => /Could not resolve "\.{1,2}\//.test(x.text));
      assert.deepStrictEqual(unresolved.map((x) => `${x.text} in ${x.location && x.location.file}`), [], `${rel} (${platform}): a relative import resolves to no file`);
      assert.notStrictEqual(platform, 'node', `${rel} does not bundle for Node: ${(e.errors || []).map((x) => x.text).join('; ')}`);
      continue;
    }
    bundled++;
    for (const f of Object.keys(r.metafile.inputs)) {
      if (f.startsWith('node_modules/') || f.startsWith('(disabled)') || f.includes(':')) continue;
      reached.add(f);
      if (!packed.has(f)) missing.push(`${f} (reached from ${rel}, ${platform})`);
    }
  }
}
assert.deepStrictEqual([...new Set(missing)], [], 'files the exports need that the tarball does not carry');

// The require forms give the classes the import forms give. The browser
// require form requires an ES module, which Node does from 20.19 and 22.12;
// on a Node that cannot, its rows are skipped with a message.
const requireEsm = (() => {
  try { require(path.join(root, 'lib', 'core', 'table', 'entry.mjs')); return true; } catch (e) {
    if (e && (e.code === 'ERR_REQUIRE_ESM' || e.code === 'ERR_REQUIRE_ASYNC_MODULE')) return false;
    throw e;
  }
})();
if (!requireEsm) console.log(`skip: node ${process.version} cannot require() an ES module; the rows of index.v2.browser.js by require are not run`);
{
  const b = requireEsm ? require(path.join(root, 'index.v2.browser.js')) : null;
  const e = require(path.join(root, 'index.v2.edge.js'));
  const full = require(path.join(root, 'lib/validator-full.js'));
  // Each file has the values its declaration names: index.v2.d.ts declares
  // Validator and defineSchema, index.v2.edge.d.ts Validator alone.
  if (b) assert.deepStrictEqual(Object.keys(b), ['Validator', 'defineSchema']);
  assert.deepStrictEqual(Object.keys(e), ['Validator']);
  assert.deepStrictEqual(Object.keys(require(path.join(root, 'index.v2.node.js'))), ['Validator']);
  const decl = (f) => [...fs.readFileSync(path.join(root, f), 'utf8').matchAll(/^export (?:declare )?(?:const|function) (\w+)|^export \{ (\w+) \} from/gm)].map((m) => m[1] || m[2]).sort();
  assert.deepStrictEqual(decl('index.v2.d.ts'), ['Validator', 'defineSchema']);
  assert.deepStrictEqual(decl('index.v2.edge.d.ts'), ['Validator']);
  const s0 = { type: 'string' };
  if (b) assert.strictEqual(b.defineSchema(s0), s0, 'defineSchema is identity at run time');
  // The browser require form is the class of the ES module the import form
  // gives (lib/core/table/entry.mjs), one class either way.
  if (b) assert.strictEqual(b.Validator, require(path.join(root, 'lib/core/table/entry.mjs')).Validator, 'the browser require form is the class of lib/core/table/entry.mjs');
  assert.ok(e.Validator.prototype instanceof full.Validator, 'the require form of ata-validator/v2/verdict-core extends it');
  assert.strictEqual(e.Validator.prototype.core, require(path.join(root, 'lib/core/feature.js')), 'with the verdict core');
  assert.strictEqual(new e.Validator({ type: 'string' }).validate(1).valid, false);
  if (b) assert.strictEqual(new b.Validator({ type: 'string' }).validate('a').valid, true);
}

console.log(`ok: ${files.length} export targets are in the tarball, and the ${reached.size} files they reach (${bundled} bundles, Node and browser)`);
