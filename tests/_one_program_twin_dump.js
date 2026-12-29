'use strict';
// Helper for tests/test_one_program_twin.js, run in a child process. Writes,
// for a fixed series of validators and calls, everything a caller sees of
// each answer: the verdict, the error list with every field in order (own
// keys, enumerable or not, the rich fields included), `_ataRaw()`, the JSON
// form of the result, and the methods called after a rejection. The parent
// runs it with the small-schema twin on and off (ATA_NO_SMALL_TWIN) and
// compares the two outputs line by line.
//
// node tests/_one_program_twin_dump.js <out file> [none|frozen|sealed]
//
// Not compared, on purpose: the class of an accepted result and whether its
// empty error list is frozen. The twin's accepted result is a fresh object
// with a fresh list and the compiled validator's carries a shared frozen
// one; that differs between the two runs today, at a call the twin decides.
// Nor the lazy rejection against the eager one, see read().
const fs = require('fs');
const path = require('path');

const out = process.argv[2];
const proto = process.argv[3] || 'none';
if (proto === 'frozen') Object.freeze(Object.prototype);
else if (proto === 'sealed') Object.preventExtensions(Object.prototype);

const { Validator } = require('../index.js');
const suite = require('./suite-loader');

const lines = [];
let twinFirst = 0;
const onTwin = (v) => v._twin !== undefined && v._twin !== null && typeof v._twin.validate === 'function' && !(v._twin instanceof Validator);

// Everything reachable from a value, own keys in order. A key that is not
// enumerable is marked with `~`; a value met twice is written as the path
// where it was first met.
function ser (x, seen, at) {
  if (x === undefined) return '[undefined]';
  if (typeof x === 'number') return Object.is(x, -0) ? '[-0]' : Number.isFinite(x) ? x : String(x);
  if (typeof x === 'bigint') return x + 'n';
  if (typeof x === 'function') return '[function]';
  if (typeof x === 'symbol') return x.toString();
  if (x === null || typeof x !== 'object') return x;
  if (seen.has(x)) return '[seen ' + seen.get(x) + ']';
  seen.set(x, at);
  if (Array.isArray(x)) return x.map((e, i) => ser(e, seen, at + '/' + i));
  const o = {};
  for (const k of Reflect.ownKeys(x)) {
    const d = Object.getOwnPropertyDescriptor(x, k);
    const name = (typeof k === 'symbol' ? k.toString() : k) + (d.enumerable ? '' : '~');
    o[name] = ser(d.get ? x[k] : d.value, seen, at + '/' + String(name));
  }
  return o;
}
const S = (x) => ser(x, new Map(), '$');
const tryS = (f) => { try { return S(f()); } catch (e) { return '[threw ' + (e && e.name) + ': ' + (e && e.message) + ']'; } };

function rec (tag, value) { lines.push(tag + '\t' + JSON.stringify(value)); }

// How a result is read. `how` picks the order: errors first, `_ataRaw()`
// first, the JSON form first, or nothing at all.
function read (r, doc, how) {
  const o = { valid: r.valid };
  if (r.valid) { o.dataIsDoc = r.data === doc; o.errors = S(r.errors); return o; }
  // The lazy rejection becomes the eager one once validate() is the one-pass
  // function (richErrors: false, from the third read counted from the compile;
  // reads the twin answered are not counted), so the two are one name here.
  const cls = Object.getPrototypeOf(r) && Object.getPrototypeOf(r).constructor && Object.getPrototypeOf(r).constructor.name;
  o.cls = cls === 'EagerRejection' ? 'LazyRejection' : cls;
  if (how === 'none') return o;
  if (how === 'raw') { o.raw = tryS(() => r._ataRaw()); o.errors = tryS(() => r.errors); }
  else if (how === 'json') { o.json = tryS(() => JSON.parse(JSON.stringify(r))); o.errors = tryS(() => r.errors); o.raw = tryS(() => r._ataRaw()); }
  else { o.errors = tryS(() => r.errors); o.errors2 = tryS(() => r.errors); o.raw = tryS(() => r._ataRaw()); }
  return o;
}

let made = 0;
// A schema of its own for every validator: a validator whose schema text is in
// the compile cache already does not start on the twin.
function own (schema) {
  made++;
  if (schema === null || typeof schema !== 'object' || Array.isArray(schema)) return schema;
  return Object.assign({ $comment: 'one-program twin ' + made }, schema);
}

function make (schema, options, tag) {
  try { return new Validator(own(schema), options); } catch (e) { rec(tag, { ctor: '[threw ' + e.message + ']' }); return null; }
}

