'use strict';
// Bytes that are not UTF-8 are text that does not parse, on every API that
// takes bytes. RFC 8259 requires UTF-8, and the byte paths decoded lossily: a
// byte that is not UTF-8 became U+FFFD and the document was validated with
// it, so the bytes `"`, 0xFF, `"` passed `{ type: 'string', maxLength: 1 }`.
// Each API here must refuse such bytes the way it refuses text that does not
// parse, and read every valid sequence of one to four bytes as it reads the
// same text. The file runs itself again with eval and new Function blocked,
// and again with no TextDecoder, where bytes are refused, never read lossily.

const mode = process.env.ATA_UTF8_TEST_MODE || '';
if (mode === 'no-eval') {
  globalThis.eval = () => { throw new EvalError('eval is blocked'); };
  const RealFunction = Function;
  globalThis.Function = new Proxy(RealFunction, {
    construct() { throw new EvalError('new Function is blocked'); },
    apply(t, self, args) { if (args.length > 0) throw new EvalError('Function is blocked'); return Reflect.apply(t, self, args); },
  });
}
if (mode === 'no-decoder') delete globalThis.TextDecoder;

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const ata = require('..');
const { Validator } = ata;
const { streamValidator } = require('../stream');

const MESSAGE = mode === 'no-decoder' ? null : 'invalid JSON: not valid UTF-8';
const quoted = (bytes) => Buffer.from([0x22, ...bytes, 0x22]);
const views = (buf) => [['Buffer', buf], ['Uint8Array', new Uint8Array(buf)]];

const INVALID = {
  'overlong C0 80': [0xc0, 0x80],
  'overlong C1 BF': [0xc1, 0xbf],
  'overlong E0 80 80': [0xe0, 0x80, 0x80],
  'overlong F0 80 80 80': [0xf0, 0x80, 0x80, 0x80],
  'surrogate ED A0 80': [0xed, 0xa0, 0x80],
  'surrogate ED BF BF': [0xed, 0xbf, 0xbf],
  'above U+10FFFF F4 90 80 80': [0xf4, 0x90, 0x80, 0x80],
  'lead F5': [0xf5, 0x80, 0x80, 0x80],
  'truncated C3': [0xc3],
  'truncated E2 82': [0xe2, 0x82],
  'truncated F0 9F 98': [0xf0, 0x9f, 0x98],
  'truncated before ASCII': [0xe2, 0x82, 0x61],
  'stray continuation 80': [0x80],
  'stray continuation after ASCII': [0x61, 0xbf],
  'FF': [0xff],
  'FE': [0xfe],
};
// One code point each, so `maxLength: 1` holds them as it holds the text.
const VALID = {
  '1 byte': 'a',
  '2 bytes': 'é',
  '3 bytes': '€',
  '3 bytes, U+FFFD itself': '�',
  '4 bytes': '\u{1F600}',
  '4 bytes, U+10FFFF': '\u{10FFFF}',
};

const nativeLoaded = (() => { try { return !!require('../lib/native-load')(); } catch { return false; } })();

function checkMessage(err, label) {
  assert.strictEqual(err.keyword, '__parse__', label);
  if (MESSAGE !== null) assert.strictEqual(err.message, MESSAGE, label);
  else assert.ok(/^invalid JSON: /.test(err.message), label);
}

// The JSON entry points of a Validator, refusing and accepting.
function jsonEntries(v, doc, expect, label) {
  const r = v.validateJSON(doc);
  assert.strictEqual(r.valid, expect !== undefined, `${label}: validateJSON`);
  if (expect === undefined) checkMessage(r.errors[0], `${label}: validateJSON errors`);
  assert.strictEqual(v.isValidJSON(doc), expect !== undefined, `${label}: isValidJSON`);
}

const bufferApis = (v, doc) => {
  const padded = ata.createPaddedBuffer(doc);
  const line = Buffer.concat([Buffer.from(doc), Buffer.from('\n')]);
  return {
    isValid: v.isValid(doc),
    isValidPrepadded: v.isValidPrepadded(padded.buffer, padded.length),
    batchIsValid: v.batchIsValid([doc]) === 1,
    isValidNDJSON: v.isValidNDJSON(line)[0],
    isValidParallel: v.isValidParallel(line)[0],
    countValid: v.countValid(line) === 1,
  };
};

