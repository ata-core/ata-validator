'use strict';
// A multi-schema `ata build` whose modules share the error runtime: the
// format scanners are written once, in the runtime, and each module imports
// the ones it calls (lib/shared-scanners.js). A build
// with no runtime keeps them in each module, which imports nothing. Answers
// are the Validator's, with code generation blocked.
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { Validator } = require('..');
const { build } = require('../build');

(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ata-shared-scanners-'));
  const S = {
    a: { type: 'object', properties: { email: { type: 'string', format: 'email' }, name: { type: 'string', minLength: 2, maxLength: 8 } }, required: ['email'], additionalProperties: false },
    b: { type: 'object', properties: { id: { type: 'string', format: 'uuid' }, home: { type: 'string', format: 'uri' }, ip: { type: 'string', format: 'ipv4' } }, required: ['id'] },
    c: { type: 'object', properties: { email: { type: 'string', format: 'email' }, at: { type: 'string', format: 'date-time' }, host: { type: 'string', format: 'hostname' } } },
  };
  for (const [n, s] of Object.entries(S)) fs.writeFileSync(path.join(dir, n + '.json'), JSON.stringify(s));
  const DOCS = {
    a: [{ email: 'a@b.co', name: 'ab' }, { email: 'nope' }, { email: 'a@b.co', name: '\u{1F600}\u{1F600}' }, { email: 'a@b.co', name: '\u{1F600}' }, { name: 'abc' }, { email: 'a@b.co', x: 1 }],
    b: [{ id: '123e4567-e89b-12d3-a456-426614174000', home: 'https://example.com/a?b#c', ip: '10.0.0.1' }, { id: 'x' }, { id: '123e4567-e89b-12d3-a456-426614174000', home: 'http://exa mple.com' }, { id: '123e4567-e89b-12d3-a456-426614174000', ip: '256.0.0.1' }],
    c: [{ email: 'x@y.org', at: '2024-02-29T23:59:60Z', host: 'example.com' }, { at: '2023-02-29T00:00:00Z' }, { host: '-a.com' }, { email: '"a b"@c.d' }],
  };
  for (const [mode, out] of [['shared', 'out-shared'], ['inline', 'out-inline']]) {
    const o = path.join(dir, out);
    const r = await build({ globs: [path.join(dir, '*.json')], outDir: o, types: false, source: false, errors: mode });
    assert.strictEqual(r.failed.length, 0, JSON.stringify(r.failed));
    const files = Object.keys(S).map((n) => fs.readFileSync(path.join(o, n + '.compiled.mjs'), 'utf8'));
    if (mode === 'shared') {
      const rt = fs.readFileSync(path.join(o, 'ata-errors.mjs'), 'utf8');
      for (const name of ['_em', '_uu', '_uri', '_ip4']) assert.ok(new RegExp(`(function |const )${name}\\b`).test(rt), `the runtime declares ${name}`);
      assert.strictEqual(rt.split('function _em(').length, 2, 'the email scanner is written once');
      for (const t of files) {
        assert.ok(!/^function _em\(|^const _uuH=/m.test(t), 'a module carries a shared scanner');
        assert.ok(/^import \{ createErrors as _ataCreateErrors[^}]*\b_em\b|^import \{ createErrors as _ataCreateErrors[^}]*\b_uu\b/m.test(t) || !/_em\(|_uu\(/.test(t), 'a module calls a scanner it does not import');
      }
    } else {
      assert.ok(!fs.existsSync(path.join(o, 'ata-errors.mjs')), 'an inline build writes no runtime');
      for (const t of files) assert.ok(!/^import /m.test(t), 'an inline module imports');
    }
    // Every module's answers, verdict and error keywords, as the Validator's, with code generation blocked.
    const probe = `const D=${JSON.stringify(DOCS)};const out={};for(const n of ${JSON.stringify(Object.keys(S))}){const m=await import(${JSON.stringify(require('url').pathToFileURL(o).href)}+'/'+n+'.compiled.mjs');out[n]=D[n].map((d)=>{const r=m.validate(d);return [m.isValid(d),r.valid,(r.errors||[]).map((e)=>e.keyword+e.instancePath)]})}console.log(JSON.stringify(out))`;
    const p = spawnSync(process.execPath, ['--disallow-code-generation-from-strings', '--input-type=module', '-e', probe], { encoding: 'utf8' });
    assert.strictEqual(p.status, 0, p.stderr);
    const got = JSON.parse(p.stdout);
    for (const [n, docs] of Object.entries(DOCS)) {
      const v = new Validator(S[n]);
      docs.forEach((d, i) => { const w = v.validate(d); assert.deepStrictEqual(got[n][i], [w.valid, w.valid, (w.errors || []).map((e) => e.keyword + e.instancePath)], `${mode} ${n} ${JSON.stringify(d)}`); });
    }
  }
  fs.rmSync(dir, { recursive: true, force: true });
  console.log('ok: a shared build writes each scanner once in its runtime and the modules import them; an inline build carries them; answers are the Validator\'s with code generation blocked');
})().catch((e) => { console.error(e); process.exit(1); });
