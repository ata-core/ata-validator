'use strict';

// The native engine is an opt-in from 2.0: ata-validator depends on no
// native package, and `npm install @ata-validator/native` adds one. The
// loader looks for the opt-in package first, then for a platform package
// installed directly, then for a local build. This test builds those three
// in stub directories, away from this checkout's node_modules, and checks
// which one wins, that a mismatched version is passed over on every one,
// and that the generated opt-in package resolves its platform package.

const assert = require('node:assert');
const { execFileSync, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const root = path.join(__dirname, '..');
const VERSION = require('../package.json').version;
const { nativePackageName } = require('../lib/native-load.js');
const meta = require('../scripts/native-meta/index.js');

// The resolver in the opt-in package and the loader name the same packages.
for (const platform of ['darwin', 'linux', 'win32', 'freebsd']) {
  for (const arch of ['x64', 'arm64', 'ia32']) {
    for (const musl of [false, true]) {
      assert.strictEqual(meta.packageName(platform, arch, musl), nativePackageName(platform, arch, musl), `${platform} ${arch} musl=${musl}`);
    }
  }
}
assert.deepStrictEqual(meta.candidates('linux', 'x64', false), ['@ata-validator/native-linux-x64-gnu', '@ata-validator/native-linux-x64-musl']);
assert.deepStrictEqual(meta.candidates('darwin', 'arm64', false), ['@ata-validator/native-darwin-arm64']);
assert.deepStrictEqual(meta.candidates('freebsd', 'x64', false), []);

// The generated package: no binary, the seven platform packages at exactly
// this version, no os or cpu so it installs everywhere.
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ata-native-meta-'));
const metaDir = path.join(tmp, 'meta-out');
execFileSync(process.execPath, [path.join(root, 'scripts', 'make-native-meta.js'), '--out', metaDir]);
const metaPkg = JSON.parse(fs.readFileSync(path.join(metaDir, 'package.json'), 'utf8'));
assert.strictEqual(metaPkg.name, '@ata-validator/native');
assert.strictEqual(metaPkg.version, VERSION);
assert.strictEqual(metaPkg.os, undefined);
assert.strictEqual(metaPkg.cpu, undefined);
assert.strictEqual(metaPkg.libc, undefined);
assert.strictEqual(metaPkg.dependencies, undefined);
assert.strictEqual(metaPkg.scripts, undefined);
assert.deepStrictEqual(Object.keys(metaPkg.optionalDependencies).sort(), meta.targets.map((t) => `@ata-validator/native-${t}`).sort());
for (const [name, ver] of Object.entries(metaPkg.optionalDependencies)) assert.strictEqual(ver, VERSION, `${name} pinned at ${ver}`);
assert.deepStrictEqual(fs.readdirSync(metaDir).sort(), ['LICENSE', 'README.md', 'index.js', 'package.json']);
assert.strictEqual(fs.readFileSync(path.join(metaDir, 'index.js'), 'utf8'), fs.readFileSync(path.join(root, 'scripts', 'native-meta', 'index.js'), 'utf8'));

// A stub package tree: lib/ holds the loader and what it requires, the
// packages sit in its own node_modules, and build/Release/ata.node is a JSON
// file the child reads through a stand-in for the .node loader.
const platformName = nativePackageName(process.platform, process.arch, false);

function tree(label, { metaStub, realMeta, direct, nested, local }) {
  const dir = path.join(tmp, label);
  fs.mkdirSync(path.join(dir, 'lib'), { recursive: true });
  for (const f of ['native-load.js', 'env.js', 'version.js', 'native-slot.js']) {
    fs.copyFileSync(path.join(root, 'lib', f), path.join(dir, 'lib', f));
  }
  const scope = path.join(dir, 'node_modules', '@ata-validator');
  if (metaStub) {
    fs.mkdirSync(path.join(scope, 'native'), { recursive: true });
    fs.writeFileSync(path.join(scope, 'native', 'package.json'), JSON.stringify({ name: '@ata-validator/native', version: VERSION, main: 'index.js' }));
    fs.writeFileSync(path.join(scope, 'native', 'index.js'),
      `module.exports = { load: () => ({ name: 'stub-platform', binding: { from: 'meta', version: () => ${JSON.stringify(metaStub)} } }) };\n`);
  }
  if (realMeta) fs.cpSync(metaDir, path.join(scope, 'native'), { recursive: true });
  if (direct && platformName) {
    // nested: only the opt-in package can resolve it, as under pnpm.
    const base = nested ? path.join(scope, 'native', 'node_modules') : path.join(dir, 'node_modules');
    const d = path.join(base, ...platformName.split('/'));
    fs.mkdirSync(d, { recursive: true });
    fs.writeFileSync(path.join(d, 'package.json'), JSON.stringify({ name: platformName, version: VERSION, main: 'index.js' }));
    fs.writeFileSync(path.join(d, 'index.js'), `module.exports = { from: 'direct', version: () => ${JSON.stringify(direct)} };\n`);
  }
  if (local) {
    fs.mkdirSync(path.join(dir, 'build', 'Release'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'build', 'Release', 'ata.node'), JSON.stringify({ from: 'local', v: local }));
  }
  return dir;
}

function run(dir) {
  const loader = path.join(dir, 'lib', 'native-load.js');
  const env = { ...process.env };
  delete env.ATA_NO_NATIVE;
  delete env.NODE_PATH;
  const r = spawnSync(process.execPath, ['-e', `
    const fs = require('fs');
    require.extensions['.node'] = (m, f) => {
      const j = JSON.parse(fs.readFileSync(f, 'utf8'));
      m.exports = { from: j.from, version: () => j.v };
    };
    const warnings = [];
    process.emitWarning = (w) => warnings.push(String(w));
    const b = require(${JSON.stringify(loader)})();
    console.log(JSON.stringify({ from: b ? b.from : null, warnings }));
  `], { cwd: dir, env, encoding: 'utf8' });
  assert.strictEqual(r.status, 0, r.stderr);
  return JSON.parse(r.stdout.trim().split('\n').pop());
}

if (platformName) {
  // All three present: the opt-in package wins.
  assert.strictEqual(run(tree('all', { metaStub: VERSION, direct: VERSION, local: VERSION })).from, 'meta');
  // No opt-in package: the platform package installed directly.
  assert.strictEqual(run(tree('direct', { direct: VERSION, local: VERSION })).from, 'direct');
  // Neither: the local build.
  assert.strictEqual(run(tree('local', { local: VERSION })).from, 'local');
  // Nothing: no engine and no warning, as on a default install.
  const none = run(tree('none', {}));
  assert.strictEqual(none.from, null);
  assert.deepStrictEqual(none.warnings, []);

  // A version that is not the package's own is refused on each lookup, with
  // a warning, and the next one is tried.
  const m1 = run(tree('meta-old', { metaStub: '0.0.1-old', direct: VERSION }));
  assert.strictEqual(m1.from, 'direct');
  assert.ok(m1.warnings.some((w) => w.includes('0.0.1-old') && w.includes('@ata-validator/native')), m1.warnings.join('\n'));
  const m2 = run(tree('direct-old', { direct: '0.0.1-old', local: VERSION }));
  assert.strictEqual(m2.from, 'local');
  assert.ok(m2.warnings.some((w) => w.includes('0.0.1-old')), m2.warnings.join('\n'));
  const m3 = run(tree('local-old', { local: '0.0.1-old' }));
  assert.strictEqual(m3.from, null);
  assert.ok(m3.warnings.some((w) => w.includes('0.0.1-old') && w.includes('local build')), m3.warnings.join('\n'));

  // The generated opt-in package finds the platform package beside it, and
  // one only it can resolve (its own node_modules, as pnpm lays it out).
  assert.strictEqual(run(tree('real-meta', { realMeta: true, direct: VERSION })).from, 'direct');
  assert.strictEqual(run(tree('real-meta-nested', { realMeta: true, direct: VERSION, nested: true })).from, 'direct');
  assert.strictEqual(run(tree('nested-alone', { direct: VERSION, nested: true })).from, null);
}

// The generated resolver on its own: it says what it looked for when
// nothing is installed, and it never throws.
{
  const dir = path.join(tmp, 'resolver-alone', 'node_modules', '@ata-validator', 'native');
  fs.cpSync(metaDir, dir, { recursive: true });
  const r = spawnSync(process.execPath, ['-e', `
    const m = require(${JSON.stringify(dir)});
    console.log(JSON.stringify({ load: m.load(), resolve: m.resolve() }));
  `], { cwd: path.dirname(dir), encoding: 'utf8', env: { ...process.env, NODE_PATH: '' } });
  assert.strictEqual(r.status, 0, r.stderr);
  const out = JSON.parse(r.stdout);
  assert.strictEqual(out.load.binding, null);
  assert.strictEqual(out.resolve.path, null);
  assert.match(out.load.reason, platformName ? /is installed/ : /no prebuilt engine exists/);
  assert.match(out.resolve.reason, new RegExp(`${process.platform}-${process.arch}`));
}

fs.rmSync(tmp, { recursive: true, force: true });
console.log('ok: native opt-in package and the loader\'s three lookups');
