'use strict';
// lib/rejection-core.js and lib/rejection-order.js are the rejections of lib/rejections.js without the
// enrichment (between its rejection-core markers), for the 2.0 Validator; they
// must not drift.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { render, LIB } = require('../scripts/gen-rejection-core.js');
for (const [name, text] of Object.entries(render())) assert.strictEqual(fs.readFileSync(path.join(LIB, name), 'utf8'), text, `lib/${name} differs from lib/rejections.js; run node scripts/gen-rejection-core.js`);
console.log('ok: lib/rejection-core.js and lib/rejection-order.js match lib/rejections.js');
