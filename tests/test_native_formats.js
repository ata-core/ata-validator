'use strict';

// The native engine checks seven formats itself (lib/buffer-gate.js
// NATIVE_FORMATS); every other format sends the schema through validate().
// Those seven must answer as lib/formats.js does, or the buffer APIs accept
// what validate() rejects. They did not: an address with a doubled dot, a
// date of 2020-02-30, a URI with a non-ASCII host, an IPv4 octet with a
// leading zero, a hostname ending in a hyphen. This holds the two to the same
// answer on the official suite's strings, mutations of them, and random text.
// Skipped without the addon.

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const suite = require('./suite-loader.js');
const core = require('../lib/validator-core.js');
// The core is loaded here without an entry, so it is given its platform.
core._internals.host = require('../lib/host.js');
const F = require('../lib/formats.js');

const native = core._internals.getNative();
if (!native) {
  console.log('skip: native addon not loaded');
  process.exit(0);
}

// `hostname` left the native set in 1.64.0: lib/formats.js holds its `xn--`
// labels to IDNA2008 and the native check does not, so lib/buffer-gate.js
// sends a schema with it to validate().
const FORMATS = ['email', 'date', 'uri', 'uuid', 'ipv4', 'ipv6'];

const samples = new Set();
// Every string the suite tests with, in any dialect, required, optional and
// proposals, format-assertion cases included.
if (suite.HAVE_SUITE) {
  const proposals = path.join(suite.ROOT, 'proposals');
  const dirs = ['', 'optional'].concat(fs.existsSync(proposals)
    ? fs.readdirSync(proposals, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => 'proposals/' + e.name)
    : []);
  for (const dialect of Object.keys(suite.DIALECTS)) {
    for (const dir of dirs) {
      for (const c of suite.cases(dialect, { dir, which: 'all' })) for (const t of c.tests || []) if (typeof t.data === 'string') samples.add(t.data);
    }
  }
}
for (const s of [...samples]) { samples.add(s + 'x'); samples.add('\u00e9' + s); samples.add(s.slice(1)); samples.add(s.toUpperCase()); }

const alpha = 'abcAB09.:-@[]/%?#_~!$&\'()*+,;=" \\vV2585\u00e9xzfF0123456789:::';
const seeds = ['a@b.co', 'x.y+z@ex-ample.com', '"q"@h.io', 'u@[1.2.3.4]', 'u@[IPv6:::1]', '2020-02-29', 'http://a.b/c?d#e', 'urn:x:y',
  'http://[::1]:80/', 'http://[v1.x]/', 'http://[fe80::1%25eth0]/', '1.2.3.4', '::ffff:1.2.3.4', 'fe80::1', 'a-b.c', '3f1c2a9e-8b7d-4c6e-9f0a-1b2c3d4e5f60'];
let seed = 7;
const rnd = (n) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % n; };
for (let i = 0; i < 20000; i++) {
  if (rnd(4) === 0) { samples.add(Array.from({ length: rnd(20) }, () => alpha[rnd(alpha.length)]).join('')); continue; }
  const a = [...seeds[rnd(seeds.length)]];
  for (let k = 1 + rnd(3); k > 0; k--) {
    const op = rnd(3), p = rnd(a.length + 1);
    if (op === 0) a.splice(p, 0, alpha[rnd(alpha.length)]); else if (op === 1) a.splice(p, 1); else a[p] = alpha[rnd(alpha.length)];
  }
  samples.add(a.join(''));
}

let checks = 0;
let left = 0;
for (const f of FORMATS) {
  const slot = native.fastRegister(JSON.stringify({ type: 'string', format: f }));
  for (const s of samples) {
    const got = native.rawFastValidate(slot, Buffer.from(JSON.stringify(s)));
    // null: the addon leaves the document to the JS path, which it does for a
    // surrogate escape outside a pair (simdjson refuses those) and nothing else here.
    if (got === null) {
      assert.ok(/[\ud800-\udfff]/.test(s.replace(/[\ud800-\udbff][\udc00-\udfff]/g, '')), `format ${f}: native null for ${JSON.stringify(s)}`);
      left++;
      continue;
    }
    assert.strictEqual(got, !!F[f](s), `format ${f}: native ${got} for ${JSON.stringify(s)}`);
    checks++;
  }
}
console.log(`ok: the native format checks answer as lib/formats.js on ${checks} strings across ${FORMATS.length} formats (${left} with a lone surrogate left to the JS path)`);