const OPTIONS = [
  ['default', {}],
  ['abortEarly', { abortEarly: true }],
  ['useDefaults', { useDefaults: true }],
  ['richErrors false', { richErrors: false }],
  ['custom keyword', { keywords: { x: { validate: () => true } } }],
  ['interpreter', { engine: 'interpreter' }],
];

let checked = 0;

// Every invalid sequence, refused by every API. `{ type: 'string' }` takes
// any string, so a lossy decode would accept it.
for (const [name, bytes] of Object.entries(INVALID)) {
  for (const [kind, doc] of views(quoted(bytes))) {
    const label = `${name} as ${kind}`;
    for (const [opt, o] of OPTIONS) jsonEntries(new Validator({ type: 'string' }, o), doc, undefined, `${label}, ${opt}`);
    const v = new Validator({ type: 'string' });
    const vp = v.validateAndParse(doc);
    assert.strictEqual(vp.valid, false, `${label}: validateAndParse`);
    assert.strictEqual(vp.value, undefined, `${label}: validateAndParse value`);
    checkMessage(vp.errors[0], `${label}: validateAndParse errors`);
    assert.throws(() => ata.parseJSON(doc), SyntaxError, `${label}: parseJSON`);
    for (const [api, got] of Object.entries(bufferApis(v, doc))) assert.strictEqual(got, false, `${label}: ${api}`);
    checked++;
  }
}

if (mode !== 'no-decoder') {
// Every valid sequence of one to four bytes, read as its text on every API.
for (const [name, text] of Object.entries(VALID)) {
  for (const [kind, doc] of views(Buffer.from(JSON.stringify(text)))) {
    const label = `${name} as ${kind}`;
    for (const [opt, o] of OPTIONS) jsonEntries(new Validator({ type: 'string', maxLength: 1 }, o), doc, text, `${label}, ${opt}`);
    const v = new Validator({ type: 'string', maxLength: 1 });
    const vp = v.validateAndParse(doc);
    assert.strictEqual(vp.valid, true, `${label}: validateAndParse`);
    assert.strictEqual(vp.value, text, `${label}: validateAndParse value`);
    assert.strictEqual(ata.parseJSON(doc), text, `${label}: parseJSON`);
    for (const [api, got] of Object.entries(bufferApis(v, doc))) assert.strictEqual(got, true, `${label}: ${api}`);
    // Two code points are still two.
    const two = Buffer.from(JSON.stringify(text + text));
    assert.strictEqual(v.validateJSON(two).valid, false, `${label}: two code points`);
    checked++;
  }
}
}

if (mode !== 'no-decoder') {
// A plain Uint8Array was turned into the text of its numbers: the byte for
// `1` was read as the number 49.
{
  const v = new Validator({ type: 'number', maximum: 10 });
  assert.strictEqual(v.validateJSON(new Uint8Array([0x31])).valid, true);
  assert.strictEqual(v.isValidJSON(new Uint8Array([0x37, 0x37])), false);
  assert.strictEqual(ata.parseJSON(new Uint8Array([0x31])), 1);
}

// Past the bindings a validator makes on later calls: the scanner after 64
// calls, a document over the native text threshold (8,192), and the errors
// read from the rejection.
{
  const v = new Validator({ type: 'object', properties: { a: { type: 'string' } } });
  for (let i = 0; i < 200; i++) { v.validateJSON('{"a":"x"}'); v.isValidJSON('{"a":"x"}'); }
  jsonEntries(v, Buffer.from([0x7b, 0x22, 0x61, 0x22, 0x3a, 0x22, 0xff, 0x22, 0x7d]), undefined, 'after 200 calls');
  jsonEntries(v, Buffer.from('{"a":"é"}'), {}, 'valid after 200 calls');
  const big = Buffer.concat([Buffer.from('{"a":"' + 'x'.repeat(9000)), Buffer.from([0xff]), Buffer.from('"}')]);
  jsonEntries(new Validator({ type: 'object', properties: { a: { type: 'string' } } }), big, undefined, '9 KB document');
  const bigOk = Buffer.from('{"a":"' + 'é'.repeat(9000) + '"}');
  jsonEntries(new Validator({ type: 'object', properties: { a: { type: 'string' } } }), bigOk, {}, 'valid 18 KB document');
  assert.strictEqual(new Validator({ type: 'object' }).isValid(big), false, '9 KB document: isValid');
}

// NDJSON: a line that is not UTF-8 fails alone, as on the native engine.
// No blank line inside: the native engine gives one a slot of its own, left
// empty, where the JS path skips it, which is apart from UTF-8.
{
  const v = new Validator({ type: 'object' });
  // The escape of a lone surrogate is a line the addon leaves to JS (null),
  // which then reads the whole input again.
  const nd = Buffer.concat([Buffer.from('{"a":1}\n{"a":"'), Buffer.from([0xff]), Buffer.from('"}\n{"a":"\\ud800"}\n{"a":"\u{1F600}"}\n')]);
  assert.deepStrictEqual(v.isValidNDJSON(nd), [true, false, true, true]);
  assert.deepStrictEqual(v.isValidParallel(nd), [true, false, true, true]);
  assert.strictEqual(v.countValid(nd), 3);
}

// The edge entry, which has no addon.
{
  const Edge = require('../index.edge.js').Validator;
  const v = new Edge({ type: 'string' });
  jsonEntries(v, quoted([0xff]), undefined, 'edge entry');
  jsonEntries(v, quoted([0xe2, 0x82, 0xac]), '€', 'edge entry valid');
  assert.strictEqual(v.isValid(quoted([0xff])), false, 'edge entry: isValid');
}
}

