'use strict';

// Assemble the @ata-validator/native package: no binary, a resolver
// (scripts/native-meta/index.js) and the seven platform packages as optional
// dependencies at exactly this version. Called by the publish job of
// .github/workflows/prebuild.yml from the checkout; the CLI is the contract.
//
//   node scripts/make-native-meta.js --out <dir>
//
// Writes the package into <dir> itself.

const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const { targets } = require('./native-meta/index.js');

function arg(name) {
  const i = process.argv.indexOf(name);
  if (i === -1 || !process.argv[i + 1]) throw new Error(`missing ${name}`);
  return process.argv[i + 1];
}

const out = arg('--out');
const core = require(path.join(root, 'package.json'));
const version = core.version;

const optionalDependencies = {};
for (const t of targets) optionalDependencies[`@ata-validator/native-${t}`] = version;

const pkg = {
  name: '@ata-validator/native',
  version,
  description: 'The native engine of ata-validator for the platform it is installed on. Install it next to ata-validator of the same version to use the engine.',
  main: 'index.js',
  files: ['index.js'],
  license: core.license,
  repository: core.repository,
  homepage: core.homepage,
  engines: core.engines,
  optionalDependencies,
};

fs.mkdirSync(out, { recursive: true });
fs.copyFileSync(path.join(__dirname, 'native-meta', 'index.js'), path.join(out, 'index.js'));
fs.copyFileSync(path.join(root, 'LICENSE'), path.join(out, 'LICENSE'));
fs.writeFileSync(path.join(out, 'package.json'), JSON.stringify(pkg, null, 2) + '\n');
fs.writeFileSync(path.join(out, 'README.md'), [
  '# @ata-validator/native',
  '',
  'The native engine of [ata-validator](https://github.com/ata-core/ata-validator), as an opt-in.',
  '',
  '```bash',
  `npm install ata-validator@${version} @ata-validator/native@${version}`,
  '```',
  '',
  'This package holds no binary. It depends on one package per platform',
  `(${targets.join(', ')}) as optional dependencies, and the package manager installs the one that`,
  'fits. ata-validator loads it when the versions match and uses its JavaScript engine otherwise.',
  '',
].join('\n'));
console.log(`assembled ${pkg.name}@${version} at ${out}`);
