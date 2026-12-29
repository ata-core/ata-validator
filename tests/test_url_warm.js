'use strict';
// format: url on a URL with Latin-1 letters, past the point where V8
// optimises the check. Node 20.20.2 and 22.24.0 answer URL.canParse false
// for such a URL once the call is optimised (about 2,400 to 3,000 calls in)
// while the constructor parses it, so a check that took canParse's false
// rejected it from then on. Each site of the check is called 8,000 times on
// the same strings: the interpreted check (lib/formats.js), the table core's
// piece, the kernel the build modules read, and the Node Validator with and
// without generated code.
const assert = require('assert');
const path = require('path');
const { pathToFileURL } = require('url');
const ROOT = path.join(__dirname, '..');
const GOOD = ['https://münchen.de/ü', 'http://café.fr/crème?brûlée=1', 'https://straße.de/ä#ö'];
const BAD = ['https://ex ample.com/ü', 'http://[ü]/'];
const N = 8000;
const run = (label, check) => {
  for (let i = 0; i < N; i++) {
    for (const s of GOOD) if (check(s) !== true) assert.fail(`${label}: ${JSON.stringify(s)} rejected at call ${i}`);
    for (const s of BAD) if (check(s) !== false) assert.fail(`${label}: ${JSON.stringify(s)} accepted at call ${i}`);
  }
};
(async () => {
  for (const s of GOOD) assert.ok(!!new URL(s), s);
  run('lib/formats.js', require(path.join(ROOT, 'lib/formats.js')).url);
  const piece = await import(pathToFileURL(path.join(ROOT, 'lib/features/formatUrl.mjs')).href);
  run('lib/features/formatUrl.mjs', Object.values(piece)[0].checks.url);
  const kernel = await import(pathToFileURL(path.join(ROOT, 'lib/kernels/formats/_url.mjs')).href);
  run('lib/kernels/formats/_url.mjs', kernel._url);
  const { Validator } = require(path.join(ROOT, 'index.js'));
  for (const engine of [undefined, 'interpreter']) {
    const v = new Validator({ type: 'string', format: 'url' }, engine ? { engine } : {});
    run('Validator' + (engine ? ', interpreter' : ''), (s) => v.validate(s).valid);
  }
  console.log(`ok: format url on ${GOOD.length} URLs with Latin-1 letters and ${BAD.length} it rejects, ${N} calls each on five sites, Node ${process.versions.node}`);
})().catch((e) => { console.error(e); process.exit(1); });
