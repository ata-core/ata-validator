'use strict';

// The published tarball answers as the repository does. Its code is this tree's
// without the comments (scripts/pack-release.js), and some of that code is read
// as text: modules and bundles carry library functions through
// Function.prototype.toString, and the error runtime and the error order are put
// together from the library's own files.
//
//   node tests/test_packed_package.js [tarball]    default: one made here
//
// The same worker runs twice, in this tree and beside an unpacked copy in
// node_modules, and each time imports `ata-validator` by name. Compared are
// every export (the names each subpath gives to import and to require, and
// each file a browser or worker condition names), and the verdicts and errors
// of the Validator, of written modules, of bundles and of what `ata build`
// writes. The texts of the modules differ, by their comments, and are not
// compared. The native engine is left out of both runs: the tarball has none.
//
// The schemas below always run. The official suite's cases run as well where
// tests/suite is checked out, which it is not in the publish job.

const assert = require('node:assert');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const FORMATS = { type: 'object', properties: Object.fromEntries(['email', 'uri', 'uri-reference', 'uri-template', 'uuid', 'date', 'time', 'date-time', 'duration', 'ipv4', 'ipv6', 'hostname', 'idn-hostname', 'json-pointer', 'regex', 'iri', 'url'].map((f) => [f, { type: 'string', format: f }])) };
const each = (s) => Object.fromEntries(Object.keys(FORMATS.properties).map((f) => [f, s]));
const CASES = [
  ['object', { type: 'object', required: ['id', 'email'], additionalProperties: false, properties: { id: { type: 'integer', minimum: 1 }, email: { type: 'string', format: 'email' }, role: { enum: ['admin', 'user'] }, tags: { type: 'array', items: { type: 'string', minLength: 2 }, uniqueItems: true, maxItems: 3 } } },
    [{ id: 1, email: 'a@b.co' }, { id: 0, email: 'a', role: 'amin', extra: 1 }, {}, { id: 1.5, email: 'a@b.co', tags: ['a', 'bb', 'bb', 'cc'] }, [], null]],
  ['formats', FORMATS, [{}, each(''), each('a@b.co'), each('https://user@e.com:80/a?b#c'), each('2024-02-30'), each('2024-02-29T23:59:60Z'), each('123e4567-e89b-12d3-a456-426614174000'), each('::1'), each('1.2.3.4'), each('xn--a'), each('P1DT2H'), each('/a~2'), each('('), each('{a')]],
  ['branches', { oneOf: [{ type: 'object', required: ['kind', 'r'], properties: { kind: { const: 'circle' }, r: { type: 'number' } } }, { type: 'object', required: ['kind', 'w'], properties: { kind: { const: 'box' }, w: { type: 'number' } } }, { type: 'string', anyOf: [{ pattern: '^a+$' }, { minLength: 4 }] }] },
    [{ kind: 'circle', r: 1 }, { kind: 'circle', r: 'x' }, { kind: 'bx', w: 1 }, 'aa', 'b', 'bbbb', 4]],
  ['recursive', { $ref: '#/$defs/node', $defs: { node: { type: 'object', required: ['v'], properties: { v: { multipleOf: 0.5 }, kids: { type: 'array', items: { $ref: '#/$defs/node' } } }, unevaluatedProperties: false } } },
    [{ v: 1, kids: [{ v: 1.5 }] }, { v: 1, kids: [{ v: 0.3, kids: [{}] }], z: 1 }, 1]],
  ['keywords', { if: { properties: { a: { const: 1 } }, required: ['a'] }, then: { required: ['b'] }, else: { not: { required: ['b'] } }, dependentRequired: { c: ['d'] }, propertyNames: { maxLength: 3 }, patternProperties: { '^x': { type: 'array', contains: { const: null }, minContains: 2, prefixItems: [{ type: 'integer' }] } }, minProperties: 1, maxProperties: 4 },
    [{ a: 1, b: 1 }, { a: 1 }, { b: 1, c: 1, long: 1 }, { x: [1, null, null] }, { x: ['1', null] }, {}]],
  ['text', { type: 'string', minLength: 2, maxLength: 3, pattern: '^(?:[^/*]|//|/\\*)*$', description: '// not a comment /* nor this */' }, ['ab', '//a', '\u{1F600}\u{1F600}', '/*/*', 'a']],
  ['defaults', { type: 'object', properties: { n: { type: 'integer', default: 3 }, o: { type: 'object', default: {}, properties: { s: { type: 'string', default: '/* s */' } } } } }, [{}, { n: 'x' }, { o: { s: 1 } }]],
];

