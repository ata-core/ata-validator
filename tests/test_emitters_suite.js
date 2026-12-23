'use strict';

// Every case of the official suite through every standalone emitter, against
// new Validator(schema). bundleStandalone and bundleCompact missed a helper
// their length checks call (`_cpLen`) from 1.10.0 to 1.54.0 and threw on the
// first such string, because no test ran the suite through them. Each suite
// file is also bundled as one module of all its schemas, so two schemas
// sharing a module cannot collide on a name.

const assert = require('assert');
const { Validator } = require('..');
const suite = require('./suite-loader');
const aot = require('../lib/aot.js');

let blocked = false;
try { new Function('return 1')(); } catch { blocked = true; }
if (blocked) { console.log('skip: code generation is blocked, standalone modules cannot be loaded here'); process.exit(0); }

const load = (src) => { const m = { exports: {} }; new Function('module', 'exports', 'require', src)(m, m.exports, require); return m.exports; };
const counts = {};
const bad = [];
const check = (k, got, want, where) => {
  counts[k] = (counts[k] || 0) + 1;
  if (got !== want) bad.push(`${k} ${where}: got ${got}, want ${want}`);
};
// A bundle refuses a schema it cannot compile and names its index: those are
// left out and the rest bundled, until nothing is refused. A bundle refused
// for another reason (two schemas under one $id) has no source.
const bundleOf = (all, kind, schemaOf, opts) => {
  let bundled = all;
  for (;;) {
    try { return { bundled, src: Validator[kind](bundled.map(schemaOf), opts) }; } catch (e) {
      const named = /no validator could be generated for the schemas? at index (.*?)(?: and \d+ more)?: /.exec(e.message);
      if (named === null) return { bundled, src: null };
      const out = new Set(named[1].replace(/ \("(?:[^"\\]|\\.)*"\)/g, '').split(', ').map(Number));
      const kept = bundled.filter((_, i) => !out.has(i));
      assert.ok(kept.length < bundled.length, e.message);
      bundled = kept;
    }
  }
};
for (const dialect of ['draft2020-12', 'draft2019-09', 'draft7', 'draft6', 'draft4']) {
  for (const { file: f, cases } of suite.files(dialect)) {
    const groups = [];
    for (const g of cases) {
      const schema = g.schema;
      let v;
      try { v = new Validator(schema); } catch { continue; }
      groups.push({ g, schema, v });
      let mod;
      try { mod = aot.toStandaloneModule(v, { format: 'cjs' }); } catch { mod = null; }
      const m = mod ? load(mod) : null;
      for (const t of g.tests) {
        const want = v.validate(t.data).valid;
        const where = `${dialect}/${f} | ${g.description} | ${t.description}`;
        if (m) {
          let a, b;
          try { a = m.validate(t.data).valid; } catch (e) { a = 'threw ' + e.message; }
          try { b = m.isValid(t.data); } catch (e) { b = 'threw ' + e.message; }
          check('toStandaloneModule', a, want, where);
          check('toStandaloneModule isValid', b, want, where);
        }
      }
    }
    // One bundle per file, every schema in it.
    for (const kind of ['bundleStandalone', 'bundleCompact']) {
      let fns;
      const { bundled, src } = bundleOf(groups, kind, (x) => x.schema, { format: 'cjs' });
      if (src === null) continue;
      try { fns = load(src); } catch { continue; }
      bundled.forEach(({ g, v }, i) => {
        if (typeof fns[i] !== 'function') return;
        for (const t of g.tests) {
          let got;
          try { got = fns[i](t.data).valid; } catch (e) { got = 'threw ' + e.message; }
          check(kind, got, v.validate(t.data).valid, `${dialect}/${f} | ${g.description} | ${t.description}`);
        }
      });
    }
  }
}
// The format checks, asserted: each needs its own helper in the module
// (`_uri`, `_em`, the IPv6 walk), the same class of miss as `_cpLen`.
{
  const formatFiles = ['', 'optional'].flatMap((dir) => suite.files('draft2020-12', { dir, which: 'assertion' }));
  for (const { file: f, cases } of formatFiles) {
    const groups = cases.map((g) => ({ g, v: new Validator(g.schema, { assertFormat: true }) }));
    const bundleAll = (kind) => {
      const { bundled, src } = bundleOf(groups, kind, ({ g }) => g.schema, { format: 'cjs', assertFormat: true });
      const fns = load(src);
      return groups.map((x) => fns[bundled.indexOf(x)]);
    };
    const builds = {
      'format toStandaloneModule': () => groups.map(({ v }) => { const src = aot.toStandaloneModule(v, { format: 'cjs' }); if (!src) return null; const m = load(src); return (d) => m.validate(d); }),
      'format bundleStandalone': () => bundleAll('bundleStandalone'),
      'format bundleCompact': () => bundleAll('bundleCompact'),
    };
    for (const [k, build] of Object.entries(builds)) {
      const fns = build();
      groups.forEach(({ g, v }, i) => {
        if (typeof fns[i] !== 'function') return;
        for (const t of g.tests) {
          let got;
          try { got = fns[i](t.data).valid; } catch (e) { got = 'threw ' + e.message; }
          check(k, got, v.validate(t.data).valid, `${f} | ${g.description} | ${t.description}`);
        }
      });
    }
  }
}
assert.strictEqual(bad.length, 0, `${bad.length} differences, first:\n${bad.slice(0, 8).join('\n')}`);
for (const k of ['toStandaloneModule', 'bundleStandalone', 'bundleCompact']) assert.ok(counts[k] > 3000, `${k} covered only ${counts[k]} cases`);
for (const k of ['format toStandaloneModule', 'format bundleStandalone', 'format bundleCompact']) assert.ok(counts[k] > 700, `${k} covered only ${counts[k]} cases`);
console.log(`ok: the suite through every standalone emitter matches the runtime Validator (${Object.entries(counts).map(([k, n]) => `${k} ${n}`).join(', ')})`);