// A module written by Validator.bundle()'s emitter, loaded with
// Validator.fromStandalone (lib/aot.browser.js, the loader where code is not
// generated). Written by the first run, which generates code, and loaded by
// every run.
const standaloneSchema = { type: 'string', maxLength: 1 };
let standaloneFile = process.env.ATA_UTF8_TEST_MODULE;
if (mode === '') {
  standaloneFile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'ata-utf8-')), 'm.cjs');
  fs.writeFileSync(standaloneFile, require('../aot.js').toStandalone(new Validator(standaloneSchema)));
}
{
  const v = Validator.fromStandalone(require(standaloneFile), standaloneSchema);
  assert.strictEqual(v.validateJSON(quoted([0xff])).valid, false, 'fromStandalone: validateJSON');
  assert.strictEqual(v.isValidJSON(quoted([0xff])), false, 'fromStandalone: isValidJSON');
  if (mode !== 'no-decoder') {
    assert.strictEqual(v.isValidJSON(quoted([0xf0, 0x9f, 0x98, 0x80])), true, 'fromStandalone: valid');
    assert.strictEqual(v.validateJSON(new Uint8Array(quoted([0xc3, 0xa9]))).valid, true, 'fromStandalone: valid Uint8Array');
  }
}

// The 2.0 entries, the compiled wrappers and a module written with
// `positions`. They report the decoder's own message, which differs by
// engine, as text that does not parse. Without a TextDecoder the first four
// throw, which is a refusal, not a lossy read.
let written = process.env.ATA_UTF8_TEST_WRITTEN;
if (mode === '') {
  const schema = { type: 'string', maxLength: 1 };
  const b = require('../build.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ata-utf8-w-'));
  fs.writeFileSync(path.join(dir, 'c.cjs'), b.compiledModuleFor(b.compiledSchemaFor(schema), { format: 'cjs' }));
  fs.writeFileSync(path.join(dir, 'p.cjs'), require('../aot.js').toStandaloneModule(new Validator(schema), { format: 'cjs', positions: true }));
  written = dir;
}
{
  const schema = { type: 'string', maxLength: 1 };
  const entries = [
    ['index.v2.browser.js', require('../index.v2.browser.js').Validator],
    ['index.v2.core.node.js', require('../index.v2.core.node.js').Validator],
    ['index.v2.node.js', require('../index.v2.node.js').Validator],
  ].map(([n, V]) => [n, new V(schema)]);
  const compiled = require(path.join(written, 'c.cjs'));
  entries.push(['fromCompiled', require('../lib/compiled').fromCompiled(compiled, require('../build.js').compiledSchemaFor(schema))]);
  entries.push(['fromCompiledVerdict', require('../lib/compiled-verdict').fromCompiledVerdict(compiled, require('../build.js').compiledSchemaFor(schema))]);
  const positions = require(path.join(written, 'p.cjs'));
  for (const [name, v] of entries) {
    for (const [bad, bytes] of Object.entries(INVALID)) {
      for (const [kind, doc] of views(quoted(bytes))) {
        const label = `${name}: ${bad} as ${kind}`;
        // With no TextDecoder these refuse by throwing, never by reading lossily.
        if (mode === 'no-decoder') { assert.throws(() => v.isValidJSON(doc), ReferenceError, label); continue; }
        if (v.validateJSON) {
          const r = v.validateJSON(doc);
          assert.strictEqual(r.valid, false, label);
          assert.ok(/^invalid JSON/.test(r.errors[0].message), label);
        }
        assert.strictEqual(v.isValidJSON(doc), false, label);
      }
    }
    if (mode !== 'no-decoder') {
      for (const [ok, text] of Object.entries(VALID)) {
        for (const [kind, doc] of views(Buffer.from(JSON.stringify(text)))) {
          if (v.validateJSON) assert.strictEqual(v.validateJSON(doc).valid, true, `${name}: ${ok} as ${kind}`);
          assert.strictEqual(v.isValidJSON(doc), true, `${name}: ${ok} as ${kind}`);
        }
      }
      // The byte for `1` is 1, not the number 49.
      assert.strictEqual(v.isValidJSON(new Uint8Array([0x22, 0x31, 0x22])), true, `${name}: Uint8Array`);
      assert.strictEqual(v.isValidJSON(new Uint8Array([0x22, 0x31, 0x31, 0x22])), false, `${name}: Uint8Array of two`);
    }
    if (mode !== 'no-decoder') assert.strictEqual(v.isValidJSON(Buffer.from([0xef, 0xbb, 0xbf, 0x22, 0x61, 0x22])), false, `${name}: BOM refused as before`);
    checked++;
  }
  for (const [bad, bytes] of Object.entries(INVALID)) {
    const r = positions.validateJSON(quoted(bytes));
    assert.strictEqual(r.valid, false, `positions module: ${bad}`);
    assert.strictEqual(r.errors[0].keyword, '__parse__', `positions module: ${bad}`);
  }
  if (mode !== 'no-decoder') {
    for (const [ok, text] of Object.entries(VALID)) assert.strictEqual(positions.validateJSON(new Uint8Array(Buffer.from(JSON.stringify(text)))).valid, true, `positions module: ${ok}`);
  }
}

