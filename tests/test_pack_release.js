'use strict';

// scripts/pack-release.js removes comments and redundant whitespace, stops where
// anything else would change, and writes the same bytes each time. What the
// package answers is tests/test_packed_package.js.

const assert = require('node:assert');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { packRelease, unpack, withoutComments, difference, filesOf, CODE } = require('../scripts/pack-release');

const root = path.join(__dirname, '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ata-pack-release-'));
process.on('exit', () => fs.rmSync(tmp, { recursive: true, force: true }));

// ---- the text
const TEXT = [
  ['a comment with lines of its own', "'use strict';\n\n// one\n  // two\nlet a = 1;\n", "'use strict';\n\nlet a = 1;\n"],
  ['a comment after code', 'let a = 1; // one\nlet b; /* two */\n', 'let a = 1;\nlet b;\n'],
  ['a comment inside a line', 'f(a/* x */, b);\n  /* y */ g();\n', 'f(a , b);\n  g();\n'],
  ['two words a comment holds apart', 'typeof/**/a;\n', 'typeof a;\n'],
  ['a line break inside a comment ends a statement', 'let a = b /*\n*/ c();\n', 'let a = b\nc();\n'],
  ['what looks like a comment and is not', "const s = '// a', t = `/* b */ ${/* c */ 1} // d`, r = /[/*]\\/\\//; // e\n", "const s = '// a', t = `/* b */ ${ 1} // d`, r = /[/*]\\/\\//;\n"],
  ['a #! line', '#!/usr/bin/env node\n// a\nf();\n', '#!/usr/bin/env node\nf();\n'],
  ['Windows line ends', 'f();\r\n// a\r\ng(); // b\r\n', 'f();\r\ng();\r\n'],
  ['no line end', 'f(); // a', 'f();'],
  ['nothing but comments', '// a\n/* b */\n', ''],
];
for (const [what, before, after] of TEXT) {
  assert.strictEqual(withoutComments(before, 'a.js'), after, what);
  assert.strictEqual(difference(before, after, 'a.js'), null, what);
}
// Comments that a tool reads stay where they are.
for (const c of ['/* @__PURE__ */', '/*#__PURE__*/', '/* @__NO_SIDE_EFFECTS__ */', '/* @vite-ignore */', '/* webpackIgnore: true */', '/* webpackChunkName: "a" */', '/* turbopackIgnore: true */', '/*! a */', '/** @license MIT */', '/* a @preserve */', '//# sourceMappingURL=a.map\n', '/// <reference types="./a.d.ts" />\n', '// @ts-self-types="./a.d.ts"\n']) {
  const t = `const a = ${c} f(b);\n`;
  assert.strictEqual(withoutComments(t, 'a.mjs'), t, `${c} stays`);
  assert.ok(/the comments that stay differ/.test(difference(t, t.replace(c, c.endsWith('\n') ? '\n' : ''), 'a.mjs')), `${c} missed`);
}
assert.ok(/the comments that stay differ/.test(difference('a(/* @__PURE__ */ b(), c())', 'a(b(), /* @__PURE__ */ c())', 'a.js')), 'a mark before another call');
// The comparison sees every other change.
for (const [a, b] of [['let a = 1', 'let b = 1'], ["f('a')", 'f("a")'], ['f(`a  b`)', 'f(`a b`)'], ['f(undefined)', 'f(void 0)'], ['a\nb', 'a;b'], ['a\n++b', 'a ++b'], ['(a)', 'a'], ['/a/g', '/a/'], ['f()', 'f();g()'], ['f();g()', 'f()'], ['f()', 'f() // a']]) {
  assert.notStrictEqual(difference(a, b, 'a.js'), null, `${JSON.stringify(a)} is not ${JSON.stringify(b)}`);
}

