'use strict';
// lib/error-code-table.js is what scripts/gen-error-code-table.js writes from
// lib/error-codes.js, and answers every lookup as codeFor of that file does.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { CODES, codeFor } = require('../lib/error-codes');
const table = require('../lib/error-code-table');
const { render } = require('../scripts/gen-error-code-table');

assert.strictEqual(fs.readFileSync(path.join(__dirname, '..', 'lib', 'error-code-table.js'), 'utf8'), render(), 'lib/error-code-table.js is stale: node scripts/gen-error-code-table.js');
const keywords = new Set(['nope', 'format', 'constructor', '__proto__', 'toString']);
const formats = new Set([undefined, '', 'zzz', 'constructor', '__proto__']);
for (const c of Object.keys(CODES)) { keywords.add(CODES[c].keyword); if (CODES[c].format) formats.add(CODES[c].format); }
let n = 0;
for (const k of keywords) for (const f of formats) { assert.strictEqual(table.codeFor(k, f), codeFor(k, f), `codeFor(${k}, ${f})`); n++; }
assert.ok(n > 300, 'lookups compared: ' + n);
console.log(`ok: ${n} lookups of the packed code table answer as lib/error-codes.js`);
