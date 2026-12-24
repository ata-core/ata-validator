'use strict';

// Validator#_extendVerdict lets a wrapper add a check the schema does not carry,
// and for a generated verdict function the check is compiled into the function
// in place of its final `return true`. The danger is the opposite of the usual
// one: a check that is skipped is a silent accept of whatever the wrapper was
// there to reject. Any top-level `return true` in the generated code is
// rewritten into the check, by the same rewrite the hybrid relies on. No shape
// the generator emits today returns true before the end, so that rewrite is a
// guard for the day one does.
//
// So the relation tested is exact, over every schema and case of the official
// suite plus the format cases: the check runs if and only if the schema itself
// accepts the value. Counting the calls, rather than only comparing verdicts,
// is what would catch an early return that skipped it.

const assert = require('node:assert');
const path = require('node:path');
const { Validator } = require('..');

const suite = require('./suite-loader');

// The required cases run with format as an annotation; the format-assertion
// cases (the old optional/format files) with the default options.
const files = [];
for (const dialect of ['draft2020-12', 'draft7']) {
  for (const f of suite.files(dialect)) files.push({ ...f, formats: false });
  for (const f of suite.files(dialect, { which: 'assertion' })) files.push({ ...f, formats: true });
}
assert.ok(files.length > 50, `found only ${files.length} suite files; is the submodule checked out?`);

const clone = (x) => JSON.parse(JSON.stringify(x));

let cases = 0, fused = 0, bad = 0;
for (const { file, cases: groups, formats } of files) {
  for (const group of groups) {
    // Each case's external documents, fresh for every Validator.
    const opts = () => formats ? { schemas: suite.registry(group) } : { schemas: suite.registry(group), assertFormat: false, useDefaults: false };
    let plain, calls = 0, never, always, counted, vNever, vWarm, vAlways;
    const EXTRA = { keyword: 'extra', instancePath: '', schemaPath: '#/extra', params: {}, message: 'extra check failed' };
    try {
      plain = new Validator(clone(group.schema), opts());
      counted = new Validator(clone(group.schema), opts());
      counted._extendVerdict(() => () => { calls++; return true; });
      never = new Validator(clone(group.schema), opts());
      never._extendVerdict(() => () => false);
      always = new Validator(clone(group.schema), opts());
      always._extendVerdict(() => () => true);
      vNever = new Validator(clone(group.schema), opts());
      vNever._extendValidate(() => ({ check: () => false, errors: () => [EXTRA] }));
      // Read often enough that the function collecting the schema's errors is
      // also the one that says whether there are any.
      vWarm = new Validator(clone(group.schema), opts());
      vWarm._extendValidate(() => ({ check: () => false, errors: () => [EXTRA] }));
      for (let i = 0; i < 4; i++) assert.ok(vWarm.validate(clone(group.tests[0].data)).errors.length);
      vAlways = new Validator(clone(group.schema), opts());
      vAlways._extendValidate(() => ({ check: () => true, errors: () => null }));
    } catch { continue; }
    for (const t of group.tests) {
      let expect;
      try { expect = plain.isValidObject(clone(t.data)); } catch { continue; }
      cases++;
      calls = 0;
      const got = counted.isValidObject(clone(t.data));
      const fail = (why) => { if (bad++ < 10) console.error(`${path.basename(file)} / ${group.description} / ${t.description}: ${why}`); };
      if (got !== expect) fail(`extended verdict ${got}, plain ${expect}`);
      if (expect && calls !== 1) fail(`schema accepts but the check ran ${calls} times`);
      if (!expect && calls !== 0) fail(`schema rejects but the check ran ${calls} times`);
      if (never.isValidObject(clone(t.data)) !== false) fail('a check that always fails was skipped');
      if (always.isValidObject(clone(t.data)) !== expect) fail('a check that always passes changed the verdict');

      // validate(): same relation, and the schema's own errors come first and unchanged.
      let pr;
      try { pr = plain.validate(clone(t.data)); } catch { continue; }
      const key = (es) => JSON.stringify(es.map((e) => [e.keyword, e.instancePath, e.schemaPath]));
      const ra = vAlways.validate(clone(t.data));
      if (ra.valid !== pr.valid) fail(`validate with a passing check said ${ra.valid}, plain ${pr.valid}`);
      else if (!pr.valid && key(ra.errors) !== key(pr.errors)) fail('a passing check changed the errors');
      for (const v of [vNever, vWarm]) {
        const rn = v.validate(clone(t.data));
        if (rn.valid !== false) { fail('validate skipped a check that always fails'); continue; }
        const want = pr.valid ? [] : pr.errors;
        const got = rn.errors;
        if (key(got.slice(0, want.length)) !== key(want)) fail('the schema errors changed or moved behind the check');
        if (got.length !== want.length + 1 || got[got.length - 1].keyword !== 'extra') fail(`expected the check's error last, got ${key(got)}`);
      }
    }
    if (counted._jsFn && typeof counted._jsFn._withTail === 'function') fused++;
  }
}
assert.strictEqual(bad, 0, `${bad} disagreements; the check is being skipped or run on rejected values`);
// Most of the suite compiles to generated code, so most of these groups went
// through the fused function rather than the composed fallback. If that stops
// being true the relation above is being tested on the wrong path.
assert.ok(cases > 3000, `only ${cases} cases compared`);
assert.ok(fused > 450, `only ${fused} schema groups used the fused function`);

