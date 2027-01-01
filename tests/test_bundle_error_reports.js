'use strict';

// What a compact bundle writes once for all its schemas, and what it answers.
// A schema is one walk that decides and reports (lib/module-program.js) where
// that can be written, and otherwise the verdict and the collector, whose
// reports are shared (lib/bundle-errors.js). Its errors are the collector's,
// in the collector's order, whatever it shares a bundle with.

const assert = require('assert');
const { Validator } = require('../index');
const { bundleCompact } = require('../build');
const suite = require('./suite-loader');

const load = (code) => { const m = { exports: {} }; new Function('module', 'exports', code)(m, m.exports); return m.exports; };
const answer = (r) => JSON.stringify([r.valid, r.errors]);

// The reports of one bundle, as text.
{
  const text = { type: 'string' };
  const code = bundleCompact([
    { type: 'object', properties: { a: text, b: text, n: { type: 'number', minimum: 3 } }, required: ['a'], additionalProperties: false },
    { type: 'array', items: text, minItems: 2 },
  ]);
  assert.ok(!code.includes('if(!_all)'), 'a stop that cannot fire is left out');
  assert.ok(code.split('docUrl').length <= 3, 'an error record is written once for the walks and once for the collectors');
  assert.strictEqual(code.split('function _E(').length, 2, 'two schemas declare a helper they share once');
  // The shape programs that read a bundle before they ship it look for: a
  // factory per schema in H, called with a function of EF.
  for (const format of ['cjs', 'esm']) assert.match(bundleCompact([text, { type: 'number' }], { format }), /\[H\[0\]\(R,EF\[\d\]\),H\[1\]\(R,EF\[\d\]\)\]/);
  const [a, b] = load(code);
  const first = a({ a: 1, b: 2 });
  assert.deepStrictEqual(first.errors.map((e) => e.instancePath), ['/a', '/b']);
  assert.deepStrictEqual(Object.keys(first.errors[0]), ['code', 'keyword', 'instancePath', 'schemaPath', 'params', 'message', 'docUrl']);
  assert.notStrictEqual(first.errors[0].params, first.errors[1].params, 'each error has params of its own');
  first.errors[0].params.type = 'changed';
  assert.strictEqual(a({ a: 1 }).errors[0].params.type, 'string', 'a caller that writes to an error does not change the next');
  assert.deepStrictEqual(b([1]).errors.map((e) => e.keyword).sort(), ['minItems', 'type']);
}

// A schema's own text that reads like a report, a stop or a helper's name.
{
  const words = [
    "_e.push({code:'ATA1001',keyword:'type',instancePath:\"\",schemaPath:'#/type',params:{},message:'m',docUrl:'https://ata-validator.com/e/ATA1001'})",
    '});if(!_all)return{valid:false,errors:_e}', '_bpth', '_cpLen', '_ep', '_ep(_e,', "',message:'", ',params:', '\n  x', '\u2028', "a'b\"c\\d", '\ud800',
  ];
  const schemas = words.map((w) => ({
    type: 'object',
    properties: { [w]: { type: 'string', minLength: 2 }, other: { enum: [w, 1] }, same: { const: w } },
    required: [w],
  }));
  const checks = load(bundleCompact(schemas));
  words.forEach((w, i) => {
    const v = new Validator(schemas[i], { richErrors: false });
    for (const doc of [{ [w]: 'ok', other: w, same: w }, { [w]: 'x', other: 2, same: 3 }, { [w]: 1 }, {}, 1]) {
      const r = checks[i](doc);
      assert.strictEqual(r.valid, v.validate(doc).valid, JSON.stringify([w, doc]));
      assert.strictEqual(r.valid, r.errors.length === 0);
    }
    const missing = checks[i]({});
    assert.strictEqual(missing.errors[0].params.missingProperty, w);
    assert.deepStrictEqual(checks[i]({ [w]: 'ok', other: 2 }).errors[0].params.allowedValues, [w, 1]);
  });
}

