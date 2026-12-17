'use strict';
// lib/core/table/table.mjs and lib/core/table/linear.mjs are generated; neither may drift from its source.
const assert = require('assert');
const path = require('path');
const { spawnSync } = require('child_process');
for (const g of ['gen-table-core.mjs', 'gen-table-linear.mjs']) {
  const r = spawnSync(process.execPath, [path.join(__dirname, '../scripts', g), '--check'], { encoding: 'utf8' });
  assert.strictEqual(r.status, 0, `run node scripts/${g}\n${r.stderr}`);
}
console.log('ok: lib/core/table/table.mjs and linear.mjs match their sources');
