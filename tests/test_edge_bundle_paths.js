'use strict';

// A Workers bundle of `ata-validator/v1`, the 1.x edge entry (from 2.0 the
// root import resolves to the 2.0 browser entry under the worker conditions,
// which tests/test_v2_idna_refusal.js holds to one list of files), built two
// ways: with the package.json `browser` field applied (wrangler bundles for
// esbuild's browser platform) and without it (esbuild's neutral platform).
// The edge entry must not depend on which: the two bundles hold the same
// files and give the same answers.
//
// Before lib/host.edge.js they did not. Without the field a bundle carried the
// addon's loader, its attachment, the buffer gate and the native error words,
// 4.7 KB gzipped that a Worker never runs, and checked `hostname` and
// `idn-hostname` against IDNA2008. With the field it carried the browser
// stand-ins and accepted every `idn-hostname`, which docs/API.md says a
// Worker checks with no setup.
//
// One pair of files is left: lib/formats.js requires lib/idna.js, which the
// field maps to lib/idna.browser.js. Both end at lib/idna-impl.js here, the
// first by requiring it and the second through the registration
// lib/host.edge.js makes, and the answers below are compared on both.

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const { spawnSync } = require('child_process');

const root = path.resolve(__dirname, '..');

// The core names no platform file itself; each entry registers them
// (core._internals.host). An entry that builds validators and registered
// nothing would throw on its first schema, so every CommonJS file the export
// map names is loaded on its own here: where the core came with it, either a
// host is registered or the entry is one of the two add-ons, which export
// nothing and are imported beside the package.
{
  const pkg = require(path.join(root, 'package.json'));
  const targets = new Set();
  (function walk (node, underImport) {
    if (typeof node === 'string') {
      if (underImport || !node.endsWith('.js')) return;
      // A pattern (./features/* of 2.0) is every file it matches.
      if (!node.includes('*')) { targets.add(node); return; }
      const [pre, post] = node.split('*');
      for (const f of fs.readdirSync(path.join(root, path.dirname(pre + 'x')))) if (f.endsWith(post) && (path.dirname(pre + 'x') + '/' + f).startsWith(pre)) targets.add(path.dirname(pre + 'x') + '/' + f);
      return;
    }
    if (node && typeof node === 'object') for (const [k, v] of Object.entries(node)) if (k !== 'types') walk(v, underImport || k === 'import');
  })(pkg.exports, false);
  const ADDONS = new Set(['./codegen.js', './pattern-fallback.js']);
  let withCore = 0;
  for (const t of targets) {
    const out = spawnSync(process.execPath, ['-e', `
      require(${JSON.stringify(path.join(root, t))});
      const id = Object.keys(require.cache).find((k) => k.endsWith('/lib/validator-core.js') || k.endsWith('\\\\lib\\\\validator-core.js'));
      console.log(id === undefined ? 'no core' : require(id)._internals.host ? 'host' : 'no host');
    `], { encoding: 'utf8' });
    assert.strictEqual(out.status, 0, `${t}: ${out.stderr}`);
    const got = out.stdout.trim();
    if (got !== 'no core') withCore++;
    assert.ok(got !== 'no host' || ADDONS.has(t), `${t} loads the core and registers no host`);
    assert.ok(!(ADDONS.has(t) && got === 'host'), `${t} is imported in Workers bundles and must not bring lib/host.js`);
  }
  assert.ok(withCore >= 5, `too few entries load the core: ${withCore}`);
  // index.js, lite.js and index.edge.js write their host out, to read one
  // file less at start. Each must hold the names lib/host.js holds.
  const want = Object.keys(require(path.join(root, 'lib/host.js'))).sort();
  const names = (src) => [...src.matchAll(/^  (\w+)[:(]/gm)].map((m) => m[1]).sort();
  for (const file of ['index.js', 'lite.js', 'index.edge.js']) {
    const inline = /core\._internals\.host = \{([\s\S]*?)\n\};/.exec(fs.readFileSync(path.join(root, file), 'utf8'));
    assert.ok(inline, `${file} sets its host inline`);
    assert.deepStrictEqual(names(inline[1]), want, `${file} and lib/host.js hold the same names`);
  }
  for (const file of ['lib/host.edge.js', 'lib/host.browser.js']) assert.deepStrictEqual(Object.keys(require(path.join(root, file))).sort(), want, `${file} and lib/host.js hold the same names`);
  // Requiring the edge entry reads the core and its six files and nothing
  // else: IDNA2008 comes with the first name that needs it and the buffer
  // path with the first buffer call. Read at load, they made requiring the
  // entry 1.5 ms slower (3.3 against 1.8).
  const loaded = spawnSync(process.execPath, ['-e', `
    const root = ${JSON.stringify(root + path.sep)};
    const { Validator } = require(root + 'index.edge.js');
    const at = () => Object.keys(require.cache).map((k) => k.slice(root.length).split(require('path').sep).join('/'));
    const first = at();
    const idn = new Validator({ format: 'idn-hostname' });
    const answers = [idn.validate('a..b').valid, idn.validate('m\u00fcnchen.de').valid];
    console.log(JSON.stringify([first, at().includes('lib/idna-impl.js'), answers]));
  `], { encoding: 'utf8' });
  assert.strictEqual(loaded.status, 0, loaded.stderr);
  const [first, idnaAfter, answers] = JSON.parse(loaded.stdout);
  assert.deepStrictEqual(first, ['index.edge.js', 'lib/validator-core.js', 'lib/env.js', 'lib/compile-fn.js', 'lib/keywords.js', 'lib/schema-scan.js', 'lib/dialect.js', 'lib/public-api.js'], 'modules joined the edge entry at require');
  assert.deepStrictEqual([idnaAfter, answers], [true, [false, true]], 'IDNA2008 loads with the first name that needs it');
  console.log(`ok: of ${targets.size} CommonJS entries in the export map, ${withCore} load the core and each has a host or is an add-on`);
}

let esbuild;
try { esbuild = require('esbuild'); } catch { console.log('skip: esbuild is not installed'); process.exit(0); }

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ata-edge-paths-'));
const entry = path.join(root, 'tests', '.edge-paths-probe.mjs');
fs.writeFileSync(entry, "export { Validator, validate, version } from 'ata-validator/v1'\n");

// The bundle runs as a Worker would run it: code generation refused, and
// nothing registered for it beforehand. Verdicts and errors over the 2020-12
// and draft-07 suites with formats as annotations and as assertions, then the
// names only IDNA2008 refuses, the buffer APIs and Standard Schema.
const DRIVER = `
const suite = require(${JSON.stringify(path.join(root, 'tests/suite-loader.js'))});
(async () => {
  const { Validator } = await import(require('url').pathToFileURL(process.argv[1]).href);
  const out = [];
  let n = 0;
  for (const dia of ['draft2020-12', 'draft7']) {
    for (const which of ['required', 'assertion']) {
      for (const c of suite.cases(dia, { which })) {
        let v;
        try { v = new Validator(c.schema, { schemas: suite.registry(c), assertFormat: which === 'assertion' }); } catch (e) { out.push('ctor ' + e.message); continue; }
        for (const t of c.tests) {
          n++;
          const r = v.validate(JSON.parse(JSON.stringify(t.data)));
          out.push(JSON.stringify([r.valid, r.valid ? [] : r.errors.map((e) => [e.code, e.keyword, e.instancePath, e.schemaPath, e.message]), v.isValidObject(JSON.parse(JSON.stringify(t.data))), v.validateJSON(JSON.stringify(t.data)).valid]));
        }
      }
    }
  }
  const idn = new Validator({ format: 'idn-hostname' }, { assertFormat: true });
  const host = new Validator({ format: 'hostname' }, { assertFormat: true });
  const names = [idn.validate('a..b').valid, idn.validate('ex ample.com').valid, idn.validate('m\\u00fcnchen.de').valid, host.validate('xn--a').valid, host.validate('example.com').valid];
  const obj = new Validator({ type: 'object', properties: { n: { type: 'integer' } }, required: ['n'] });
  let buffers;
  try { buffers = [obj.isValid(Buffer.from('{"n":1}')), obj.isValid(Buffer.from('{}')), obj.countValid(Buffer.from('{"n":1}\\n{}\\n{"n":2}'))]; } catch (e) { buffers = 'threw: ' + e.message; }
  const std = obj['~standard'].validate({ n: 'x' });
  const first = new Validator({ type: 'string' });
  for (let i = 0; i < 1100; i++) first.validate('a');
  console.log(JSON.stringify({ cases: n, hash: require('crypto').createHash('sha256').update(out.join('\\n')).digest('hex'), names, buffers, standard: std.issues, engine: first.engine() }));
})().catch((e) => { console.error(e); process.exit(1); });
`;

try {
  const build = (conditions, platform) => esbuild.buildSync({
    entryPoints: [entry], bundle: true, minify: true, format: 'esm', write: false, metafile: true, logLevel: 'silent',
    conditions, ...(platform === 'neutral' ? { platform, mainFields: ['module', 'main'] } : { platform }),
  });
  const shipped = (r) => Object.entries(Object.values(r.metafile.outputs)[0].inputs).filter(([, v]) => v.bytesInOutput > 0).map(([k]) => k).filter((k) => !k.startsWith('tests/')).sort();
  const run = (r, name) => {
    const file = path.join(dir, name + '.mjs');
    fs.writeFileSync(file, r.outputFiles[0].contents);
    const out = spawnSync(process.execPath, ['--disallow-code-generation-from-strings', '-e', DRIVER, file], { encoding: 'utf8', maxBuffer: 1 << 26 });
    assert.strictEqual(out.status, 0, `${name}: ${out.stderr}`);
    return JSON.parse(out.stdout);
  };

  for (const condition of ['workerd', 'edge-light']) {
    // Without the `browser` field, and as wrangler builds: esbuild's browser
    // platform with the conditions wrangler passes.
    const neutral = build([condition, 'worker'], 'neutral');
    const browser = build([condition, 'worker', 'browser'], 'browser');
    const a = shipped(neutral), b = shipped(browser);
    assert.ok(a.some((k) => /index\.edge\.m?js$/.test(k)) && b.some((k) => /index\.edge\.m?js$/.test(k)), `${condition} selects the edge entry on both`);

    const onlyNeutral = a.filter((k) => !b.includes(k)), onlyBrowser = b.filter((k) => !a.includes(k));
    assert.deepStrictEqual([onlyNeutral, onlyBrowser], [['lib/idna.js'], ['lib/idna.browser.js']],
      `${condition}: the two builds hold different files.\n  only without the browser field: ${onlyNeutral.join(' ') || '-'}\n  only with it: ${onlyBrowser.join(' ') || '-'}`);
    // Nothing of the addon in either: the loader, its attachment, the gate
    // that routes around the native walker, its error table.
    for (const list of [a, b]) assert.ok(!list.some((k) => /native-load|native-attach|buffer-gate|native-codes|native\.browser/.test(k)), `${condition}: an addon file in a Workers bundle: ${list.filter((k) => /native|buffer-gate/.test(k)).join(' ')}`);
    assert.ok(a.includes('lib/idna-impl.js') && b.includes('lib/idna-impl.js'), `${condition}: IDNA2008 in both builds`);

    const ra = run(neutral, condition + '-neutral'), rb = run(browser, condition + '-browser');
    assert.ok(ra.cases > 3000, `too few cases: ${ra.cases}`);
    assert.deepStrictEqual(rb, ra, `${condition}: the two builds answer differently`);
    // What the answers are, not only that they agree: the names IDNA2008
    // refuses are refused, the buffer APIs answer through validate() and an
    // issue has its message.
    assert.deepStrictEqual(ra.names, [false, false, true, false, true]);
    assert.deepStrictEqual(ra.buffers, [true, false, 2]);
    assert.strictEqual(ra.standard.length, 1);
    assert.ok(typeof ra.standard[0].message === 'string' && ra.standard[0].message.length > 0);

    const sizes = [neutral, browser].map((r) => zlib.gzipSync(r.outputFiles[0].contents, { level: 9 }).length);
    // The two idna files differ by a few lines; nothing else may.
    assert.ok(Math.abs(sizes[0] - sizes[1]) < 256, `${condition}: ${sizes[0]} and ${sizes[1]} bytes gzipped`);
    console.log(`ok: ${condition}, built without the browser field (${sizes[0]} bytes gzipped) and as wrangler builds (${sizes[1]}): ${a.length} files, one pair apart, the same answers on ${ra.cases} suite cases, the IDNA names, the buffer APIs and Standard Schema`);
  }

  // The edge entry and ata-validator/lite in one Worker bundle share one core.
  // lite must not replace the host the edge entry registered, whichever loads
  // last: with the browser field applied, lite's host would install buffer
  // APIs that throw.
  const both = path.join(root, 'tests', '.edge-and-lite-probe.mjs');
  for (const order of [['ata-validator/v1', 'ata-validator/lite'], ['ata-validator/lite', 'ata-validator/v1']]) {
    fs.writeFileSync(both, `import * as a from '${order[0]}'\nimport * as b from '${order[1]}'\nconst E = '${order[0]}' === 'ata-validator/v1' ? a : b\nconst v = new E.Validator({ type: 'array' })\nconsole.log(JSON.stringify([v.isValid(Buffer.from('[1]')), v.isValid(Buffer.from('1'))]))\n`);
    try {
      const r = esbuild.buildSync({ entryPoints: [both], bundle: true, format: 'esm', write: false, logLevel: 'silent', conditions: ['workerd', 'worker', 'browser'], platform: 'browser' });
      const file = path.join(dir, 'edge-and-lite.mjs');
      fs.writeFileSync(file, r.outputFiles[0].contents);
      const out = spawnSync(process.execPath, [file], { encoding: 'utf8' });
      assert.strictEqual(out.status, 0, `edge entry and lite in one bundle (${order.join(' then ')}): ${out.stderr.split('\n').find((l) => /Error/.test(l)) || out.stderr}`);
      assert.deepStrictEqual(JSON.parse(out.stdout), [true, false], `edge entry and lite in one bundle (${order.join(' then ')})`);
    } finally { fs.rmSync(both, { force: true }); }
  }
  console.log('ok: the edge entry and ata-validator/lite in one Worker bundle keep the edge host, in either import order');
} finally {
  fs.rmSync(entry, { force: true });
  fs.rmSync(dir, { recursive: true, force: true });
}