// Rebinding. The validator replaces isValidObject as it compiles further, and
// the check has to survive each replacement.
{
  const schema = () => ({ type: 'object', properties: { n: { type: 'number' } }, required: ['n'] });
  const tail = () => (d) => d.n !== 13;

  // Extended before any call, then validate() forces the full compile.
  const a = new Validator(schema())._extendVerdict(tail);
  assert.strictEqual(a.isValidObject({ n: 13 }), false);
  a.validate({ n: 1 });
  a.validate({ n: 'x' }).errors;
  assert.strictEqual(a.isValidObject({ n: 13 }), false, 'check lost after the full compile');
  assert.strictEqual(a.isValidObject({ n: 1 }), true);

  // Extended after the verdict method was already bound.
  const b = new Validator(schema());
  assert.strictEqual(b.isValidObject({ n: 13 }), true);
  b._extendVerdict(tail);
  assert.strictEqual(b.isValidObject({ n: 13 }), false, 'check not applied to a method bound before it');
  for (let i = 0; i < 5; i++) b.isValidObject({ n: i });
  assert.strictEqual(b.isValidObject({ n: 13 }), false, 'check lost when tier 0 moved to generated code');

  // With coercion the rewrite has to run before the check sees the value.
  const c = new Validator({ type: 'object', properties: { n: { type: 'number' } } }, { coerceTypes: true })
    ._extendVerdict(() => (d) => typeof d.n === 'number');
  assert.strictEqual(c.isValidObject({ n: '5' }), true, 'check ran before coercion');

  // A validator with nothing to add stays as it was.
  const d = new Validator(schema())._extendVerdict(() => null);
  assert.strictEqual(d.isValidObject({ n: 13 }), true);

  // Two extensions both apply.
  const e = new Validator(schema())._extendVerdict(tail)._extendVerdict(() => (x) => x.n !== 7);
  assert.strictEqual(e.isValidObject({ n: 13 }), false);
  assert.strictEqual(e.isValidObject({ n: 7 }), false);
  assert.strictEqual(e.isValidObject({ n: 1 }), true);

  // Only the verdict method takes the check: validate() is the wrapper's to report.
  assert.strictEqual(new Validator(schema())._extendVerdict(tail).validate({ n: 13 }).valid, true);
}

