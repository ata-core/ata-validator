'use strict';
// A small schema's twin (lib/codegen-engine.js SmallTwin) answers the first
// calls of a validator once a process has met sixteen schemas. What a caller
// sees must not depend on it: this runs tests/_one_program_twin_dump.js with
// the twin on and with it off (ATA_NO_SMALL_TWIN=1), each in a process of its
// own so neither fills the other's compile cache, and compares everything the
// dump writes: the verdict of every call, every error list with every field in
// order, `_ataRaw()`, the JSON form, and isValidObject, validateJSON,
// isValidJSON, validateAndParse, parse and addSchema after a first rejection.
//
// The dump covers every case of the six suites, required and format
// assertion, with rich errors and with `richErrors: false`, each validator's
// first call a rejection, read at once in one of three orders or held unread
// until the validator has compiled; the first rejection at call 1, 16, 63, 64
// and 65 on the 2020-12 cases, on to call 140; and by-hand schemas with
// errorMessage and the options that keep a validator off the twin (abortEarly,
// verbose); and the compat entry with and without allErrors. The first
// validators of each process are the sixteen before the twin and the ones
// just after it.
//
// Run with Object.prototype as it is, frozen and not extensible, and with code
// generation refused (no twin there: the control). The prototype ask matrix
// is run here once more with the twin on.
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, spawnSync } = require('child_process');

assert.notStrictEqual(process.env.ATA_NO_SMALL_TWIN, '1', 'this test must run with the small-schema twin on');
const root = path.join(__dirname, '..');
const dump = path.join(__dirname, '_one_program_twin_dump.js');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ata-one-program-'));
process.on('exit', () => fs.rmSync(tmp, { recursive: true, force: true }));
const isBun = typeof Bun !== 'undefined';

function run (label, flags, args, twin) {
  const env = { ...process.env };
  if (twin) delete env.ATA_NO_SMALL_TWIN; else env.ATA_NO_SMALL_TWIN = '1';
  const out = path.join(tmp, `${label}-${twin ? 'on' : 'off'}.txt`);
  return new Promise((resolve, reject) => {
    const p = spawn(process.execPath, [...flags, dump, out, ...args], { cwd: root, env, stdio: ['ignore', 'inherit', 'inherit'] });
    p.on('exit', (code) => code === 0 ? resolve(out) : reject(new Error(`${label} (twin ${twin ? 'on' : 'off'}) exited ${code}`)));
  });
}

function firstDifference (a, b) {
  const la = fs.readFileSync(a, 'utf8').split('\n'); const lb = fs.readFileSync(b, 'utf8').split('\n');
  for (let i = 0; i < Math.max(la.length, lb.length); i++) {
    if (la[i] !== lb[i]) return `line ${i + 1}\n  twin on:  ${String(la[i]).slice(0, 600)}\n  twin off: ${String(lb[i]).slice(0, 600)}`;
  }
  return null;
}

const configs = [
  { label: 'prototype-open', flags: [], args: ['none'], floor: 2000 },
  { label: 'prototype-frozen', flags: [], args: ['frozen'], floor: 2000 },
  { label: 'prototype-not-extensible', flags: [], args: ['sealed'], floor: 2000 },
];
// Code generation refused: no twin is made, both runs are the interpreted
// engine. Bun has no such flag.
if (!isBun) configs.push({ label: 'no-code-generation', flags: ['--disallow-code-generation-from-strings'], args: ['none'], floor: 0, exact: true });

(async () => {
  const results = await Promise.all(configs.map(async (c) => [c, await run(c.label, c.flags, c.args, true), await run(c.label, c.flags, c.args, false)]));
  for (const [c, on, off] of results) {
    const twins = Number(fs.readFileSync(on + '.twin', 'utf8'));
    const offTwins = Number(fs.readFileSync(off + '.twin', 'utf8'));
    assert.strictEqual(offTwins, 0, `${c.label}: validators on the twin with ATA_NO_SMALL_TWIN=1`);
    if (c.exact) assert.strictEqual(twins, 0, `${c.label}: a twin where code generation is refused`);
    else assert.ok(twins >= c.floor, `${c.label}: only ${twins} validators met their first rejection on the twin (floor ${c.floor}), so the comparison did not exercise it`);
    const diff = firstDifference(on, off);
    assert.strictEqual(diff, null, `${c.label}: what a caller sees differs with the twin on: ${diff}`);
    const lines = fs.readFileSync(on, 'utf8').split('\n').length - 1;
    console.log(`ok: ${c.label}, ${lines} answers the same with the twin on and off, ${twins} validators met their first rejection on the twin`);
  }
  // The prototype ask matrix, with the twin on.
  const env = { ...process.env }; delete env.ATA_NO_SMALL_TWIN;
  const m = spawnSync(process.execPath, [path.join(__dirname, 'test_prototype_ask_matrix.js')], { cwd: root, env, encoding: 'utf8' });
  assert.strictEqual(m.status, 0, `the prototype ask matrix with the twin on: ${m.stdout}${m.stderr}`);
  console.log('ok: the prototype ask matrix with the twin on');
})().catch((e) => { console.error(e); process.exit(1); });