function call (v, doc, tag, i) {
  let r;
  try { r = v.validate(doc); } catch (e) { rec(tag + ' #' + i, { threw: e.message }); return null; }
  return r;
}

// One validator per suite case: its first call is a rejection, read in one
// of four ways (or held unread until the validator has compiled), then every
// document of the case read in full, then calls up to past the twin's
// sixty-four with only the verdict taken, then every document again in full.
function suiteCases () {
  let n = 0;
  for (const dialect of Object.keys(suite.DIALECTS)) {
    for (const [which, base] of [['required', { assertFormat: false, useDefaults: false }], ['assertion', { assertFormat: true, useDefaults: false }]]) {
      for (const { file, cases } of suite.files(dialect, { which })) {
        for (const c of cases) {
          const bad = c.tests.filter((t) => !t.valid);
          if (bad.length === 0) continue;
          for (const extra of [{}, { richErrors: false }]) {
            const tag = `${dialect} ${file} :: ${c.description} ${JSON.stringify(extra)}`;
            const v = make(c.schema, { ...base, ...extra, schemas: suite.registry(c) }, tag);
            if (v === null) continue;
            const how = ['errors', 'raw', 'json', 'held'][n++ % 4];
            const first = bad[0].data;
            let calls = 0;
            const r1 = call(v, first, tag, calls++);
            // The small twin answered the first call: it counted the call
            // (`_coldCalls`) and is not the large schema's interpreted Validator.
            if (r1 && !r1.valid && v._coldCalls !== undefined && !(v._twin instanceof Validator)) twinFirst++;
            const held = r1;
            if (r1) rec(tag + ' #0', read(r1, first, how === 'held' ? 'none' : how));
            for (const t of c.tests) { const r = call(v, t.data, tag, calls); if (r) rec(tag + ' #' + calls, read(r, t.data, 'errors')); calls++; }
            let bits = '';
            while (calls < 70) { const t = c.tests[calls % c.tests.length]; const r = call(v, t.data, tag, calls); bits += r ? (r.valid ? '1' : '0') : 'x'; calls++; }
            rec(tag + ' verdicts', bits);
            if (how === 'held' && held) rec(tag + ' held', read(held, first, 'errors'));
            for (const t of c.tests) { const r = call(v, t.data, tag, calls); if (r) rec(tag + ' #' + calls, read(r, t.data, 'errors')); calls++; }
          }
        }
      }
    }
  }
}

// The first rejection at a chosen call: 1, 16, 63, 64 and 65, the calls
// before it accepted documents of the same case, then on to call 140 with
// every rejection read and every third read three times over.
function sequences () {
  const dialect = 'draft2020-12';
  for (const at of [1, 16, 63, 64, 65]) {
    for (const extra of [{}, { richErrors: false }]) {
      for (const { file, cases } of suite.files(dialect, { which: 'required' })) {
        for (const c of cases) {
          const bad = c.tests.filter((t) => !t.valid); const good = c.tests.filter((t) => t.valid);
          if (bad.length === 0 || good.length === 0) continue;
          const tag = `seq@${at} ${file} :: ${c.description} ${JSON.stringify(extra)}`;
          const v = make(c.schema, { assertFormat: false, useDefaults: false, ...extra, schemas: suite.registry(c) }, tag);
          if (v === null) continue;
          let calls = 0; let bits = '';
          while (calls < at - 1) { const t = good[calls % good.length]; const r = call(v, t.data, tag, calls); bits += r ? (r.valid ? '1' : '0') : 'x'; calls++; }
          // Read in full around the first rejection, around the twin's
          // sixty-fourth call and at the end; the verdict alone elsewhere.
          const full = (n) => (n >= at - 1 && n < at + 8) || (n >= 60 && n < 70) || n >= 132;
          while (calls < 140) {
            const t = calls === at - 1 ? bad[0] : c.tests[calls % c.tests.length];
            const r = call(v, t.data, tag, calls);
            if (r && full(calls)) rec(tag + ' #' + calls, read(r, t.data, calls % 3 === 0 ? 'raw' : 'errors'));
            else bits += r ? (r.valid ? '1' : '0') : 'x';
            calls++;
          }
          rec(tag + ' verdicts', bits);
        }
      }
    }
  }
}

