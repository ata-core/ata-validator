'use strict';

// The edge entry (index.edge.js): what `ata-validator` resolves to in
// Cloudflare Workers (the `workerd` export condition) and Vercel Edge
// (`edge-light`), where generated code cannot run. It must export what the
// full package exports, answer as the full package answers in such a
// runtime, and leave the code generator out of a bundle.

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const root = path.resolve(__dirname, '..');

// The same names as the full package.
{
  const out = spawnSync(process.execPath, ['-e', `
    const full = Object.keys(require(${JSON.stringify(root)})).sort();
    console.log(JSON.stringify(full));
  `], { encoding: 'utf8' });
  const edge = spawnSync(process.execPath, ['-e', `console.log(JSON.stringify(Object.keys(require(${JSON.stringify(path.join(root, 'index.edge.js'))})).sort()))`], { encoding: 'utf8' });
  assert.strictEqual(edge.stdout.trim(), out.stdout.trim(), 'the edge entry exports what the full package exports');
  const esm = spawnSync(process.execPath, ['--input-type=module', '-e', `
    const a = Object.keys(await import(${JSON.stringify(require('url').pathToFileURL(path.join(root, 'index.mjs')).href)})).sort(), b = Object.keys(await import(${JSON.stringify(require('url').pathToFileURL(path.join(root, 'index.edge.mjs')).href)})).sort();
    console.log(JSON.stringify(a) === JSON.stringify(b));
  `], { encoding: 'utf8' });
  assert.strictEqual(esm.stdout.trim(), 'true', esm.stderr);
  console.log('ok: the edge entry exports the full package\'s names, in CommonJS and ESM');
}

// With code generation blocked, as in those runtimes, the edge entry answers
// the official suite as the full package does: verdicts and errors, through
// validate, isValidObject and validateJSON.
{
  const script = (entry) => `
    const { Validator } = require(${JSON.stringify(root)} + '/' + ${JSON.stringify(entry)});
    const suite = require(${JSON.stringify(path.join(root, 'tests/suite-loader.js'))});
    const out = [];
    for (const dia of ['draft2020-12', 'draft7']) {
      for (const g of suite.cases(dia)) {
        const schema = g.schema;
        let v; try { v = new Validator(schema); } catch (e) { out.push('ctor ' + e.message); continue; }
        for (const t of g.tests) {
          const r = v.validate(JSON.parse(JSON.stringify(t.data)));
          out.push(JSON.stringify([r.valid, r.valid ? [] : r.errors.map((e) => [e.code, e.keyword, e.instancePath, e.schemaPath, e.message]), v.isValidObject(JSON.parse(JSON.stringify(t.data))), v.validateJSON(JSON.stringify(t.data)).valid]));
        }
      }
    }
    console.log(out.length + '\\n' + require('crypto').createHash('sha256').update(out.join('\\n')).digest('hex'));
  `;
  const env = { ...process.env, ATA_NO_NATIVE: '1' };
  const full = spawnSync(process.execPath, ['--disallow-code-generation-from-strings', '-e', script('index.js')], { encoding: 'utf8', env, maxBuffer: 1 << 26 });
  const edge = spawnSync(process.execPath, ['--disallow-code-generation-from-strings', '-e', script('index.edge.js')], { encoding: 'utf8', env, maxBuffer: 1 << 26 });
  assert.strictEqual(full.status, 0, full.stderr);
  assert.strictEqual(edge.status, 0, edge.stderr);
  const [n] = full.stdout.trim().split('\n');
  assert.ok(+n > 2000, `too few cases: ${n}`);
  assert.strictEqual(edge.stdout.trim(), full.stdout.trim(), 'the edge entry answers as the full package does with code generation blocked');
  console.log(`ok: with code generation blocked the edge entry answers ${n} suite cases as the full package does`);
}