// validate() on the paths the lazy layer does not cover, where the extension
// wraps the finished method instead.
{
  const ERR = { keyword: 'thirteen', instancePath: '/n', schemaPath: '#', params: {}, message: 'not 13' };
  const ext = () => ({ check: (d) => d.n !== 13, errors: (d) => (d.n === 13 ? [ERR] : null) });
  const schema = () => ({ type: 'object', properties: { n: { type: 'number' }, s: { type: 'string' } }, required: ['n'] });
  for (const [label, opts] of [['default', undefined], ['coerceTypes', { coerceTypes: true }], ['abortEarly', { abortEarly: true }], ['useDefaults', { useDefaults: true }]]) {
    const v = new Validator(schema(), opts)._extendValidate(ext);
    assert.strictEqual(v.validate({ n: 1 }).valid, true, `${label}: valid value`);
    const only = v.validate({ n: 13 });
    assert.strictEqual(only.valid, false, `${label}: the check alone rejects`);
    assert.deepStrictEqual(only.errors.map((e) => e.keyword), ['thirteen'], `${label}: only the check's error`);
    const both = v.validate({ n: 13, s: {} });
    assert.strictEqual(both.valid, false);
    const kws = both.errors.map((e) => e.keyword);
    assert.strictEqual(kws[kws.length - 1], 'thirteen', `${label}: the check's error comes last`);
    if (label !== 'abortEarly') assert.ok(kws.includes('type'), `${label}: the schema's error is kept`);
    assert.strictEqual(JSON.parse(JSON.stringify(both)).valid, false, `${label}: serializes`);
    const raw = both._ataRaw();
    assert.strictEqual(raw[raw.length - 1].keyword, 'thirteen', `${label}: raw list carries the check's error`);
    assert.strictEqual(v.validateAndParse('{"n":13}').valid, false, `${label}: validateAndParse goes through it`);
    assert.strictEqual(v['~standard'].validate({ n: 13 }).issues.length > 0, true, `${label}: Standard Schema sees it`);
  }

  // The JSON entry points take the same check, and keep it when the scanner
  // stubs rebind themselves, which they do once a caller has used them often
  // enough. 200 calls is past that point.
  for (const [label, opts] of [['default', undefined], ['coerceTypes', { coerceTypes: true }], ['abortEarly', { abortEarly: true }]]) {
    const v = new Validator(schema(), opts)._extendValidate(ext);
    for (let i = 0; i < 200; i++) {
      assert.strictEqual(v.isValidJSON('{"n":13}'), false, `${label}: isValidJSON call ${i} skipped the check`);
      assert.strictEqual(v.isValidJSON('{"n":1}'), true, `${label}: isValidJSON call ${i} rejected a valid value`);
      const r = v.validateJSON('{"n":13}');
      assert.strictEqual(r.valid, false, `${label}: validateJSON call ${i} skipped the check`);
      assert.strictEqual(r.errors[r.errors.length - 1].keyword, 'thirteen', `${label}: validateJSON call ${i} lost the check's error`);
      assert.strictEqual(v.validateJSON('{"n":1}').valid, true, `${label}: validateJSON call ${i} rejected a valid value`);
      assert.strictEqual(v.validateJSON(Buffer.from('{"n":13}')).valid, false, `${label}: validateJSON on a Buffer skipped the check`);
      const p = v.validateAndParse('{"n":13}');
      assert.strictEqual(p.valid, false, `${label}: validateAndParse call ${i} skipped the check`);
      assert.deepStrictEqual(p.value, { n: 13 });
    }
    // Text the schema itself rejects keeps the schema's answer.
    assert.strictEqual(v.isValidJSON('{"n":"x"}'), false);
    assert.strictEqual(v.validateJSON('{"n":"x"}').valid, false);
  }

  // A check that fails with no errors to give still rejects, everywhere.
  {
    const mute = () => ({ check: () => false, errors: () => null });
    const v = new Validator(schema())._extendValidate(mute);
    const r = v.validate({ n: 1 });
    assert.strictEqual(r.valid, false);
    assert.ok(r.errors.length > 0, 'a rejection always carries an error');
    assert.strictEqual(v.validateJSON('{"n":1}').valid, false);
    assert.strictEqual(v.validateAndParse('{"n":1}').valid, false);
    assert.strictEqual(v.isValidJSON('{"n":1}'), false);
    const w = new Validator(schema(), { coerceTypes: true })._extendValidate(mute);
    const rw = w.validate({ n: 1 });
    assert.strictEqual(rw.valid, false);
    assert.ok(rw.errors.length > 0, 'the wrapped path also carries an error');
  }

  // Too late is an error, not a silent no-op.
  const late = new Validator(schema());
  late.validate({ n: 1 });
  assert.throws(() => late._extendValidate(ext), /before the validator compiles/);

  // An extended validator is not what `new Validator(sameSchema)` returns.
  const shared = schema();
  const x = new Validator(shared)._extendValidate(ext)._extendVerdict(() => (d) => d.n !== 13);
  x.validate({ n: 1 });
  const y = new Validator(shared);
  assert.notStrictEqual(y, x, 'the extended instance leaked through the identity cache');
  assert.strictEqual(y.validate({ n: 13 }).valid, true);
  assert.strictEqual(y.isValidObject({ n: 13 }), true);
}

