'use strict';
// lib/core/table/table.mjs is generated; it may not drift from its source.
const assert = require('assert');
const path = require('path');
const { spawnSync } = require('child_process');
for (const g of ['gen-table-core.mjs']) {
  const r = spawnSync(process.execPath, [path.join(__dirname, '../scripts', g), '--check'], { encoding: 'utf8' });
  assert.strictEqual(r.status, 0, `run node scripts/${g}\n${r.stderr}`);
}
console.log('ok: lib/core/table/table.mjs matches its source');
