'use strict';
// lib/core/pre.js is the schema rewrite and the document map of
// lib/validator-full.js, for the features of the web entry
// (lib/core/table/entry.mjs); it may not drift.
const assert = require('assert');
const fs = require('fs');
const { render, file } = require('../scripts/gen-web-pre.js');
assert.strictEqual(fs.readFileSync(file, 'utf8'), render(), 'lib/core/pre.js differs from lib/validator-full.js; run node scripts/gen-web-pre.js');
console.log('ok: lib/core/pre.js matches lib/validator-full.js');
