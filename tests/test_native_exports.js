'use strict';

// The addon exports what Node looks up and nothing else. macOS joins the weak
// symbols two images export under one name, so with an addon of another ata
// version loaded first in the process (two versions in one node_modules tree)
// this one ran the other's CompiledSchema, and its answers were that
// version's.

const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const file = path.join(__dirname, '..', 'build', 'Release', 'ata.node');
if (process.platform !== 'darwin' || !fs.existsSync(file)) {
  console.log('skipped: reads a macOS addon built in this tree');
  process.exit(0);
}
const r = spawnSync('nm', ['-gU', file], { encoding: 'utf8', maxBuffer: 1 << 26 });
if (r.error || r.status !== 0) {
  console.log('skipped: nm is not available');
  process.exit(0);
}
const names = r.stdout.trim().split('\n').map((l) => l.split(' ').pop()).sort();
assert.deepStrictEqual(names, ['_napi_register_module_v1', '_node_api_module_get_api_version_v1']);
console.log(`ok: the addon exports ${names.length} symbols, the two Node looks up`);
