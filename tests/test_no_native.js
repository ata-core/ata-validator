'use strict';

// Simulates an environment without the native addon (Cloudflare Workers,
// browser, Bun without N-API). The fix landed for issue #22 keeps the invalid
// path on a pure-JS branch instead of calling an addon that is not there.
//
// From 2.0 this is also a default install: nothing installs the engine until
// a user adds @ata-validator/native. The test runs in a fresh Node process
// with every place the loader looks blocked (the opt-in package, the
// platform packages, a local build), without ATA_NO_NATIVE, so the loader's
// own lookup runs and finds nothing, as it does after `npm install
// ata-validator`.

const { spawnSync } = require('child_process');
const path = require('path');

const child = `
  const Module = require('module');
  const orig = Module._resolveFilename;
  Module._resolveFilename = function(id, ...rest) {
    if (id.startsWith('@ata-validator/native') || id.endsWith('ata.node')) {
      const e = new Error('Cannot find module ' + id); e.code = 'MODULE_NOT_FOUND'; throw e;
    }
    return orig.call(this, id, ...rest);
  };
  const warnings = [];
  process.on('warning', (w) => warnings.push(String(w.message)));
  const { Validator, validate } = require(${JSON.stringify(path.join(__dirname, '..', 'index.js'))});

  let passed = 0, failed = 0;
  function assert(cond, msg) {
    if (cond) passed++;
    else { console.log('  FAIL ' + msg); failed++; }
  }

  console.log('\\nata no-native (Workers-style) tests\\n');

  // --- Reporter's schema from issue #22 ---
  const schema = {
    type: 'object',
    required: ['basics'],
    properties: {
      basics: {
        type: 'object',
        required: ['name'],
        properties: { name: { type: 'string', minLength: 1 } }
      }
    }
  };

  // valid
  const r1 = validate(schema, { basics: { name: 'Wind' } });
  assert(r1.valid === true, 'valid input → valid:true (got ' + JSON.stringify(r1) + ')');

  // invalid — missing nested required
  let r2;
  try { r2 = validate(schema, { basics: {} }); }
  catch (e) {
    console.log('  FAIL invalid input threw: ' + e.message);
    failed++;
  }
  if (r2) {
    assert(r2.valid === false, 'invalid input → valid:false');
    assert(Array.isArray(r2.errors) && r2.errors.length > 0, 'invalid input has at least one error');
    assert(typeof r2.errors[0].message === 'string', 'error has a message');
  }

  // invalid — missing top-level required
  let r3;
  try { r3 = validate(schema, {}); }
  catch (e) {
    console.log('  FAIL empty input threw: ' + e.message);
    failed++;
  }
  if (r3) {
    assert(r3.valid === false, 'empty input → valid:false');
    assert(Array.isArray(r3.errors) && r3.errors.length > 0, 'empty input has at least one error');
  }

  // --- Validator class direct ---
  const v = new Validator({ type: 'string', minLength: 3 });
  const r4 = v.validate('abc');
  assert(r4.valid === true, 'Validator class valid path');
  const r5 = v.validate('a');
  assert(r5.valid === false, 'Validator class invalid path');
  assert(Array.isArray(r5.errors) && r5.errors.length > 0, 'Validator class invalid has errors');

  // No engine was found, and finding none is silent.
  assert(require(${JSON.stringify(path.join(__dirname, '..', 'lib', 'native-load.js'))})() === null, 'the loader finds no engine');
  // The buffer methods answer through the JS engine.
  const vb = new Validator({ type: 'object', required: ['a'], properties: { a: { type: 'integer' } } });
  assert(vb.isValid(Buffer.from('{"a":1}')) === true, 'isValid(buffer) valid without the engine');
  assert(vb.isValid(Buffer.from('{"a":"x"}')) === false, 'isValid(buffer) invalid without the engine');
  assert(vb.countValid(Buffer.from(['{"a":1}', '{"a":2}', '{}'].join(String.fromCharCode(10)))) === 2, 'countValid without the engine');

  setImmediate(() => {
    assert(!warnings.some((w) => /native engine/.test(w)), 'no warning about a native engine: ' + warnings.join(' | '));
    console.log('  PASS ' + passed + ' / FAIL ' + failed);
    if (failed > 0) process.exit(1);
  });
`;

const env = { ...process.env };
delete env.ATA_NO_NATIVE;
const result = spawnSync(process.execPath, ['-e', child], {
  stdio: 'inherit',
  env,
});
process.exit(result.status === null ? 1 : result.status);