// ---- what stops a pack: a small package, spoiled in one way at a time
const FILES = {
  'package.json': JSON.stringify({
    name: 'p', version: '1.0.0', main: 'index.js', exports: { '.': { import: './index.js', default: './index.js' } },
    scripts: { test: 'node test.js' }, files: ['index.js', 'index.d.ts', 'lib/'], devDependencies: { q: '1.0.0' }, license: 'MIT',
  }),
  'index.js': '// a\nmodule.exports = require("./lib/a"); // b\n',
  'index.d.ts': '/// <reference types="node" />\n// a note goes\n/** stays\n// in a block\n */\nexport {}\n  // goes\n// @ts-ignore\nexport type A = 1; // stays\n',
  'lib/operators.js': 'function sum(a, b) { return a + +b; }\nconst re = /a b/;\n',
  'lib/indent.js': 'function f() {\r\n  if (false) {\n  }\n  /*! keep\n    legal */\n  return `a\n    b`\n}\n',
  'lib/directive.js': '// @ts-expect-error\n\n  f();\n',
  'lib/gaps.js': 'function f() {\r\n \r\n  return   \n\n  1\n}\n\nconst x = f()\n',
  'lib/a.js': '/* a */\nexports.a = 1;\n',
};
const tree = (name, files) => {
  const dir = path.join(tmp, name);
  for (const [f, text] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), text); }
  return dir;
};
const out = path.join(tmp, 'out');
const small = tree('small', FILES);
{
  const r = packRelease(out, { root: small });
  const dir = unpack(r.file, path.join(tmp, 'small-unpacked'));
  assert.deepStrictEqual(filesOf(dir), Object.keys(FILES).sort());
  assert.strictEqual(fs.readFileSync(path.join(dir, 'index.js'), 'utf8'), 'module.exports=require("./lib/a");\n');
  assert.strictEqual(fs.readFileSync(path.join(dir, 'index.d.ts'), 'utf8'), FILES['index.d.ts'].replace('// a note goes\n', '').replace('  // goes\n', ''));
  assert.strictEqual(fs.readFileSync(path.join(dir, 'lib/operators.js'), 'utf8'),
    'function sum(a,b){return a+ +b;}\nconst re= /a b/;\n');
  assert.strictEqual(fs.readFileSync(path.join(dir, 'lib/indent.js'), 'utf8'),
    'function f(){\r\nif(false){\n }\n  /*! keep\n    legal */\n  return `a\n    b`\n}\n')
  assert.strictEqual(fs.readFileSync(path.join(dir, 'lib/gaps.js'), 'utf8'),
    'function f(){\r\nreturn\n1\n}\nconst x=f()\n');
  assert.strictEqual(fs.readFileSync(path.join(dir, 'lib/directive.js'), 'utf8'), FILES['lib/directive.js']);
  const pkg = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'));
  assert.deepStrictEqual(Object.keys(pkg), ['name', 'version', 'main', 'exports', 'license'], 'package.json without what only the repository uses');
  for (const [f, text] of Object.entries(FILES)) assert.strictEqual(fs.readFileSync(path.join(small, f), 'utf8'), text, `${f} in the tree is as it was`);
  assert.deepStrictEqual(filesOf(small), Object.keys(FILES).sort(), 'and nothing was left beside it');
}
// What npm runs in a user's install stays, and nothing else of `scripts`. npm 10
// runs `prepare` for a pack even with --ignore-scripts, so it is a real command.
{
  const scripts = { preinstall: 'a', test: 'b', install: 'c', postinstall: 'd', prepare: 'node --version' };
  const root = tree('hooks', { ...FILES, 'package.json': JSON.stringify({ ...JSON.parse(FILES['package.json']), scripts }) });
  const dir = unpack(packRelease(out, { root }).file, path.join(tmp, 'hooks-unpacked'));
  assert.deepStrictEqual(JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')).scripts, { preinstall: 'a', install: 'c', postinstall: 'd' });
}
const edit = (f, g) => (dir) => fs.writeFileSync(path.join(dir, f), g(fs.readFileSync(path.join(dir, f), 'utf8')));
const broken = (f, text) => tree(`broken-${f.replace(/\W/g, '-')}`, { ...FILES, [f]: text });
const field = (g) => edit('package.json', (t) => { const p = JSON.parse(t); return JSON.stringify(g(p) || p); });
const named = JSON.stringify({ ...JSON.parse(FILES['package.json']), exports: { '.': './index.js', './b': './lib/b.js' } });
for (const [what, opts, message] of [
  ['a file that does not parse', { root: broken('lib/a.js', '// a\nlet = = 1\n') }, /lib\/a\.js: .*Unexpected token/],
  ['a file package.json names and the tree lacks', { root: broken('package.json', named) }, /package\.json names lib\/b\.js/],
  ['a file lost', { root: small, change: (d) => fs.rmSync(path.join(d, 'lib/a.js')) }, /lib\/a\.js is missing/],
  ['a file more', { root: small, change: (d) => fs.writeFileSync(path.join(d, 'lib/b.js'), 'f()\n') }, /lib\/b\.js was not packed from the tree/],
  ['a package.json field changed', { root: small, change: field((p) => { p.license = 'X'; }) }, /package\.json: license differs/],
  ['a package.json condition moved', { root: small, change: field((p) => { p.exports['.'] = { default: './index.js', import: './index.js' }; }) }, /package\.json: exports differs/],
  ['a package.json field lost', { root: small, change: field((p) => { delete p.license; }) }, /package\.json: license differs/],
  ['a package.json field more', { root: small, change: field((p) => { p.bundledDependencies = []; }) }, /package\.json: bundledDependencies differs/],
  ['package.json fields in another order', { root: small, change: field((p) => ({ version: p.version, ...p })) }, /package\.json: its fields are in another order/],
  ['the scripts back in package.json', { root: small, change: field((p) => { p.scripts = { test: 'node test.js' }; }) }, /package\.json: scripts differs/],
  ['the development dependencies back', { root: small, change: field((p) => { p.devDependencies = { q: '1.0.0' }; }) }, /package\.json: devDependencies differs/],
  ['another declaration', { root: small, change: edit('index.d.ts', (t) => t.replace('export {}\n', '')) }, /index\.d\.ts: a line is gone or differs/],
  ['a declaration more', { root: small, change: edit('index.d.ts', (t) => t + '\nexport {}') }, /index\.d\.ts: a line was added/],
  ['a line of a block comment lost', { root: small, change: edit('index.d.ts', (t) => t.replace('// in a block\n', '')) }, /index\.d\.ts: a block comment differs/],
  ['a directive lost', { root: small, change: edit('index.d.ts', (t) => t.replace('// @ts-ignore\n', '')) }, /index\.d\.ts: a line is gone or differs/],
  ['other code', { root: small, change: edit('lib/a.js', (t) => t.replace('1', '2')) }, /lib\/a\.js: token \d+ differs/],
  ['code that no longer parses', { root: small, change: edit('lib/a.js', (t) => t + '(') }, /lib\/a\.js: does not parse without its comments/],
]) {
  fs.mkdirSync(out, { recursive: true });
  fs.writeFileSync(path.join(out, 'p-1.0.0.tgz'), 'from an earlier run');
  assert.throws(() => packRelease(out, opts), message, what);
  assert.deepStrictEqual(fs.readdirSync(out), [], `${what}: no tarball, not even an earlier one, is left`);
}
{
  const r = spawnSync(process.execPath, [path.join(root, 'scripts/pack-release.js')], { encoding: 'utf8' });
  assert.strictEqual(r.status, 1, 'no --out: exit 1');
}

// ---- the package: two runs, byte for byte, and a second opinion
const one = packRelease(path.join(tmp, 'one')), two = packRelease(path.join(tmp, 'two'));
assert.ok(fs.readFileSync(one.file).equals(fs.readFileSync(two.file)), 'two runs write the same bytes');
const dir = unpack(one.file, path.join(tmp, 'one-unpacked'));
{
  const src = require('../package.json'), { scripts, devDependencies, files, ...rest } = src;
  assert.ok(scripts && devDependencies && files, 'the repository keeps the fields');
  for (const s of ['preinstall', 'install', 'postinstall']) assert.strictEqual(scripts[s], undefined, `an install of the package runs no ${s}`);
  assert.strictEqual(JSON.stringify(JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'))), JSON.stringify(rest), 'and the tarball has the others as they are');
}
// The order emitter reads functions from the packed source by column.
// A nested closing brace at column zero can truncate a generated module.
{
  const { Validator } = require(path.join(dir, 'index.js'));
  const { toStandaloneModule } = require(path.join(dir, 'aot.js'));
  const validator = new Validator({
    $defs: { item: { type: 'object', properties: { z: { type: 'number' }, a: { type: 'string' } } } },
    properties: { child: { $ref: '#/$defs/item' } },
  });
  const file = path.join(tmp, 'ordered.cjs');
  fs.writeFileSync(file, toStandaloneModule(validator, { format: 'cjs', order: true }));
  const data = { child: { a: false, z: null } };
  const paths = (v) => v.validate(data).errors.map((e) => e.instancePath);
  assert.deepStrictEqual(paths(validator), ['/child/z', '/child/a']);
  assert.deepStrictEqual(paths(require(file)), paths(validator));
}
// esbuild, which shares no parser with the script, prints the same minified
// text for each file with and without its comments.
let esbuild = null;
try { esbuild = require('esbuild'); } catch { console.log('skip: esbuild is not installed; its comparison was not run'); }
let compared = 0;
if (esbuild) {
  const min = (d, f) => esbuild.transformSync(fs.readFileSync(path.join(d, f), 'utf8'), { minify: true, loader: 'js' }).code;
  for (const f of filesOf(dir)) if (CODE.test(f)) { compared++; assert.strictEqual(min(dir, f), min(root, f), `${f}: esbuild prints another program`); }
  assert.ok(compared > 0);
}

// ---- what an import reads: Bun keeps the transpiled text of a file from 4,096
// bytes up, and a file of some size below that is transpiled at every start
{
  const dir = unpack(one.file, path.join(tmp, 'import'));
  const read = "require('./index.js'); console.log(JSON.stringify(Object.keys(require.cache)))";
  const r = spawnSync(process.execPath, ['-e', read], { cwd: dir, encoding: 'utf8' });
  assert.strictEqual(r.status, 0, r.stderr);
  const files = JSON.parse(r.stdout);
  assert.ok(files.length > 3, 'the import reads the core and its helpers');
  for (const f of files) {
    const { size } = fs.statSync(f);
    assert.ok(size < 1000 || size >= 4096, `${path.basename(f)} is ${size} bytes: list it in FILL (scripts/pack-release.js)`);
  }
}

// ---- the ways out: a checkout is not published, and both workflows pack alike
{
  const pkg = require('../package.json');
  assert.strictEqual(pkg.scripts.prepublishOnly, 'node scripts/refuse-publish.js');
  for (const s of ['prepack', 'prepare', 'postpack']) assert.strictEqual(pkg.scripts[s], undefined, `npm pack runs no ${s}`);
  const r = spawnSync(process.execPath, [path.join(root, 'scripts/refuse-publish.js')], { encoding: 'utf8' });
  assert.strictEqual(r.status, 1);
  assert.ok(r.stderr.includes(`npm run pack:release`) && r.stderr.includes(`npm publish ./release/ata-validator-${pkg.version}.tgz`), 'the refusal names the command');

  const read = (f) => fs.readFileSync(path.join(root, '.github/workflows', f), 'utf8').replace(/^\s*#.*$/gm, '');
  const publish = read('prebuild.yml'), assets = read('release-assets.yml');
  const npm = (t) => [...t.matchAll(/npm install -g npm@(\S+)/g)].map((m) => m[1]);
  assert.strictEqual(npm(publish).length, 1);
  assert.deepStrictEqual(npm(assets), npm(publish), 'one npm version packs in both workflows');
  const job = publish.slice(publish.indexOf('\n  publish:'));
  const node = (t) => [...t.matchAll(/node-version: (\S+)/g)].map((m) => m[1]);
  assert.deepStrictEqual(node(assets), node(job), 'and one Node version');
  assert.ok(/npm run pack:release/.test(job) && /node scripts\/pack-release\.js --out/.test(assets), 'both run the script');
  for (const t of [publish, assets]) assert.ok(!/npm pack\b/.test(t), 'and neither packs on its own');
  // The core's publish names the tarball; the native packages are directories.
  const bare = job.split('\n').filter((l) => /npm publish/.test(l) && !/cd "?(?:\$dir|native-meta)/.test(l));
  assert.deepStrictEqual(bare.map((l) => l.trim()), ['npm publish "./release/ata-validator-$VERSION.tgz" --tag "$TAG"']);
}
console.log(`ok: the release tarball is the packed tree without its comments (${one.files} files, ${one.plainSize} to ${one.size} bytes), the same bytes twice${compared ? `, the same program to esbuild in ${compared} files` : ''}`);