// Modules from `ata build` load through it, and the emitters say where they are.
{
  const out = spawnSync(process.execPath, ['--disallow-code-generation-from-strings', '-e', `
    const { Validator } = require(${JSON.stringify(path.join(root, 'index.edge.js'))});
    const s = { type: 'object', properties: { n: { type: 'integer' } }, required: ['n'] };
    const mod = { boolFn: (d) => d !== null && typeof d === 'object' && Number.isInteger(d.n), errFn: (d) => ({ valid: false, errors: [{ keyword: 'required', instancePath: '', message: 'm' }] }) };
    const v = Validator.fromStandalone(mod, s);
    let emit; try { Validator.bundle([s]); emit = 'ran'; } catch (e) { emit = e.message.includes('ata-validator/aot') ? 'points to aot' : e.message; }
    console.log(JSON.stringify([v.validate({ n: 1 }).valid, v.validate({}).valid, emit]));
  `], { encoding: 'utf8' });
  assert.strictEqual(out.stdout.trim(), '[true,false,"points to aot"]', out.stderr || out.stdout);
  console.log('ok: modules from ata build load through the edge entry; the emitters point to ata-validator/aot');
}

// From 2.0 the browser and the worker conditions of the package name the 2.0
// browser entry (index.v2.browser.mjs, the Validator on the web engine); the
// 1.x edge entry (index.edge.mjs) is still in the package, and is bundled
// here by its path with the conditions a Workers build uses, to keep the
// size it had.
{
  let esbuild;
  try { esbuild = require('esbuild'); } catch { console.log('skip: esbuild is not installed'); return; }
  const entry = path.join(root, 'tests', '.edge-entry-probe.mjs');
  const named = path.join(root, 'tests', '.edge-entry-named.mjs');
  fs.writeFileSync(named, "import { Validator } from 'ata-validator'\nglobalThis.V = Validator\n");
  fs.writeFileSync(entry, "import { Validator } from '../index.edge.mjs'\nglobalThis.V = Validator\n");
  try {
    const build = (conditions, platform, from = entry) => esbuild.buildSync({ entryPoints: [from], bundle: true, minify: true, format: 'esm', ...(platform ? { platform } : {}), conditions, mainFields: ['browser', 'module', 'main'], write: false, metafile: true, logLevel: 'silent'});
    const worker = build(['workerd', 'worker', 'browser'], 'neutral');
    // Inputs a bundler shook out entirely are listed with no bytes in the output.
    const shipped = (r) => Object.entries(Object.values(r.metafile.outputs)[0].inputs).filter(([, v]) => v.bytesInOutput > 0).map(([k]) => k);
    const inputs = shipped(worker);
    assert.ok(inputs.some((k) => /index\.edge\.m?js$/.test(k)), 'the 1.x edge entry, by its path');
    // One engine under the worker conditions: the browser entry's Validator,
    // the same bytes however the bundle is built. The neutral platform is
    // what the docs figure before this was built with (51307 bytes, two
    // engines and nine files that only the `browser` field kept out of a
    // wrangler build, which was 43951); the platform left unset is what
    // wrangler hands esbuild.
    const gz = (r) => require('zlib').gzipSync(r.outputFiles[0].contents, { level: 9 }).length;
    // The files of the package in the root import's bundle.
    const ENTRY_FILES = ['lib/core/table/engine.mjs', 'lib/core/table/entry.mjs', 'lib/core/table/kw.mjs', 'lib/core/table/table.mjs'];
    const sizes = new Set(); const smalls = new Set();
    const V2 = "import { Validator } from 'ata-validator/v2'\nglobalThis.V = Validator\n";
    const ROOT = "import { Validator } from 'ata-validator'\nglobalThis.V = Validator\n";
    for (const c of ['workerd', 'edge-light']) {
      for (const platform of ['neutral', undefined]) {
        fs.writeFileSync(named, V2);
        const small = build([c, 'worker', 'browser'], platform, named);
        assert.deepStrictEqual(shipped(small).filter((k) => /(^|\/)lib\//.test(k)).map((k) => k.replace(/^.*lib\//, 'lib/')).sort(), ENTRY_FILES, `ata-validator/v2 is the engine alone in a ${c} bundle`);
        smalls.add(gz(small));
        fs.writeFileSync(named, ROOT);
        const w2 = build([c, 'worker', 'browser'], platform, named);
        const in2 = shipped(w2);
        // The entry file is one re-export, which leaves no bytes of its own.
        assert.ok(Object.keys(Object.values(w2.metafile.outputs)[0].inputs).some((k) => /index\.v2\.browser\.mjs$/.test(k)), `the ${c} condition selects the 2.0 browser entry`);
        // One engine that generates no code, with every piece a schema may
        // need (lib/core/table/whole.mjs); ata-validator/v2 above is the
        // same Validator and no other file of the package.
        for (const k of in2) assert.ok(!/js-compiler|codegen-engine|interpreter-core|validator-core|native-codes|native-message|lib\/core\/(verdict|feature|engine)/.test(k), `${k} is not in a ${c} bundle`);
        sizes.add(gz(w2));
      }
    }
    sizes.add(gz(build(['browser'], 'browser', named)));
    assert.strictEqual(sizes.size, 1, `the root import is one size under browser, workerd and edge-light, neutral platform or unset: ${[...sizes].join(', ')}`);
    const size2 = [...smalls][0];
    assert.strictEqual(smalls.size, 1, `ata-validator/v2 is one size however it is built: ${[...smalls].join(', ')}`);
    // 10110 bytes (10100 measured with the web engine of
    // perf/v2-web-shapes-2 merged in, 8115 of them the engine alone; 9587
    // before, with no format checks: the eight common ones
    // are the formats and uri pieces again. 10603 with them as expressions,
    // 12810 with them as their pieces' scanners; 9583 before the entry carried
    // them and before the idn hint fix, 9632 before the addSchema message lost its
    // second half and a format check was assigned where it was defined; 9232 before Standard Schema was put back into
    // the entry and each refusal named its import line). It was 26838 on the small engine with
    // every schema-decided group wired in (index.v2.full.mjs), which the web
    // engine replaced as the entry. The 1.x edge entry below is 68856.
    // 10106 measured with the 1.x fixes since 1.66.0 brought over
    // (dependentRequired and dependentSchemas in the web engine then).
    // 10105 (10104 measured on the 2.0.0-rc.1 tree): the numeric keywords
    // applied to every number, finite or not, in the web engine then.
    // 10108 (10107 measured) with the name of the url format.
    // 5797 (5796 measured) on the table core (lib/core/table/), which
    // replaced the web engine as the entry. 5818 (5817 measured) with lax
    // named in the refusal of a reference that resolves to nothing.
    // 5881 (5880 measured): +63 for refusing bytes that are not UTF-8.
    // 6008 (6007 measured): the exact multipleOf rule in place of a quotient with a tolerance, which
    // passed 8.75000000000001 for 0.25: a wrong accept, not a speed trade.
    // 6003 (6002 measured).
    // 6148 (6147 measured): the object walk's shortcuts, tests/test_table_walk_shortcuts.mjs.
    // 6160 (6159 measured): a `$ref` fragment that does not decode is taken as
    // written, tests/test_ref_fragment.js.
    // 6171 (6170 measured): the reason a hostname check carries is read where the error is made.
    assert.ok(size2 < 6171, `ata-validator/v2 is ${size2} bytes gzipped, over 6171`);
    console.log(`ok: browser, workerd and edge-light resolve to the 2.0 browser entry, ${[...sizes][0]} bytes gzipped however it is built; ata-validator/v2, the table core alone, ${size2}`);
    // The Validator with the verdict core as a second engine is an export of
    // its own, and was what the worker conditions named. 44200 bytes
    // (44154 measured; a wrangler build of the worker conditions was 43951).
    {
      fs.writeFileSync(named, "import { Validator } from 'ata-validator/v2/verdict-core'\nglobalThis.V = Validator\n");
      const a = build(['workerd', 'worker', 'browser'], 'neutral', named), b = build(['browser'], 'browser', named);
      assert.ok(shipped(a).some((k) => /lib\/core\/verdict\.js$/.test(k)), 'ata-validator/v2/verdict-core carries the verdict core');
      assert.deepStrictEqual(shipped(a).sort(), shipped(b).sort(), 'the same files on the neutral and the browser platform');
      // 44170 (44160 measured) with the two changes noted above. 44190
      // (44182 measured) with the hostname walk on a class table and the
      // email local part read to 65 characters at most (lib/formats.js).
      // 44810 (44799 measured) with the 1.x fixes since 1.66.0 brought over:
      // uniqueItems under hash collisions settles a bucket past 64 after the
      // loop (lib/unique-dup.js, which the verdict core carries), 570 bytes;
      // dependentRequired and dependentSchemas read a key holding undefined
      // as required does, 40; useDefaults fills such a key, 7.
      // 44798 (44797 measured on the 2.0.0-rc.1 tree): the numeric keywords
      // applied to every number, finite or not, in the verdict core. 44737
      // with the email local-part table and the uri walk's class table built
      // from strings (lib/formats.js, lib/uri-core.js). 44941 (44940
      // measured) with uniqueItems on an array of numbers checked through an
      // open-addressing table of indices (_uqn in lib/unique-items.js). 45037
      // (45036 measured) with the same table for the duplicate pair (_uqnp).
      // 45165 (45164 measured) with the url format check.
      // 45209 (45208 measured) with use() refusing by name a feature it does not take.
      // 45223 (45222 measured): an error's params are a copy per schema node,
      // not the schema's own value (the error params fix).
      // 45282 (45279 measured): +59 for refusing bytes that are not UTF-8.
      // 45532 (45531 measured): the exact multipleOf rule and the format
      // grammars of uri-template, idn-email and iri.
      // 45575 (45574 measured, 45519 before): a schema with a keyword for-in
      // does not name goes to the small engine. It was a wrong accept.
      // 45960 (45952 measured): a schema rewritten for an older spelling keeps
      // the keywords that listing a node does not give. It was a wrong accept.
      // 45987 (45986 measured, 45908 before): the pattern engine's bounds, see
      // tests/test_pattern_engine_bounds.js.
      // 45990 (45989 measured): uniqueItems of plain values adds each to the
      // set and reads its size, one operation where it was two.
      // 45933 (45932 measured): the fixes that moved the root entry, see
      // tests/test_whole_entry.mjs, and what nothing read taken out.
      assert.ok(gz(a) < 45933, `ata-validator/v2/verdict-core is ${gz(a)} bytes gzipped, over 45933`);
      console.log(`ok: ata-validator/v2/verdict-core, ${gz(a)} bytes gzipped`);
      // The plugin's core with no feature registered. 15400 bytes (15354
      // measured; 15257 before), 97 of them the same refusal.
      fs.writeFileSync(named, "import { Validator } from 'ata-validator/v2/plugin-core'\nglobalThis.V = Validator\n");
      const p = gz(build(['browser'], 'browser', named));
      // 15360: the same bytes after the change of mechanism.
      // 15375 (15368 measured): the core hands the defaults pass its pattern
      // test (hooks.plain, lib/group-hooks.js), so that lib/defaults-core.js requires
      // no engine and a page on the web entry carries the pass without
      // lib/engine-shared-core.js, 5684 minified bytes there. 14 bytes here.
      // 15390 (15383 measured; 15366 before): dependentRequired and
      // dependentSchemas read a key holding undefined as required does in
      // the small engine (lib/engine-small.js), brought from 1.x.
      // 15381 (15380 measured on the 2.0.0-rc.1 tree): the numeric keywords
      // applied to every number, finite or not, in the small engine.
      // 15383 (15382 measured) with the url format.
      // 15430 (15429 measured) with use() refusing by name a feature it does not take.
      // 15493 (5880 measured): +63 for refusing bytes that are not UTF-8.
      assert.ok(p < 15493, `the plugin core is ${p} bytes gzipped, over 15493`);
      console.log(`ok: the plugin core, ${p} bytes gzipped`);
      fs.writeFileSync(named, "import { Validator } from 'ata-validator'\nglobalThis.V = Validator\n");
    }
    assert.ok(!inputs.some((k) => /ts-gen|render-pretty|output-format|describe-schema/.test(k)), 'tools the application does not import stay out');
    assert.ok(!inputs.some((k) => /js-compiler|codegen-engine/.test(k)), 'no code generator in a Workers bundle');
    const size = require('zlib').gzipSync(worker.outputFiles[0].contents, { level: 9 }).length;
    // 52.5 KB measured when the tools became separate imports (60.7 before).
    // 57 KB with plain linear patterns on the platform RegExp in the
    // interpreted engine, the engine here (lib/interpreter-core.js): 57151
    // to 57564 bytes, a form's first check 3.83 to 3.49 ms on lite's engine.
    // 58 KB with defaults filled through `$ref`, `allOf` and array elements
    // (lib/defaults.js), a guard against a schema whose object default
    // refers back to an enclosing schema, and the lazy errors for a schema
    // with defaults: 58521 bytes.
    // 60 KB with the fixes from an outside scan that land in the interpreted
    // engine and the defaults pass (see tests/test_lite_bundle_size.js for
    // the list): 60787 bytes.
    // 61 KB (61614 measured): hidden listed properties read on every
    // interpreter path and addSchema() refused after the verdict-only
    // compile, 314 bytes gzipped (tests/test_lite_bundle_size.js has the
    // same note).
    // 61.2 KB (62625 measured): schema nodes without rare keywords as
    // LeafPlans, 20% less memory per compiled schema for 307 bytes
    // (tests/test_lite_bundle_size.js has the same note).
    // 61.5 KB (62919 measured): the tagged-union branch table, a union of
    // five messages 117 to 47 ns with code generation blocked, 262 bytes.
    // 61.6 KB (63028 measured): the index skipped for a schema with no id
    // or anchor, first check 16.3 to 13.8 us, 52 bytes.
    // 61.75 KB (63184 measured): the one-pass normalization scan, a new
    // schema's first check 12.2 to 10.7 us, 106 bytes.
    // 61.85 KB (63292 measured): the rare-keyword test by name and the
    // first-check modules held, node building 3.72 to 2.35 us, 108 bytes.
    // 61.9 KB (63374 measured): the set-free normalization scan, first
    // check 9.49 to 8.86 us, 82 bytes.
    // 64.75 KB (66237 measured): IDNA2008 for `hostname` and `idn-hostname`
    // (lib/idna-impl.js, 2.75 KB). A Workers build does not apply the
    // package's `browser` map, which leaves it out of a page, and a Worker
    // validates the names an API receives as a server does.
    // 64.95 KB (66483 measured): anyOf and oneOf asked for verdicts before
    // their branches' errors, and the verdict with defaults taken without
    // errors; on a Worker a schema with defaults checks 4 to 8 times faster
    // and a large rejected document's errors build 2 to 9 times faster.
    // 64.9 KB (66400 measured): the vendored meta-schemas are held as each
    // dialect reads them (scripts/gen-metaschemas.js) instead of rewritten
    // at load; 83 bytes less.
    // 64.75 KB (66264 measured): the date, date-time and uuid checks on
    // shared digit pairs and one table; 136 bytes less.
    // 64.85 KB (66346 measured): the verdict asked first only while it pays,
    // four misses in a row turning it off until a branch passes; 82 bytes.
    // 65 KB (66496 measured): a pattern is read in unicode mode wherever it
    // is valid in it, so `^.$` matches "🐲" (issue #94); 92 bytes, paid in
    // part by folding the engine's class escapes and DFA closure walk.
    // 66600 bytes (66572 measured): isValidObject fills a default from a
    // document given through `schemas` as validate() does, where it answered
    // before the fill and rejected what validate() accepted; 45 bytes.
    // 67250 bytes (67227 measured): removeAdditional reaches closed objects in
    // array elements, behind a $ref and in allOf members (issue #116) and keeps
    // keys patternProperties match (#117), as lib/remove-additional.js; about
    // 805 bytes, the private rejection fields before it took 27 off.
    // 67280 bytes (67262 measured): addSchema() names a document as the
    // schemas option does and refuses a fragment-only $id (issue #121); 27
    // bytes.
    // 67320 bytes (67294 measured): addSchema()'s refusal after compilation says how to get a
    // validator of one's own (issue #122); 23 bytes.
    // 67340 bytes (67332 measured): the removal pass loads only for a schema
    // with a closed object in its text; 38 bytes.
    // 67560 bytes (67549 measured): plainLinear scans characters in one loop
    // in place of a sticky RegExp whose first call cost 100 to 160
    // microseconds, and a second scanner takes one level of group and
    // `\uXXXX`, so a pattern like `^(/|\./)?[^\u0000]+$` gets the platform
    // RegExp instead of the linear engine's first compile; 217 bytes.
    // 67640 bytes (67623 measured): a lone high surrogate counts as its own
    // code point, length bounds stop scanning for pairs once decided, and a
    // well-formed string is read only at the high half of each pair; 77 bytes.
    // On the 1.x line from 1.65.0 to 1.66.0:
    // 67360 bytes (67355 measured): deep equality reads the enumerable own keys
    // of both sides; 23 bytes.
    // 67380 bytes (67374 measured): a lone high surrogate counts as its own
    // code point, and length bounds stop scanning once decided; 42 bytes.
    // 67420 bytes (67416 measured): the defaults, removal and coercion passes
    // resolve a relative $ref at its document's base, not by path suffix, so
    // they no longer act on a different registered document; 84 bytes.
    // 67480 bytes (67474 measured): the three fixes above together in one tree.
    // 67520 bytes (67509 measured): a count bound that is not a whole number
    // from zero keeps the buffer APIs off the native walker, which skipped it;
    // 35 bytes, in a bundle that never loads the addon.
    // 67520 bytes (67510 measured): a validator with a preprocess pass answers
    // its buffer APIs through validate() unless the Node entry says its
    // defaults cannot change a verdict; 36 bytes, the check left out here.
    // 67650 bytes (67645 measured): a schema holding a value JSON cannot carry
    // gets a compile cache key of its own; 171 bytes.
    // 67520 bytes (67516 measured): Validator.fromStandalone fills defaults
    // from the documents given through `schemas` and before every verdict, as
    // a Validator does; 42 bytes.
    // 67960 bytes (67947 measured): the sweep's fixes together in one tree.
    // 67950 bytes (67938 measured): a $ref that resolves to nothing, reached
    // where failing it could be inverted, ends the whole validation; 464 bytes.
    // 68420 bytes (68402 measured): the sweep's fixes and the unresolved
    // $ref fix together in one tree.
    // 67510 bytes (67498 measured): the patternFallback option's hook and
    // refusal (issue #131); the option itself comes with
    // ata-validator/pattern-fallback, which a Worker imports to use it; 166
    // bytes.
    // 68580 bytes (68566 measured): the sweep's fixes, the unresolved
    // $ref fix and the patternFallback option together in one tree.
    // 68650 bytes (68638 measured): under v1 a `$dynamicRef` written as a bare
    // anchor name is read as that fragment (lib/interpreter-core.js
    // dynamicRefUri), and the buffer APIs route that spelling through
    // validate(); 72 bytes.
    // 68810 bytes (68795 measured): 1.66.0 merged into the 2.0 branch, the
    // character scan with its group scanner and the code point counters above
    // with 1.66.0's fixes in one tree (67640 on the 2.0 branch, 68580 on
    // 1.66.0).
    // 68830 bytes (68812 measured): the above and `assertFormat: false`
    // asserting no format a reference reaches, with a custom keyword's
    // parameters left whole (lib/keywords.js KIND); 17 bytes (15 on its own
    // base, 67623 to 67638).
    // 68900 bytes (68856 measured): IDNA2008 registered by the entry itself
    // (index.edge.js), so a build that resolves `#idna` to the stand-in, which
    // every worker build now does, checks hostnames as before; the stand-in
    // and the registration are 42 bytes more than the native engine's code table, which this build no
    // longer holds (lib/enrich-error.js, `#native-codes`). A wrangler build of this entry held
    // the stand-in alone before and checked no idn-hostname.
    // 66570 bytes (66560 measured): the edge entry names its platform files
    // itself (lib/host.edge.js), so this build, which does not apply the
    // package.json `browser` field, no longer carries the addon's loader, its
    // attachment, the buffer gate's shape list and the native error table;
    // 2084 bytes less. tests/test_edge_bundle_paths.js holds this build and
    // the one wrangler makes to the same files and answers.
    // 67000 bytes (66993 measured) on the 2.0 branch with that merged in:
    // 68856 before, 1863 less. Master measures 66560 on its own tree.
    // 67030 bytes (67019 measured): the hostname walk on a class table and
    // the email local part read to 65 characters at most (lib/formats.js).
    // 67660 bytes (67649 measured): the 1.x fixes since 1.66.0 brought over,
    // which master measures at 67174 on its own tree: uniqueItems under hash
    // collisions settles a bucket past 64 after the loop, pairwise up to 80
    // and by a sort over a total order past that (lib/unique-items.js);
    // dependentRequired and dependentSchemas read a key holding undefined as
    // required does; useDefaults fills such a key. 630 bytes over 67019.
    // 67649 measured again with the closed object's key walk merged in.
    // 67670 bytes (67664 measured): generated code asks Object.prototype for
    // a name at the call (`"k" in _OP`), so a polluted prototype is not read
    // as the object's own property; and the closure fallback's array and
    // dependencies guards.
    // 67900 bytes (67886 measured): every `new Validator(schema)` a validator
    // of its own, answering through the cached one's methods, and taken off
    // them when either is extended (issue #122).
    // 67906 (67905 measured on the 2.0.0-rc.1 tree, with the schema copy's
    // defineProperty for names Object.prototype carries): the numeric keywords
    // applied to every number, finite or not, and constants holding a number
    // that is not finite declined, in the generated code and the interpreted
    // engine this entry carries, beside the change above.
    // 68045 bytes (68039 measured): the interpreter's short properties step walks
    // the object's own names, and generated code's ownership forms (ownership tiers).
    // 68056 (68055 measured; 67828 with the smaller email and uri checks of
    // perf/smaller-scanners alone): uniqueItems on an array of numbers through
    // an open-addressing table of indices (_uqn in lib/unique-items.js), and
    // tier 0's code points counted by hand from the first high surrogate.
    // 68146 (68145 measured) with the same table for the duplicate pair an
    // error reports (_uqnp).
    // 68280 (68279 measured) on the rc.2 candidate: the ownership tiers, the
    // scanner and table changes and the shared scanners together.
    // 68408 (68407 measured) with the url format.
    // 68413 (68412 measured): the error path's compiles say that their
    // functions stay in the process (closedFor in lib/js-compiler.js).
    // 68428 (68427 measured): an error's params are a copy per schema node,
    // not the schema's own value (the error params fix), and format url asks
    // the URL constructor again after a false from URL.canParse.
    // 68567 (68566 measured): +139 for refusing bytes that are not UTF-8.
    // 68617 (68616 measured, 68564 before): +52 for Validator.fromStandalone
    // handing out the stub under abortEarly and refusing richErrors: false
    // and verbose, which it ignored.
    // 68993 (68992 measured): the exact multipleOf rule and the format
    // grammars of uri-template, idn-email and iri, wrong accepts all.
    // 71000 (70948 measured): coerceTypes behind references, allOf and settled
    // branches, removeAdditional 'all' and 'failing', and bundles that name a
    // schema they cannot compile.
    // 71150 (71118 measured): the typo hints leave out names too far off
    // before computing their distance.
    // 71722 (71721 measured): the fixes after 2.0.0-rc.11 noted in
    // tests/test_lite_bundle_size.js.
    assert.ok(size < 71722, `the Workers bundle is ${size} bytes gzipped, over 71722`);
    const browser = build(['browser'], 'browser', named);
    assert.ok(Object.keys(Object.values(browser.metafile.outputs)[0].inputs).some((k) => /index\.v2\.browser\.mjs$/.test(k)), 'the browser condition selects the 2.0 browser entry');
    assert.ok(!shipped(browser).some((k) => /js-compiler|codegen-engine|interpreter-core|validator-core/.test(k)), 'no code generator and no 1.x engine in a browser bundle');
    // A bundle for Node (the `module` condition, which esbuild, Rollup and
    // webpack match and Node does not) reads index.bundle.mjs: the tools the
    // application does not import stay out, as in a browser bundle.
    const server = esbuild.buildSync({ entryPoints: [named], bundle: true, minify: true, format: 'esm', platform: 'node', write: false, metafile: true, logLevel: 'silent' });
    const serverInputs = shipped(server);
    assert.ok(serverInputs.some((k) => /index\.bundle\.mjs$/.test(k)), 'a Node bundle selects index.bundle.mjs');
    assert.ok(!serverInputs.some((k) => /ts-gen|render-pretty|output-format|describe-schema/.test(k)), 'a Node bundle leaves unimported tools out');
    console.log(`ok: the 1.x edge entry in a Workers bundle, ${size} bytes gzipped, no code generator`);
  } finally {
    fs.rmSync(entry, { force: true });
    fs.rmSync(named, { force: true });
  }
}