// One walk and the collector report the same errors in the same order. The
// collector is what a schema beside a custom format gets.
{
  const s = { type: 'string' };
  const schemas = [
    { type: 'object', properties: { a: s, b: { type: ['number', 'null'], minimum: 2 }, c: { type: 'array', items: s } }, required: ['b', 'a'], additionalProperties: false },
    { type: 'object', properties: { a: s }, required: ['a', 'z'], minProperties: 4, additionalProperties: { type: 'number' } },
    { type: 'array', prefixItems: [s], items: { type: 'integer' }, contains: { const: 5 }, uniqueItems: true, minItems: 9 },
    { type: 'object', allOf: [{ properties: { a: s } }, { required: ['b'], properties: { b: { type: 'array', items: s } } }] },
    { type: 'array', items: { anyOf: [s, { type: 'object', properties: { k: { type: 'number' } }, required: ['k'] }] } },
    { type: 'object', properties: { toString: s, k: s }, required: ['k'] },
  ];
  const docs = [
    {}, [], 1, { a: 1, b: 1, c: [1, 'x', 2], q: 1 }, { b: null }, { a: 2, y: 'x' }, { a: 'x', z: 1, y: 'x', w: 'v' }, { a: 1, b: [1] }, { a: 1, b: 2 },
    [1, 'a', 'a'], ['a', 1, 5], [1, {}, { k: 'x' }, 's'], { k: 1 }, { k: 'x', toString: 1 }, Object.create({ a: 1, k: 'x', b: [1] }), Object.assign(Object.create(null), { a: 1, toString: 2 }),
  ];
  const walks = load(bundleCompact(schemas));
  assert.ok(bundleCompact(schemas).split('return _e===null?R:E(_e)').length - 1 >= 5, 'these are walks, but for one the collector is shorter for');
  const formats = { custom: () => true };
  const collected = load(bundleCompact(schemas, { formats }));
  assert.ok(!bundleCompact(schemas, { formats }).includes('_e===null?R'), 'a bundle with custom formats carries the collector');
  // A closed object of required plain values keeps the two functions, which
  // accept it faster; an open one does not.
  const record = { type: 'object', properties: { a: s, b: { type: 'number' } }, required: ['a', 'b'] };
  const filler = { type: 'array', items: { type: 'object', properties: { a: s, b: s, c: s }, required: ['a'] } };
  assert.ok(!bundleCompact([{ ...record, additionalProperties: false }]).includes('_e===null?R'));
  assert.ok(bundleCompact([{ type: 'object', properties: { record, filler } }]).includes('_e===null?R'));
  let compared = 0;
  schemas.forEach((schema, i) => docs.forEach((doc) => {
    compared++;
    assert.strictEqual(answer(walks[i](doc)), answer(collected[i](doc)), JSON.stringify([schema, doc]));
  }));
  // Object.prototype given a declared name after the bundle was loaded.
  Object.prototype.k = 7;
  try {
    for (const doc of [{}, { k: 'x' }, { k: 1 }]) assert.strictEqual(answer(walks[5](doc)), answer(collected[5](doc)));
    assert.strictEqual(walks[5]({}).errors[0].keyword, 'required');
  } finally { delete Object.prototype.k; }
  assert.strictEqual(compared, 96);
}

// Whole suites: every compilable schema, many to a bundle, against a bundle of
// its own, which shares nothing with another schema.
let cases = 0;
let bundled = 0;
for (const draft of ['draft2020-12', 'draft7']) {
  for (const { file, cases: list } of suite.files(draft)) {
    const groups = [];
    for (const group of list) {
      let alone = null;
      try { alone = load(bundleCompact([group.schema]))[0]; } catch { continue; }
      groups.push({ group, alone });
    }
    if (groups.length === 0) continue;
    // Two schemas of a file may share an $id, which one bundle refuses.
    const ids = new Set();
    const kept = groups.filter(({ group }) => {
      const id = group.schema && group.schema.$id;
      if (!id) return true;
      if (ids.has(id)) return false;
      ids.add(id);
      return true;
    });
    let together;
    try { together = load(bundleCompact(kept.map(({ group }) => group.schema))); } catch { continue; }
    kept.forEach(({ group, alone }, i) => {
      bundled++;
      for (const t of group.tests) {
        cases++;
        assert.strictEqual(answer(together[i](t.data)), answer(alone(t.data)), `${draft}/${file}: ${group.description}: ${t.description}`);
      }
    });
  }
}
assert.ok(cases > 1500, `only ${cases} suite cases were compared`);
console.log(`bundle error reports: ${bundled} schemas, ${cases} suite cases agree`);
