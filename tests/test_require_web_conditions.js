'use strict';

// require() of the package under the `browser` and `edge-light` conditions in a
// loader that is not a bundler and cannot require an ES module. Jest is one: its
// jsdom environment sets `browser`, its edge environment `edge-light`, and
// neither sets `module`. 2.0.0-rc.2 gave them index.v2.browser.js, which
// requires an ES module, and the test file did not load.
//
// Node resolves with the same conditions here, and with require() of ES modules
// turned off. A bundler sets `module` and keeps the 2.0 entry.

const assert = require('node:assert');
const { spawnSync } = require('node:child_process');
const path = require('node:path');

const root = path.join(__dirname, '..');
const flag = '--no-experimental-require-module';
const flags = process.allowedNodeEnvironmentFlags.has(flag) ? [flag] : [];
const run = (conditions, code) => spawnSync(process.execPath, [...conditions.flatMap((c) => ['-C', c]), ...flags, '-e', code], { cwd: root, encoding: 'utf8' });

const ask = (spec) => `
const { Validator } = require(${JSON.stringify(spec)});
const v = new Validator({ type: 'object', required: ['email'], properties: { email: { type: 'string', format: 'email' } } });
const bad = v.validate({ email: 'x' });
console.log(JSON.stringify([require.resolve(${JSON.stringify(spec)}).split(/[\\\\/]/).pop(), v.validate({ email: 'a@b.co' }).valid, bad.valid, bad.errors[0].keyword]));`;

// The CommonJS file 1.x named for the root, and the same for ata-validator/lite,
// which is another name for the root in 2.0.
for (const [spec, condition, file] of [
  ['ata-validator', 'browser', 'index.js'],
  ['ata-validator', 'edge-light', 'index.edge.js'],
  ['ata-validator/lite', 'browser', 'index.js'],
  ['ata-validator/lite', 'edge-light', 'index.edge.js'],
]) {
  const r = run([condition], ask(spec));
  assert.strictEqual(r.status, 0, `${spec} under ${condition}: ${r.stderr}`);
  assert.deepStrictEqual(JSON.parse(r.stdout), [file, true, false, 'format'], `${spec} under ${condition}`);
  const b = run([condition, 'module'], `console.log(require.resolve(${JSON.stringify(spec)}))`);
  assert.strictEqual(path.basename(b.stdout.trim()), 'index.v2.browser.js', `${spec} under ${condition} and module: ${b.stderr}`);
}
console.log('ok: require() under browser and edge-light loads with no require() of ES modules, and a bundler gets the 2.0 entry');
