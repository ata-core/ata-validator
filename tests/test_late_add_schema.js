'use strict';
// addSchema() after a first answer is refused, whatever the number of schemas
// the process has met. Past the sixteenth a small schema's first calls are
// answered by its interpreted twin (SmallTwin in lib/codegen-engine.js), which
// compiles nothing, and a document added after one was taken. Runs without
// ATA_NO_SMALL_TWIN, as a process of a user's does.
const assert = require('assert');
const { spawnSync } = require('child_process');
if (process.env.ATA_NO_SMALL_TWIN !== undefined) {
  const env = { ...process.env };
  delete env.ATA_NO_SMALL_TWIN;
  process.exit(spawnSync(process.execPath, [...process.execArgv, __filename], { stdio: 'inherit', env }).status === 0 ? 0 : 1);
}
const { Validator } = require('../index.js');
const LATE = { message: 'Cannot add schema after compilation: call addSchema() before validate(), isValidObject(), validateJSON() or isValidJSON()' };
const doc = { $id: 'http://x/late', type: 'string' };
// A schema of its own per validator: a cached one compiles at once. With an
// array in it, since the first isValidObject() of a flat schema is answered by
// a shortcut that compiles nothing and takes a late document.
let made = 0;
const fresh = () => { const k = 'p' + made++; return [{ type: 'object', properties: { [k]: { type: 'array', items: { type: 'string' } } }, additionalProperties: false }, { [k]: ['a'] }, { [k]: [1] }]; };
const METHODS = { validate: (v, d) => v.validate(d).valid, isValidObject: (v, d) => v.isValidObject(d), validateJSON: (v, d) => v.validateJSON(JSON.stringify(d)).valid, isValidJSON: (v, d) => v.isValidJSON(JSON.stringify(d)) };
let twins = 0;
const round = (met) => {
  for (const [name, call] of Object.entries(METHODS)) {
    for (const accepted of [true, false]) {
      const [schema, good, bad] = fresh();
      const v = new Validator(schema);
      assert.strictEqual(call(v, accepted ? good : bad), accepted);
      if (v._twin && v._twin.v === v) twins++;
      const compiled = v._initialized;
      assert.throws(() => v.addSchema(doc), LATE, `${name}(), ${accepted ? 'accepted' : 'rejected'}, after ${met} schemas`);
      // The refusal compiles nothing, and the answers go on.
      assert.strictEqual(v._initialized, compiled, 'the refusal compiled the validator');
      assert.deepStrictEqual([v.validate(good).valid, v.isValidObject(bad), v.validate(bad).valid, v.isValidObject(good)], [true, false, false, true]);
    }
  }
};
round('few');
for (let i = 0; i < 20; i++) { const [s, good] = fresh(); new Validator(s).validate(good); }
round('many');
assert.ok(twins >= 3, `the small twin answered (${twins} times)`);
// Before any answer a document is taken, with the method read or not.
for (const read of [false, true]) {
  const [schema, good] = fresh();
  const v = new Validator(schema);
  const held = read ? v.validate : null;
  v.addSchema(doc);
  assert.strictEqual((held || v.validate)(good).valid, true);
}
console.log('ok: addSchema() after an answer is refused, before and after the process has met sixteen schemas');