const WANT = ['validator', 'validator, plain errors', 'validator, defaults', 'interpreter', '2.0 validator', 'standalone', 'standalone, one pass', 'standalone, defaults', 'standalone, source', 'compact', 'schema', 'bundleStandalone', 'bundleCompact', 'bundleStandalone of all', 'bundleCompact of all', 'ir module', 'ir closures', 'ata build, code', 'ata build, inline', 'ata build, shared', 'ata build, schema', 'ata build, nodes'];

// ---- the workers: what the package named ata-validator gives, as lines

const root = () => path.dirname(require.resolve('ata-validator'));
function record(out) {
  const lines = {}, counts = {};
  return {
    put(k, v) { if (k in lines) throw new Error(`two answers named ${k}`); lines[k] = v; const g = k.split(' | ')[0]; counts[g] = (counts[g] || 0) + 1; },
    save: () => fs.writeFileSync(out, JSON.stringify({ lines, counts })),
  };
}

// In a process of its own: some entries (ata-validator/lite, the edge ones)
// choose the engine for the process that loads them.
async function exported(out) {
  const { put, save } = record(out);
  const dir = root();
  // Every subpath by name, and every code file any condition names.
  const pkg = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'));
  const expand = (p) => {
    if (!p.includes('*')) return [''];
    const [a, b] = p.replace(/^\.\//, '').split('*');
    const at = path.posix.dirname(a + 'x');
    return fs.readdirSync(path.join(dir, at)).map((f) => path.posix.join(at, f)).filter((f) => f.startsWith(a) && f.endsWith(b)).map((f) => f.slice(a.length, f.length - b.length)).sort();
  };
  const files = new Set();
  const code = (v) => (typeof v === 'string' ? (/\.(?:js|mjs|cjs)$/.test(v) ? [v] : []) : v ? Object.values(v).flatMap(code) : []);
  const shape = (m) => Object.keys(m).sort().map((k) => `${k}:${typeof m[k]}`).join(' ');
  const failed = [];
  const asked = new Set();
  for (const [sub, target] of Object.entries(pkg.exports)) {
    const targets = code(target);
    for (const t of targets) for (const x of expand(t)) files.add(t.replace('*', x));
    if (targets.length === 0) continue;
    for (const x of sub.includes('*') ? expand(targets[0]) : ['']) {
      const name = 'ata-validator' + sub.slice(1).replace('*', x);
      // A longer pattern and a shorter one can give the same name.
      if (asked.has(name)) continue;
      asked.add(name);
      try { put(`export | import ${name}`, shape(await import(name))); } catch (e) { failed.push(`import ${name}: ${e.message}`); }
      // Some subpaths are for import alone.
      if (typeof target === 'object' && !('require' in target) && !('default' in target)) continue;
      // A require of an ES module needs Node 20.19 or 22.12.
      try { put(`export | require ${name}`, shape(require(name))); } catch (e) { if (e.code === 'ERR_REQUIRE_ESM') put(`export | require ${name}`, e.code); else failed.push(`require ${name}: ${e.message}`); }
    }
  }
  for (const f of [...files].sort()) {
    try { put(`export | file ${f}`, shape(await import(pathToFileURL(path.join(dir, f)).href))); } catch (e) { failed.push(`${f}: ${e.message}`); }
  }
  if (failed.length) throw new Error(`exports that do not load:\n  ${failed.join('\n  ')}`);
  save();
}

async function answers(out, suite) {
  const { put, save } = record(out);
  const dir = root();
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ata-answers-'));
  process.on('exit', () => fs.rmSync(tmp, { recursive: true, force: true }));
  // What a message says of where the package is differs and is no answer.
  const said = (e) => `threw ${e.code || e.name}: ${String(e.message).split('\n')[0].split(dir).join('<root>').split(tmp).join('<tmp>')}`;

  const { Validator } = require('ata-validator');
  const V2 = require('ata-validator/v2/verdict-core').Validator;
  const aot = require('ata-validator/aot');
  const ir = await import('ata-validator/ir');
  let seq = 0;
  // The modules written below import `ata-validator/...`: the one under test.
  fs.mkdirSync(path.join(tmp, 'node_modules'));
  fs.symlinkSync(dir, path.join(tmp, 'node_modules', 'ata-validator'), 'junction');
  const load = async (src, ext, runtime) => {
    const d = path.join(tmp, String(seq++));
    fs.mkdirSync(d);
    if (runtime) fs.writeFileSync(path.join(d, 'ata-errors.cjs'), runtime);
    const f = path.join(d, 'm.' + ext);
    fs.writeFileSync(f, src);
    return ext === 'cjs' ? require(f) : import(pathToFileURL(f).href);
  };
  const cjs = (v, opts) => { const src = aot.toStandaloneModule(v, { format: 'cjs', onWarning() {}, ...opts }); return src ? load(src, 'cjs') : null; };
  const FORMS = {
    validator: (s, o) => new Validator(s, o),
    'validator, plain errors': (s, o) => new Validator(s, { ...o, richErrors: false }),
    'validator, defaults': (s, o) => new Validator(s, { ...o, useDefaults: true }),
    interpreter: (s, o) => new Validator(s, { ...o, engine: 'interpreter' }),
    '2.0 validator': (s, o) => new V2(s, o),
    standalone: (s, o) => cjs(new Validator(s, o), { order: true }),
    'standalone, one pass': (s, o) => cjs(new Validator(s, o), { onePass: true }),
    'standalone, defaults': (s, o) => cjs(new Validator(s, { ...o, useDefaults: true }), { order: true, parse: true }),
    'standalone, source': async (s, o) => { const src = aot.toStandalone(new Validator(s, o)); return src ? Validator.fromStandalone(await load(src, 'cjs'), s) : null; },
    compact: (s, o) => { const v = new Validator(s, o); const src = aot.toCompactModule(v, { format: 'cjs', errorRuntime: './ata-errors.cjs' }); return src ? load(src, 'cjs', aot.errorRuntimeSource('cjs', [v])) : null; },
    schema: (s, o) => { const v = new Validator(s, o); const src = aot.toSchemaModule(v, { format: 'cjs', runtime: './ata-errors.cjs' }); return src ? load(src, 'cjs', aot.errorRuntimeSource('cjs', [v], true)) : null; },
    bundleStandalone: async (s, o) => (await load(aot.bundleStandalone(Validator, [s], { ...o, order: true }), 'cjs'))[0],
    bundleCompact: async (s, o) => (await load(aot.bundleCompact(Validator, [s], o), 'cjs'))[0],
    'ir module': (s, o) => load(ir.specialize(s, { ...o, verdict: true }), 'mjs'),
    'ir closures': (s, o) => ir.compileClosures(s, o),
  };
  // A verdict and its errors, and the document after it (defaults filled). A
  // throw is not an answer: two copies that both throw would agree.
  const ask = (v, d) => {
    const data = JSON.parse(JSON.stringify(d));
    const r = typeof v.validate === 'function' ? v.validate(data) : v(data);
    if (typeof r.valid !== 'boolean' || !Array.isArray(r.errors)) throw new Error(`not a result: ${JSON.stringify(r)}`);
    return JSON.stringify([r.valid, r.errors, data]);
  };
  const run = async (name, schema, docs, opts, forms) => {
    for (const f of forms) {
      let v;
      try { v = await FORMS[f](schema, opts()); } catch (e) { put(`${f} declined | ${name}`, said(e)); continue; }
      if (!v) { put(`${f} declined | ${name}`, 'null'); continue; }
      docs.forEach((d, i) => put(`${f} | ${name} | ${i}`, ask(v, d)));
    }
  };

  for (const [name, schema, docs] of CASES) await run(name, schema, docs, () => ({}), Object.keys(FORMS));

  // Several schemas in one bundle, which share helpers and one error runtime.
  for (const kind of ['bundleStandalone', 'bundleCompact']) {
    const mods = await load(aot[kind](Validator, CASES.map((c) => c[1])), 'cjs');
    CASES.forEach(([name, , docs], i) => docs.forEach((d, j) => put(`${kind} of all | ${name} | ${j}`, ask(mods[i], d))));
  }

  // The command line: a directory of schemas in each mode.
  const schemas = path.join(tmp, 'schemas');
  fs.mkdirSync(schemas);
  for (const [name, schema] of CASES) fs.writeFileSync(path.join(schemas, `${name}.schema.json`), JSON.stringify(schema));
  const ata = (...args) => {
    const r = spawnSync(process.execPath, [path.join(dir, 'bin/ata.js'), ...args], { cwd: tmp, encoding: 'utf8' });
    if (r.status !== 0) throw new Error(`ata ${args.join(' ')}: ${r.stdout}${r.stderr}`);
    return r.stdout.trim();
  };
  put('ata | --version', ata('--version'));
  for (const [mode, args] of Object.entries({ code: [], inline: ['--errors', 'inline'], shared: ['--errors', 'shared'], schema: ['--mode', 'schema'] })) {
    const built = path.join(tmp, 'built-' + mode);
    ata('build', 'schemas/*.schema.json', '--out-dir', built, ...args);
    for (const [name, , docs] of CASES) {
      const m = await import(pathToFileURL(path.join(built, `${name}.compiled.mjs`)).href);
      docs.forEach((d, i) => put(`ata build, ${mode} | ${name} | ${i}`, ask(m, d)));
    }
  }
  {
    ata('build', 'schemas/*.schema.json', '--mode', 'nodes', '-o', 'nodes.mjs');
    const m = await load(fs.readFileSync(path.join(tmp, 'nodes.mjs'), 'utf8'), 'mjs');
    for (const [name, , docs] of CASES) docs.forEach((d, i) => put(`ata build, nodes | ${name} | ${i}`, ask(m[`${name}.schema`], d)));
  }

  // Default options, whatever the case expects of them: the two copies are held
  // to each other here, and the repository to the suite by tests/run_suite.js.
  if (suite) {
    const S = require(suite);
    const FROM_SUITE = ['validator', 'interpreter', 'standalone', 'bundleStandalone', 'bundleCompact', 'compact', 'ir module'];
    for (const dialect of Object.keys(S.DIALECTS)) {
      let n = 0;
      for (const c of S.cases(dialect, { which: 'all' })) {
        await run(`${dialect} ${n++} ${c.file}`, c.schema, c.tests.map((t) => t.data), () => (c.externalSchemas ? { schemas: S.registry(c) } : {}), FROM_SUITE);
      }
    }
  }
  save();
}

// ---- the comparison

function compare() {
  const { packRelease, unpack } = require('../scripts/pack-release');
  const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ata-packed-')));
  process.on('exit', () => fs.rmSync(tmp, { recursive: true, force: true }));
  const tarball = process.argv[2] ? path.resolve(process.argv[2]) : packRelease(tmp, { dense: false }).file;
  fs.mkdirSync(path.join(tmp, 'node_modules'));
  fs.renameSync(unpack(tarball, path.join(tmp, 'unpacked')), path.join(tmp, 'node_modules', 'ata-validator'));
  fs.copyFileSync(__filename, path.join(tmp, 'worker.js'));
  const loader = path.join(__dirname, 'suite-loader.js');
  const suite = fs.existsSync(path.join(__dirname, 'suite', 'validation', 'tests')) ? loader : '';
  const worker = (script, mode, name) => {
    const out = path.join(tmp, name + '.json');
    const r = spawnSync(process.execPath, [script, mode, out, suite], { stdio: 'inherit', cwd: tmp, env: { ...process.env, ATA_NO_NATIVE: '1', ATA_NO_SMALL_TWIN: '1' } });
    assert.strictEqual(r.status, 0, `the worker failed on ${name}`);
    return JSON.parse(fs.readFileSync(out, 'utf8'));
  };
  const answer = (script, name) => {
    const e = worker(script, '--exports', name), a = worker(script, '--answers', name);
    return { lines: { ...e.lines, ...a.lines }, counts: { ...e.counts, ...a.counts } };
  };
  const repo = answer(__filename, 'the repository'), packed = answer(path.join(tmp, 'worker.js'), 'the tarball');
  const differ = [...new Set([...Object.keys(repo.lines), ...Object.keys(packed.lines)])].filter((k) => repo.lines[k] !== packed.lines[k]);
  assert.strictEqual(differ.length, 0, `${differ.length} answers differ, the first:\n${differ.slice(0, 5).map((k) => `  ${k}\n    repository: ${repo.lines[k]}\n    tarball:    ${packed.lines[k]}`).join('\n')}`);
  // A form that answered nothing, or the same to everything, would agree with
  // itself: each gives this file's schemas both verdicts and errors.
  const forms = {};
  for (const [k, v] of Object.entries(packed.lines)) {
    const f = forms[k.split(' | ')[0]] || (forms[k.split(' | ')[0]] = { valid: 0, errors: 0 });
    if (v.startsWith('[true,')) f.valid++;
    else if (/^\[false,\[\{/.test(v)) f.errors++;
  }
  for (const f of WANT) assert.ok(forms[f] && forms[f].valid > 0 && forms[f].errors > 0, `${f}: ${JSON.stringify(forms[f])}`);
  if (process.env.ATA_PACKED_VERBOSE) console.log(packed.counts, forms);
  const loaded = packed.counts.export;
  console.log(`ok: the tarball's ${loaded} exports load, and it gives the repository's ${Object.keys(packed.lines).length - loaded} answers${suite ? '' : ' (tests/suite is not checked out: the schemas of this file only)'}`);
}

const WORKERS = { '--exports': exported, '--answers': answers };
if (WORKERS[process.argv[2]]) WORKERS[process.argv[2]](process.argv[3], process.argv[4]).catch((e) => { console.error(e); process.exit(1); });
else compare();