// A byte order mark: validateJSON, isValidJSON, parseJSON, validateAndParse
// and the buffer APIs keep it and refuse the text, as JSON.parse does
// (tests/test_buffer_bom.js); validateAndParse dropped it up to 2.0.0-rc.11.
// The stream drops it.
{
  const bom = Buffer.from([0xef, 0xbb, 0xbf, 0x22, 0x61, 0x22]);
  const v = new Validator({ type: 'string' });
  assert.strictEqual(v.validateJSON(bom).valid, false, 'BOM: validateJSON');
  assert.strictEqual(v.isValidJSON(bom), false, 'BOM: isValidJSON');
  assert.throws(() => ata.parseJSON(bom), SyntaxError, 'BOM: parseJSON');
  for (const b of [bom, new Uint8Array(bom)]) {
    const r = v.validateAndParse(b);
    assert.deepStrictEqual([r.valid, r.value, r.errors[0].keyword], [false, undefined, '__parse__'], 'BOM: validateAndParse');
  }
  if (mode !== 'no-decoder') assert.deepStrictEqual(v.validateAndParse(bom.subarray(3)), { valid: true, value: 'a', errors: [] }, 'the same bytes without the mark');
  if (mode !== 'no-decoder') {
    const s = streamValidator(v); s.push(bom); assert.strictEqual(s.end().valid, true, 'BOM: stream');
  }
  assert.strictEqual(v.isValid(bom), false, 'BOM: isValid');
}

