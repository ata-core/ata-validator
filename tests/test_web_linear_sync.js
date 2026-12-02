'use strict';
// lib/core/web-linear.mjs is the linear-pattern test of lib/interpreter-core.js
// as an ES module, for the web engine (lib/core/web.mjs); it may not drift.
const assert = require('assert');
const fs = require('fs');
const { render, file } = require('../scripts/gen-web-linear.js');
assert.strictEqual(fs.readFileSync(file, 'utf8'), render(), 'lib/core/web-linear.mjs differs from lib/interpreter-core.js; run node scripts/gen-web-linear.js');
console.log('ok: lib/core/web-linear.mjs matches lib/interpreter-core.js');
