'use strict';
// The reproductions the two advisories of 2026-12-30 list for the 2.0 release
// candidates (GHSA-vp8v-675w-9pxm, GHSA-hf6g-ch38-73g4), each held to a
// refusal or to an answer. Run with the native engine where one is built and
// again without it (ATA_NO_NATIVE=1), since the candidates differed by that.
const assert = require('node:assert');
const cp = require('node:child_process');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

if (process.argv[2] !== 'run') {
  for (const env of [{}, { ATA_NO_NATIVE: '1' }]) {
    const r = cp.spawnSync(process.execPath, [__filename, 'run'], { encoding: 'utf8', timeout: 120000, env: { ...process.env, ...env } });
    assert.strictEqual(r.status, 0, `${env.ATA_NO_NATIVE ? 'without' : 'with'} the native engine:\n${r.stdout}${r.stderr}`);
    process.stdout.write(r.stdout);
  }
  return;
}

const root = path.join(__dirname, '..');
const { Validator } = require('..');
const native = !!require('../lib/native-load.js')();
let n = 0;
const refused = (what, f) => { let a; try { a = f(); } catch (e) { a = false; } assert.strictEqual(a && a.valid !== undefined ? a.valid : a, false, what); n++; };

// Text that is not JSON: one letter after the last number.
const doc = (len) => '{"a":"' + 'x'.repeat(len - 16) + '","b":12x}';
const obj = new Validator({ type: 'object' });
for (const len of [56, 8191, 8192, 8214, 70000]) {
  assert.strictEqual(doc(len).length, len);
  refused(`isValidJSON(text ${len})`, () => obj.isValidJSON(doc(len)));
  refused(`validateJSON(text ${len})`, () => obj.validateJSON(doc(len)));
  refused(`isValidJSON(bytes ${len})`, () => obj.isValidJSON(Buffer.from(doc(len))));
  refused(`validateJSON(bytes ${len})`, () => obj.validateJSON(Buffer.from(doc(len))));
  refused(`isValid(bytes ${len})`, () => obj.isValid(Buffer.from(doc(len))));
  refused(`isValid(text ${len})`, () => obj.isValid(doc(len)));
}
// A leading byte order mark, and a letter after a long integer.
const any = new Validator({});
refused('isValid(EF BB BF 31)', () => any.isValid(Buffer.from([0xef, 0xbb, 0xbf, 0x31])));
refused('isValid(21 digits and a letter)', () => any.isValid(Buffer.from('123456789123456789123x')));
// Bytes that are not UTF-8.
const one = new Validator({ type: 'string', maxLength: 1 }), bad = Buffer.from([0x22, 0xff, 0x22]);
refused('isValidJSON(22 FF 22)', () => one.isValidJSON(bad));
refused('validateJSON(22 FF 22)', () => one.validateJSON(bad));
refused('isValid(22 FF 22)', () => one.isValid(bad));

// The two patterns, on every entry that runs the linear engine. Each stall
// case runs in a child with a limit: before the fix it never answered.
const STALL = '^(a|a)*(){99999999999999999999}$', CLASS = '^([^a-\\d]+)+$';
const u = (f) => JSON.stringify(pathToFileURL(path.join(root, f)).href);
const ask = (code) => { const r = cp.spawnSync(process.execPath, ['--input-type=module', '-e', code], { encoding: 'utf8', timeout: 20000 }); assert.ok(!r.error, 'no answer in 20 s: ' + code.slice(0, 120)); assert.strictEqual(r.status, 0, r.stderr); n++; return r.stdout.trim(); };
const S = JSON.stringify(STALL), C = JSON.stringify(CLASS);
const entries = {
  node: (p, v) => `import {createRequire} from 'node:module';const {Validator}=createRequire(import.meta.url)(${JSON.stringify(root)});console.log(new Validator({type:'string',pattern:${p}}).validate(${v}).valid)`,
  'root browser': (p, v) => `const {Validator}=await import(${u('index.v2.browser.mjs')});console.log(new Validator({type:'string',pattern:${p}}).validate(${v}).valid)`,
  'v1 browser': (p, v) => `const {Validator}=await import(${u('index.browser.mjs')});console.log(new Validator({type:'string',pattern:${p}}).validate(${v}).valid)`,
  web: (p, v) => `const {compile}=await import(${u('lib/core/table/web.mjs')});const {pattern}=await import(${u('lib/core/table/pieces/pattern.mjs')});const {patterns}=await import(${u('lib/core/table/pieces/patterns.mjs')});console.log(compile({type:'string',pattern:${p}},{pieces:[pattern,patterns]}).isValid(${v}))`,
  'built module': (p, v) => `import {createRequire} from 'node:module';import fs from 'node:fs';import os from 'node:os';import path from 'node:path';import {pathToFileURL} from 'node:url';const {toStandaloneModule}=createRequire(import.meta.url)(${JSON.stringify(path.join(root, 'build.js'))});const src=toStandaloneModule({type:'string',pattern:${p}},{format:'esm'});const f=path.join(fs.mkdtempSync(path.join(os.tmpdir(),'ata-adv-')),'m.mjs');fs.writeFileSync(f,src);const m=await import(pathToFileURL(f).href);console.log(m.isValid(${v}))`,
};
for (const [name, code] of Object.entries(entries)) {
  assert.strictEqual(ask(code(S, '"aaaa"')), 'true', `${name}: the counted repeat of an empty group answers`);
  assert.strictEqual(ask(code(S, '"aab"')), 'false', `${name}: and still refuses what it does not match`);
  assert.strictEqual(ask(code(C, '"a5"')), 'false', `${name}: [^a-\\d] refuses "a5"`);
  assert.strictEqual(ask(code(C, '"xy"')), 'true', `${name}: [^a-\\d] accepts "xy"`);
}
console.log(`ok: ${n} reproductions of the two advisories are refused or answered, ${native ? 'with' : 'without'} the native engine`);