// Written by hand: errorMessage, the options that keep a validator off the
// twin (controls), and every other method after a first rejection, read and
// unread.
function byHand () {
  const forms = [];
  for (let i = 0; i < 24; i++) {
    forms.push({ type: 'object', properties: { ['a' + i]: { type: 'string', minLength: 3, errorMessage: 'a' + i + ' needs three characters' }, n: { type: 'integer', minimum: i, errorMessage: { minimum: 'n is too small', type: 'n must be whole' } } }, required: ['a' + i, 'n'], additionalProperties: false, errorMessage: { required: { ['a' + i]: 'a' + i + ' is missing' }, additionalProperties: 'no other keys' } });
    forms.push({ type: 'object', properties: { ['q' + i]: { type: 'string', minLength: 2 }, n: { type: 'integer', minimum: i }, tags: { type: 'array', items: { type: 'string' } } }, required: ['q' + i], additionalProperties: false });
    forms.push({ $defs: { pos: { type: 'integer', minimum: 1 }, node: { type: 'object', properties: { v: { $ref: '#/$defs/pos' }, next: { $ref: '#/$defs/node' } }, required: ['v'] } }, $ref: '#/$defs/node', ['x' + i]: 1 });
    forms.push({ type: 'object', properties: { kind: { enum: ['a', 'b'] }, val: { oneOf: [{ type: 'string', maxLength: 2 }, { type: 'number', maximum: i }] } }, required: ['kind'], if: { properties: { kind: { const: 'a' } } }, then: { required: ['val'] } });
  }
  const docs = [{}, { n: 'x' }, { n: -5, extra: 1 }, { a0: 'ab', n: 0 }, { kind: 'a' }, { kind: 'a', val: 'abc' }, { kind: 'b', val: 1e9 }, { v: 0, next: { v: -1 } }, { v: 2, next: { v: 3 } }, null, 7, 'text', [1]];
  const optionSets = [{}, { richErrors: false }, { abortEarly: true }, { verbose: true }];
  let k = 0;
  for (const s of forms) {
    for (const opts of optionSets) {
      const tag = `hand ${k++} ${JSON.stringify(opts)}`;
      const v = make(s, opts, tag);
      if (v === null) continue;
      const results = docs.map((d, i) => ({ d, r: call(v, d, tag, i) }));
      const firstBad = results.find((x) => x.r && !x.r.valid);
      // Every method after the first rejection, its result unread.
      const after = {};
      if (firstBad) {
        const d = firstBad.d; const text = JSON.stringify(d);
        after.isValidObject = tryS(() => v.isValidObject(d));
        after.validateJSON = tryS(() => { const r = v.validateJSON(text); return [r.valid, r.errors]; });
        after.isValidJSON = tryS(() => v.isValidJSON(text));
        after.validateAndParse = tryS(() => { const r = v.validateAndParse(text); return [r.valid, r.value, r.errors]; });
        after.parse = tryS(() => v.parse(d));
        after.addSchema = tryS(() => v.addSchema({ $id: 'http://example.com/late', type: 'string' }));
      }
      results.forEach((x, i) => { if (x.r) rec(tag + ' #' + i, read(x.r, x.d, i % 2 ? 'raw' : 'errors')); });
      rec(tag + ' after', after);
      for (let c = 0; c < 80; c++) { const d = docs[c % docs.length]; const r = call(v, d, tag, c); if (r && c % 7 === 0) rec(tag + ' late #' + c, read(r, d, 'errors')); }
    }
  }
}

// allErrors is an option of the compat entry, which builds a Validator for
// each schema it compiles; its error lists, with and without allErrors.
function compat () {
  const Ata = require('../compat.js');
  const forms = [];
  for (let i = 0; i < 20; i++) {
    forms.push({ type: 'object', properties: { ['c' + i]: { type: 'string', minLength: 3 }, n: { type: 'integer', minimum: i }, list: { type: 'array', items: { type: 'number' }, maxItems: 2 } }, required: ['c' + i, 'n'] });
    forms.push({ anyOf: [{ type: 'string', maxLength: 1 }, { type: 'object', required: ['k' + i] }], not: { const: 'zz' } });
  }
  const docs = [{}, { n: 'x', list: ['a', 1, 2] }, { c0: 'ab', n: -1 }, 'abc', 'zz', { k3: 1 }, null, 5];
  for (const allErrors of [false, true]) {
    const ata = new Ata({ allErrors });
    forms.forEach((s, k) => {
      const tag = `compat ${k} allErrors ${allErrors}`;
      let f;
      try { f = ata.compile(own(s)); } catch (e) { rec(tag, { compile: '[threw ' + e.message + ']' }); return; }
      for (let c = 0; c < 70; c++) {
        const d = docs[c % docs.length];
        const ok = f(d);
        if (c < 16 || c >= 62) rec(tag + ' #' + c, { ok, errors: tryS(() => f.errors) });
      }
    });
  }
}

suiteCases();
sequences();
byHand();
compat();
rec('summary', { validators: made });
fs.writeFileSync(out, lines.join('\n') + '\n');
fs.writeFileSync(out + '.twin', String(twinFirst));
