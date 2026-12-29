'use strict';

// @ata-validator/native: the native engine of ata-validator, for whichever
// platform this process runs on. This package holds no binary. It depends
// on the seven @ata-validator/native-<platform> packages as optional
// dependencies, the package manager installs the one whose os, cpu and libc
// fit, and this file finds it. ata-validator looks for this package first.
//
//   const native = require('@ata-validator/native');
//   native.load()  -> { name, binding } or { name: null, binding: null, reason }
//   native.resolve() -> { name, path } or { name: null, path: null, reason }
//
// Neither throws. `reason` says in words why no engine was found.

const TARGETS = [
  'darwin-arm64', 'darwin-x64',
  'linux-x64-gnu', 'linux-arm64-gnu', 'linux-x64-musl', 'linux-arm64-musl',
  'win32-x64',
];

function packageName(platform, arch, isMusl) {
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

// The package for this platform first, then on Linux the other libc, in
// case the detection misread the system.
function candidates(platform = process.platform, arch = process.arch, isMusl) {
  if (isMusl === undefined) isMusl = platform === 'linux' ? detectMusl() : false;
  const out = [];
  const primary = packageName(platform, arch, isMusl);
  if (primary) out.push(primary);
  if (platform === 'linux') {
    const alt = packageName(platform, arch, !isMusl);
    if (alt) out.push(alt);
  }
  return out;
}

function noneReason(names) {
  const where = `${process.platform}-${process.arch}`;
  if (names.length === 0) {
    return `no prebuilt engine exists for ${where}; prebuilds exist for ${TARGETS.join(', ')}`;
  }
  return `no engine package for ${where} is installed (looked for ${names.join(', ')}); ` +
    'it may have been skipped as an optional dependency, reinstall @ata-validator/native';
}

// The require is of a computed name: at most one of the seven packages is
// installed, and a literal require of the others would stop a bundler.
function resolve() {
  const names = candidates();
  for (const name of names) {
    try {
      return { name, path: require.resolve(name) };
    } catch {
      // not installed; keep going
    }
  }
  return { name: null, path: null, reason: noneReason(names) };
}

function load() {
  const names = candidates();
  const failures = [];
  for (const name of names) {
    let path;
    try {
      path = require.resolve(name);
    } catch {
      continue;
    }
    try {
      return { name, binding: require(path) };
    } catch (e) {
      failures.push(`${name} is installed but did not load: ${e && e.message}`);
    }
  }
  return { name: null, binding: null, reason: failures.length ? failures.join('; ') : noneReason(names) };
}

module.exports = { load, resolve, candidates, packageName, targets: TARGETS.slice() };
