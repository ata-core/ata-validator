'use strict';

// Guard against drift: `lib/version.js` is the runtime version string used by
// `version()` so the browser bundle never has to require package.json. If a
// release bumps package.json without bumping lib/version.js (or vice versa),
// catch it here instead of shipping a wrong version number.

const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const pkg = require(path.join(__dirname, '..', 'package.json'));
const libVersion = require(path.join(__dirname, '..', 'lib', 'version'));

assert.strictEqual(
  libVersion,
  pkg.version,
  `lib/version.js (${libVersion}) is out of sync with package.json (${pkg.version}). Update lib/version.js to match.`,
);

// The native addon reports ATA_VERSION from include/ata.h and version()
// prefers the native answer, so a stale header ships a wrong version number
// to every prebuild user (1.0.0 shipped reporting 0.10.4 this way). The
// header must carry the same version, and both spellings inside it must
// agree: the ATA_VERSION define and the VERSION_MAJOR/MINOR/REVISION triple.
const header = fs.readFileSync(path.join(__dirname, '..', 'include', 'ata.h'), 'utf8');
const define = header.match(/#define ATA_VERSION "([^"]+)"/);
assert.ok(define, 'include/ata.h: ATA_VERSION define not found');
assert.strictEqual(
  define[1],
  pkg.version,
  `include/ata.h ATA_VERSION (${define[1]}) is out of sync with package.json (${pkg.version}). Update the define and the VERSION_* constants.`,
);

const triple = ['MAJOR', 'MINOR', 'REVISION'].map((part) => {
  const m = header.match(new RegExp(`VERSION_${part} = (\\d+)`));
  assert.ok(m, `include/ata.h: VERSION_${part} constant not found`);
  return m[1];
}).join('.');
// The triple has no room for a prerelease suffix (2.0.0-rc.0): it carries
// the release the prerelease leads to, and the define carries the whole name.
assert.strictEqual(
  triple,
  pkg.version.replace(/-.*$/, ''),
  `include/ata.h VERSION_* constants (${triple}) are out of sync with package.json (${pkg.version}).`,
);

// The lockfile is what CI and the publish install from (npm ci); a bump that
// leaves it behind pins the previous natives.
{
  const lock = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'package-lock.json'), 'utf8'));
  assert.strictEqual(lock.version, pkg.version, `package-lock.json version (${lock.version}) is out of sync with package.json (${pkg.version}); run npm install --package-lock-only`);
  for (const [name, entry] of Object.entries(lock.packages)) {
    if (!name.includes('@ata-validator/native-')) continue;
    assert.strictEqual(entry.version, pkg.version, `${name} in package-lock.json is ${entry.version}, package.json is ${pkg.version}; run npm install --package-lock-only`);
  }
}

// The JSR package (jsr/) re-exports the npm package of the same version: its
// own version and the `npm:ata-validator@<version>` specifiers it carries
// must follow every bump, or JSR users get an older engine under a newer
// number.
const jsrDir = path.join(__dirname, '..', 'jsr');
const jsr = JSON.parse(fs.readFileSync(path.join(jsrDir, 'jsr.json'), 'utf8'));
assert.strictEqual(jsr.version, pkg.version, `jsr/jsr.json (${jsr.version}) is out of sync with package.json (${pkg.version}).`);
// Every module the JSR package exports.
for (const f of Object.values(jsr.exports).map((e) => e.replace(/^\.\//, ''))) {
  const specs = fs.readFileSync(path.join(jsrDir, f), 'utf8').match(/npm:ata-validator@([^/"']+)/g) || [];
  assert.ok(specs.length > 0, `jsr/${f} carries no npm:ata-validator specifier`);
  for (const sp of specs) assert.strictEqual(sp, `npm:ata-validator@${pkg.version}`, `jsr/${f} pins ${sp}, package.json is ${pkg.version}`);
}

console.log(`ok: lib/version.js, include/ata.h and jsr/ match package.json (${pkg.version})`);