// Streams: a sequence split across chunks at every byte offset still decodes;
// bytes that are not UTF-8, and a sequence still open at the end, are a parse
// failure of the record in progress.
if (mode !== 'no-decoder') {
  const v = new Validator({ type: 'string', maxLength: 1 });
  for (const [name, text] of Object.entries(VALID)) {
    for (const form of ['ndjson', 'array']) {
      const doc = form === 'ndjson' ? Buffer.from(JSON.stringify(text) + '\n') : Buffer.from(JSON.stringify([text, text]));
      const records = form === 'ndjson' ? 1 : 2;
      for (let k = 1; k < doc.length; k++) {
        const seen = [];
        const s = streamValidator(v, { onRecord: (d) => seen.push(d) });
        assert.strictEqual(s.push(doc.subarray(0, k)), null, `${name} ${form} cut at ${k}`);
        assert.strictEqual(s.push(doc.subarray(k)), null, `${name} ${form} cut at ${k}`);
        const r = s.end();
        assert.strictEqual(r.valid, true, `${name} ${form} cut at ${k}`);
        assert.strictEqual(r.records, records);
        assert.deepStrictEqual(seen, new Array(records).fill(text));
      }
      const s = streamValidator(v);
      for (let i = 0; i < doc.length; i++) s.push(doc.subarray(i, i + 1));
      assert.strictEqual(s.end().valid, true, `${name} ${form} byte by byte`);
    }
  }
  const v2 = new Validator({ type: 'string' });
  for (const [name, bytes] of Object.entries(INVALID)) {
    for (const doc of [Buffer.concat([quoted(bytes), Buffer.from('\n')]), Buffer.concat([Buffer.from('["a",'), quoted(bytes), Buffer.from(']')])]) {
      for (let k = 1; k < doc.length; k++) {
        const s = streamValidator(v2, { stopOnFirst: false });
        s.push(doc.subarray(0, k)); s.push(doc.subarray(k));
        const r = s.end();
        assert.strictEqual(r.valid, false, `stream ${name} cut at ${k}`);
        checkMessage(r.errors[r.errors.length - 1].errors[0], `stream ${name} cut at ${k}`);
      }
    }
  }
  // Open at the end of the input.
  const s = streamValidator(v2);
  assert.strictEqual(s.push(Buffer.from([0x22, 0xf0, 0x9f])), null);
  const r = s.end();
  assert.strictEqual(r.valid, false, 'stream: sequence open at the end');
  checkMessage(r.errors[0].errors[0], 'stream: sequence open at the end');
} else {
  const s = streamValidator(new Validator({ type: 'string' }));
  const f = s.push(Buffer.from('"a"\n'));
  assert.ok(f !== null && f.valid === false, 'no TextDecoder: stream bytes refused');
  const t = streamValidator(new Validator({ type: 'string' }));
  assert.strictEqual(t.push('"a"\n'), null, 'no TextDecoder: stream strings read');
  assert.strictEqual(t.end().valid, true);
}

// Where there is no TextDecoder, bytes are refused; text is read as before.
// The native engine reads the bytes itself and needs none.
if (mode === 'no-decoder') {
  const v = new Validator({ type: 'string' });
  assert.strictEqual(v.validateJSON(Buffer.from('"a"')).valid, false);
  if (!nativeLoaded) assert.strictEqual(v.isValid(Buffer.from('"a"')), false);
  assert.strictEqual(v.validateJSON('"a"').valid, true);
}

// The CLI reads the data file as bytes.
if (mode === '') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ata-utf8-cli-'));
  fs.writeFileSync(path.join(dir, 's.json'), '{"type":"string","maxLength":1}');
  fs.writeFileSync(path.join(dir, 'bad.json'), quoted([0xff]));
  fs.writeFileSync(path.join(dir, 'ok.json'), quoted([0xf0, 0x9f, 0x98, 0x80]));
  const run = (f) => spawnSync(process.execPath, [path.join(__dirname, '..', 'bin', 'ata.js'), 'validate', path.join(dir, 's.json'), path.join(dir, f), '--format', 'json'], { encoding: 'utf8' });
  const bad = run('bad.json');
  assert.strictEqual(bad.status, 1, 'CLI: a data file that is not UTF-8 fails');
  assert.ok(bad.stderr.includes('not valid UTF-8'), 'CLI: says why');
  assert.strictEqual(run('ok.json').status, 0, 'CLI: a valid 4-byte sequence passes');
  fs.rmSync(dir, { recursive: true });

  for (const m of ['no-eval', 'no-decoder']) {
    const c = spawnSync(process.execPath, [__filename], { env: { ...process.env, ATA_UTF8_TEST_MODE: m, ATA_UTF8_TEST_MODULE: standaloneFile, ATA_UTF8_TEST_WRITTEN: written }, encoding: 'utf8' });
    assert.strictEqual(c.status, 0, `${m} run failed:\n${c.stdout}\n${c.stderr}`);
    process.stdout.write(c.stdout);
  }
  fs.rmSync(path.dirname(standaloneFile), { recursive: true });
  fs.rmSync(written, { recursive: true });
}

console.log(`ok: bytes that are not UTF-8 refused on every byte API${mode ? ` (${mode})` : ''}, ${checked} inputs${nativeLoaded ? ', native addon loaded' : ''}`);
