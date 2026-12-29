'use strict';
const { env } = require('./env');

// Locate the optional native engine. Nothing installs it by default; a user
// opts in with `npm install @ata-validator/native`. Resolution order:
//   1. ATA_NO_NATIVE set        -> null (explicit pure-JS mode)
//   2. @ata-validator/native    -> the opt-in package, which finds the
//                                  platform package it depends on
//   3. @ata-validator/native-*  -> a platform package installed directly,
//                                  then on linux the other libc variant
//   4. repo-local dev build     -> contributors working from source
//   5. null                     -> JS codegen covers all core validation
// Every engine found is held to this package's version (checkVersion); a
// mismatched one is ignored with a warning and the lookup goes on.
//
// Lives in its own module so the default and browser entries stay free of
// platform probing; browser bundles swap this file for
// `native-load.browser.js` via the package.json `browser` field.

const VERSION = require('./version');

function nativePackageName(platform, arch, isMusl) {
  if (platform === 'darwin') {
    if (arch !== 'x64' && arch !== 'arm64') return null;
    return `@ata-validator/native-darwin-${arch}`;
  }
  if (platform === 'win32') return arch === 'x64' ? '@ata-validator/native-win32-x64' : null;
  if (platform === 'linux') {
    if (arch !== 'x64' && arch !== 'arm64') return null;
    return `@ata-validator/native-linux-${arch}-${isMusl ? 'musl' : 'gnu'}`;
  }
  return null;
}

function detectMusl() {
  // glibc exposes its version in the process report header; musl does not.
  try {
    const report = process.report && process.report.getReport && process.report.getReport();
    return !!report && !!report.header && !report.header.glibcVersionRuntime;
  } catch {
    return false;
  }
}

// The require of the platform package is of a computed name on purpose. A
// literal require of each of the seven packages was tried: at most one of
// them is installed on any machine, and a bundler that bundles the Node
// entry (esbuild, bun, webpack) fails to resolve the other six and stops.
// The opt-in package is absent from a default install, so it is required
// the same way. A supply-chain scanner reports a computed require as
// dynamic loading; this is what it loads, the opt-in package and the seven
// platform names, and nothing else is ever required by name here.
const META_PACKAGE = ['@ata-validator', 'native'].join('/');
let warned = false;
function checkVersion(binding, source) {
  if (!binding) return null;
  try {
    const v = typeof binding.version === 'function' ? binding.version() : null;
    if (v && v !== VERSION) {
      if (!warned) {
        warned = true;
        process.emitWarning(
          `ata-validator ${VERSION} found a native engine reporting ${v} (${source}); ` +
          'ignoring it and using the pure-JS engine. Reinstall to realign versions.',
        );
      }
      return null;
    }
  } catch {
    return null;
  }
  return binding;
}

// The addon reports numeric error codes, some without a message. The table
// for the codes and the words for those errors are registered here
// (lib/native-slot.js), so only a process that loaded an addon reads them.
module.exports = function loadNative() {
  const binding = findNative();
  if (binding) {
    const slot = require('./native-slot');
    slot.fromNative = (ordinal, format) => require('./native-codes').fromNative(ordinal, format);
    slot.word = (err) => require('./enrich-error').enrich(err, {}).message;
  }
  return binding;
};

function findNative() {
  if (env('ATA_NO_NATIVE')) return null;

  // The opt-in package. Its own resolver requires the platform package, so
  // a layout that lets only a package's dependencies resolve (pnpm) works.
  try {
    const found = require(META_PACKAGE).load();
    if (found && found.binding) {
      const binding = checkVersion(found.binding, `${found.name} through ${META_PACKAGE}`);
      if (binding) return binding;
    }
  } catch {
    // not installed; keep going
  }

  // A platform package installed directly.
  const isMusl = process.platform === 'linux' ? detectMusl() : false;
  const candidates = [];
  const primary = nativePackageName(process.platform, process.arch, isMusl);
  if (primary) candidates.push(primary);
  if (process.platform === 'linux') {
    const alt = nativePackageName(process.platform, process.arch, !isMusl);
    if (alt) candidates.push(alt);
  }

  for (const name of candidates) {
    try {
      const binding = checkVersion(require(name), name);
      if (binding) return binding;
    } catch {
      // not installed on this platform; keep going
    }
  }

  // Contributors running from a source checkout.
  try {
    // Not a literal path for the same reason: the file is absent from the
    // published package and a bundler must not try to resolve it.
    const path = require('path');
    const binding = checkVersion(
      require(path.join(__dirname, '..', 'build', 'Release', 'ata.node')),
      'local build',
    );
    if (binding) return binding;
  } catch {
    // no dev build; fall through
  }

  return null;
}

module.exports.nativePackageName = nativePackageName;
module.exports.META_PACKAGE = META_PACKAGE;