// The JSON entry points hand the check the document validate() checks: the
// parsed text after the preprocess pass, defaults included. They used to
// re-parse the text and check that, so a default the check rejects was
// accepted through validateJSON and isValidJSON while validate() refused it.
{
  const withDefault = { type: 'object', properties: { a: { type: 'string', default: 'bad' } } };
  const ext = () => ({ check: (d) => d.a !== 'bad', errors: (d) => (d.a === 'bad' ? [{ keyword: 'ext', instancePath: '/a', schemaPath: '#', params: {}, message: 'a must not be bad' }] : null) });
  for (const engine of [undefined, 'interpreter']) {
    const v = new Validator(withDefault, { useDefaults: true, engine });
    v._extendChecks(ext);
    assert.strictEqual(v.validate({}).valid, false, `${engine || 'codegen'}: validate sees the default`);
    assert.strictEqual(v.isValidObject({}), false, `${engine || 'codegen'}: isValidObject sees the default`);
    const r = v.validateJSON('{}');
    assert.strictEqual(r.valid, false, `${engine || 'codegen'}: validateJSON checks the defaulted document`);
    assert.ok(r.errors.some((e) => e.keyword === 'ext'), `${engine || 'codegen'}: and reports the check's error`);
    assert.strictEqual(v.isValidJSON('{}'), false, `${engine || 'codegen'}: isValidJSON checks the defaulted document`);
    assert.strictEqual(v.validateJSON('{"a":"fine"}').valid, true);
    assert.strictEqual(v.isValidJSON('{"a":"fine"}'), true);
  }
}

// Past the reads that switch the error builder, the function that collects the
// schema's errors also says whether the schema has any. A document only the
// check refuses keeps the check's error and gains none; one both refuse has the
// schema's first; and one put right before its errors are read still has one.
{
  const mine = { keyword: 'ext', instancePath: '/a', schemaPath: '#', params: {}, message: 'a must not be 13' };
  const ext = () => ({ check: (d) => d.a !== 13, errors: (d) => (d.a === 13 ? [{ ...mine }] : null) });
  const s = { type: 'object', properties: { a: { type: 'number' }, b: { type: 'array', items: { type: 'string', minLength: 2 } } }, required: ['a'] };
  for (const options of [{}, { richErrors: false }, { coerceTypes: true }, { engine: 'interpreter' }]) {
    const v = new Validator(s, options);
    v._extendValidate(ext);
    const read = (d) => { const r = v.validate(d); assert.strictEqual(r.valid, false); return r.errors.map((e) => e.keyword); };
    for (let i = 0; i < 12; i++) {
      const at = `${JSON.stringify(options)}, read ${i}`;
      assert.deepStrictEqual(read({ a: 13, b: ['xy'] }), ['ext'], at);
      assert.deepStrictEqual(read({ a: 13, b: ['xy', 'x'] }), ['minLength', 'ext'], at);
      assert.deepStrictEqual(read({ a: 1, b: ['x'] }), ['minLength'], at);
      const d = { a: 13 }, r = v.validate(d);
      d.a = 1;
      assert.strictEqual(r.valid, false, at);
      assert.strictEqual(r.errors.length, 1, at);
    }
  }
}

console.log(`ok: extended verdict and validate agree with the schema on ${cases} suite cases, ${fused} groups fused`);
