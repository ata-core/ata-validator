'use strict';
// lib/core/web-linear.mjs is the linear-pattern test of lib/interpreter-core.js
// as an ES module, for the table core's pattern piece, and
// lib/core/regex-linear.mjs the proof of lib/regex-linear.js for its
// patternFallback piece; neither may drift.
const assert = require('assert');
const fs = require('fs');
const { render, file, renderProof, proofFile } = require('../scripts/gen-web-linear.js');
assert.strictEqual(fs.readFileSync(file, 'utf8'), render(), 'lib/core/web-linear.mjs differs from lib/interpreter-core.js; run node scripts/gen-web-linear.js');
assert.strictEqual(fs.readFileSync(proofFile, 'utf8'), renderProof(), 'lib/core/regex-linear.mjs differs from lib/regex-linear.js; run node scripts/gen-web-linear.js');
console.log('ok: lib/core/web-linear.mjs matches lib/interpreter-core.js, lib/core/regex-linear.mjs lib/regex-linear.js');
