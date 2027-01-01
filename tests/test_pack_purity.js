'use strict';

// The core tarball must be pure JS: no binaries, no vendored C++ deps, no
// build system, no install script. Reads the tarball that is published, the
// one scripts/pack-release.js makes: the file named on the command line, as the
// publish job does, or one made here. Sibling of the browser-imports guard.

const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { packRelease, unpack, filesOf } = require('../scripts/pack-release');

const root = path.join(__dirname, '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ata-purity-'));
process.on('exit', () => fs.rmSync(tmp, { recursive: true, force: true }));
const tarball = process.argv[2] || packRelease(tmp).file;
const files = filesOf(unpack(tarball, path.join(tmp, 'unpacked')));
const size = fs.statSync(tarball).size;

const forbidden = [
  /\.node$/, /^prebuilds\//, /^deps\//, /^src\//, /^include\//, /^binding\//,
  /^CMakeLists\.txt$/, /^scripts\/install\.js$/, /^binding-options\.js$/,
];
for (const f of files) {
  assert.ok(!forbidden.some((re) => re.test(f)), `tarball must not ship ${f}`);
}

const pkg = require(path.join(root, 'package.json'));
assert.ok(!pkg.scripts.install, 'core must have no install script');
assert.ok(!pkg.dependencies || !pkg.dependencies['pkg-prebuilds'], 'pkg-prebuilds must be gone');
// From 2.0 the native engine is an opt-in (@ata-validator/native), named as
// an optional peer at exactly the core version and installed by nothing.
assert.ok(!pkg.optionalDependencies, 'the core must have no optionalDependencies: the native engine is an opt-in peer');
assert.ok(!pkg.dependencies || !Object.keys(pkg.dependencies).some((n) => n.startsWith('@ata-validator/native')), 'the core must not depend on a native package');
assert.strictEqual(pkg.peerDependencies['@ata-validator/native'], pkg.version, '@ata-validator/native must be an exact-pinned peer');
assert.strictEqual(pkg.peerDependenciesMeta['@ata-validator/native'].optional, true, '@ata-validator/native must be an optional peer');
// The opt-in package's resolver and generator stay out of the core tarball.
for (const f of files) assert.ok(!/^scripts\//.test(f), `tarball must not ship ${f}`);

// Size ceiling; adjust only with a reviewed reason. It is here to catch weight
// nobody meant to ship, as the changelog once was (13% of the tarball). 300 KB
// until 1.39.0, when three silent-accept fixes, engine-independent error lists
// and the same-value $ref cycle gate took the package past it after comments
// had been trimmed twice to stay under; the same release strips the native
// binaries, which takes 250-300 KB off every install with an addon. 320 KB
// until 1.42.0 (319.7 KB at 1.41.0, 328.8 KB after): errors built enriched in
// generated code, one-pass validation once errors are read, and references
// resolved at compile time, each of which moves schemas or reads off a slower
// path. 336 KB until 1.43.0 (336.2 KB after): definitions written once as
// functions in the combined and large verdict functions, which took a first
// rejection with errors read on SchemaStore's sarif from 129 to 72 ms; oneOf
// and anyOf counted by branch verdicts; and recursive schemas given one-pass
// validation instead of declining it. 340 KB until 1.44.0: an interpreted
// twin answers a large schema's first calls, which took a command line run
// on SARIF from 87 to 31 ms from process start. 344 KB within 1.44.0: the
// simdjson position locator, propertyNames with any subschema generated,
// validateJSON errors kept in validate()'s order and shape on every engine,
// and the schema copies that dropped a name "__proto__" (silent accepts).
// 348 KB until 1.46.0: `ata migrate` (lib/migrate.js), the report of what a
// switch from ajv would change, is about 11 KB of source in the CLI. 352 KB
// within 1.46.0: $dynamicRef unrolled by scope, the run-time
// unevaluatedProperties verdict read from the annotation counts, and finite
// repeats of a group handed to the platform RegExp.
// 376 KB within 1.46.0: the one-pass function's subtree guards, its shared
// run-time module (lib/combined-runtime.js) and run-time unevaluatedProperties
// written as straight-line code with a bitmask (inlineUnevalBlock).
// 392 KB within 1.47.0: the one-pass error path for standalone modules
// (onePassCore and its closure serializer in lib/aot-impl.js), the generator's
// vacuous-emission check, and the split of lib/js-compiler.js (the two files
// carry the shared-helper lists). Measured 386 KB at the time.
// 400 KB within 1.49.0: compact modules, whose errors come from one runtime
// a build writes beside them (lib/error-runtime.js packs it from the library's
// own files, lib/error-runtime-entry.js, lib/schema-strip.js, lib/error-sort.js
// split out of rejections.js). Measured 395 KB at the time.
// 404 KB within 1.49.0: the error runtime as a package entry
// (error-runtime.js), its rank sort (lib/error-sort-rank.js) and code table
// (lib/error-code-of.js), and the interpreter split in two
// (lib/interpreter-core.js). Measured 400.1 KB at the time.
// 408 KB within 1.49.0: the edge entry (index.edge.js, index.edge.mjs), the
// tools as separate ES imports (lib/tools.mjs) and index.js split into
// lib/codegen-engine.js and lib/public-api.js. Measured 405.1 KB at the time.
// 412 KB after 1.50.0: schema modules over a shared registry for schemas
// that reference each other (lib/aot-build.js, lib/aot-impl.js), and the
// error order following a reference into another document
// (lib/schema-order.js). Measured 410.2 KB at the time.
// 416 KB with `ata build --base-uri` and the registry pruned to the
// definitions its modules reach (lib/aot-build.js). Measured 412.2 KB.
// 420 KB after 1.52.0: own-key loops in both generators (lib/js-compiler.js),
// the swap-aware typo distance (lib/levenshtein.js) and the compat error path
// (compat.js, lib/compat-errors.js). Measured 416.2 KB.
// 432 KB with compat reading OpenAPI validators' setup: coercion where each
// type is checked, the discriminator option, defaults behind $ref and the
// reference's schema paths (compat.js, lib/compat-errors.js,
// lib/interpreter-core.js). Measured 427.5 KB.
// 436 KB with compat's interpreter additions in a file of their own, the
// generated code's self-loop rewrite, preamble checks and the delimited-loop
// regex rule (lib/interpreter-compat.js, lib/js-compiler.js,
// lib/regex-linear.js). Measured 432.8 KB.
// 440 KB with a required key holding undefined read as missing in every
// engine, and the generated code shapes that keep SchemaStore's schemas at
// 1.53.0's speed or better (lib/js-compiler.js, lib/plan-compiler.js).
// Measured 436.6 KB.
// 444 KB with draft-04 as a dialect and its vendored meta-schema, definitions
// that refer back to the root compiled, and the linear regex engine's loop
// reading its tables through locals (popxf 18% faster). Measured 440.1 KB.
// 448 KB with the browser build's on-demand code generator (lib/tiering.js,
// the ata-validator/codegen entry). Measured 445.1 KB.
// 452 KB with the browser build warming the engine and building validators'
// engines while the page is idle (lib/tiering.js), and plain linear patterns
// on the platform RegExp in the interpreted engine (lib/interpreter-core.js):
// a form's first submit in Chrome 18.56 to 2.48 ms with the CPU slowed 4x.
// Measured 449.6 KB.
// 456 KB with standalone modules exporting applyDefaults and, asked for with
// `order: true`, handing out their errors in the runtime's order
// (lib/aot-order.js), so a module read directly, as a form resolver does,
// answers as the runtime Validator does. Measured 452.6 KB.
// 460 KB with defaults filled in every schema applied to a value, as ajv's
// useDefaults fills them, in the closure pass, the generated pass, parse()
// and the modules' applyDefaults (lib/defaults.js, lib/codegen-engine.js,
// lib/clone-emit.js, lib/aot-impl.js). Measured 456.5 KB.
// 464 KB with bundleStandalone answering as the runtime does: errors in the
// runtime's order with `order`, coerceTypes and removeAdditional run before
// the check instead of left out (a module that rejected what the runtime
// accepts), and each validator's applyDefaults, which rjsf's precompiled
// validator needs to match its runtime one. Measured 460.4 KB.
// 476 KB with `ata build --target bun`: lib/bun-target.js writes the schema's
// rules as a type for Bun's validate<T>, with the plain module deciding where
// the type refuses, and the build and CLI carry the option. Measured 470.3 KB.
// 486 KB with the type split into a type and a residual schema (every schema
// with a type gets a Bun target) and `ata verify` (lib/verify.js: documents
// made from a schema, samples read, module held against the runtime, stale
// modules reported). Measured 480.2 KB.
// 492 KB with generated code written in one form per target engine
// (lib/js-compiler.js: setTargetEngine, the jsc-aot form for an executable
// compiled ahead of time), the Node entry warming the engine once the loop is
// free (index.js: a server's first verdict 3.3 to 0.6 ms), the error
// collector reading each property once behind helper functions that read no
// flag of their caller (lib/js-compiler-errors.js), and the Bun section of
// the README. Measured 486.1 KB.
// 496 KB with the wrappers a bundler plugin puts in place of a validator
// it can see whole (compiled-object, compiled-plain, compiled-bare,
// compiled-bare-rich), the browser stubs that keep the native engine's
// tables out of a page (lib/native-message, lib/native-codes) and the JSON
// rejection apart from validate()'s (lib/json-rejections.js). A two-validator
// form app went from 16.7 to 10.7 KB gzipped, or 3.1 with richErrors: false.
// Measured 493.7 KB.
// 500 KB with the wrapper that carries `~standard` alone (compiled-standard,
// for a validator a bundler plugin sees handed only to a Standard Schema
// consumer: a Hono route on Workers 21.0 to 12.2 KB gzipped), the tier-0
// format check and the "aot" entries. Measured 497.3 KB.
// 501 KB with the README opening on the type and the schema: the typed
// `defineSchema` example and `schemaOf<T>()`, the two directions in one place.
// Measured 500.2 KB.
// 507 KB with `ata-validator/stream` (stream.js, stream.mjs, stream.d.ts,
// lib/stream.js): validation as the body arrives, a JSON array or NDJSON
// split and validated record by record as the chunks land. Measured 506.1 KB.
// 525 KB with the fixes from an outside scan of 104 findings: the native
// engine's format checks ported from lib/formats.js and its On-Demand and
// walker fixes (src/ata.cpp and the single-header copy both ship), the
// numeric-literal guard and shared-definition pass in the code generator,
// the bounded passes in the tools. Measured 524.0 KB.
// 526 KB with ata-validator/aot fixed for browser bundles: a browser twin of
// lib/error-runtime.js and its pure helpers in lib/error-runtime-features.js,
// so esbuild bundles the entry and bundleStandalone compiles in a page.
// Measured 525.2 KB.
// 527 KB with defineSchema and schemaOf outside the validator core and the
// browser, edge and bundler entries reading their names through calls marked
// pure: a module that imports only defineSchema had carried the whole runtime
// into a bundle, 200 to 490 KB before minification, and now carries under
// 1 KB. Measured 526.2 KB.
// 554 KB with ata-validator/ir and ata-validator/kernels: the schema compiler
// built on one definition per keyword (lib/ir: a front end, a backend that
// writes modules and one that builds closures) and the helpers its modules
// import, so a page with several schemas carries them once. Measured 552.9 KB.
// 556 KB with the IR's error order (the check for which schemas need sorting,
// the skeleton it sorts against) and its list of keywords that carry a
// meaning. Measured 554.8 KB.
// 562 KB with lib/kernels/formats.mjs and rank.mjs, the generated copies of
// the format checks and the rank functions that IR modules import, so a page
// split into chunks shares one copy of each. Measured 560.7 KB.
// 564 KB with lib/kernels/preprocess.mjs, the generated copy of the
// coerceTypes and removeAdditional passes the IR runs. Measured 562.8 KB.
// 567 KB with lib/kernels/custom.mjs and the IR's custom keywords, custom
// formats and errorMessage. Measured 565.3 KB.
// 569 KB with the IR's verbose, abortEarly, unresolved references, option
// values and relative schema names. Measured 567.6 KB.
// 572 KB with the IR's walk for keywords that read their data's context.
// Measured 570.5 KB.
// 573 KB with lib/ir/emit-deps.mjs, the generated copy of the pattern
// unrolling and the format hints that lets the module writer load in a
// browser without the code generator. Measured 572.4 KB.
// 574 KB with the closures' walk over an object's own names for a verdict,
// which took their median verdict on SchemaStore with code generation blocked
// from 3.70x the interpreter's to 2.95x. Measured 573.2 KB.
// 577 KB with the module writer's verdict moves (a table of functions for an
// object's names, large bodies as functions of their value, long enums as
// Sets, no paths in calls that gather no errors), which took its median
// verdict on SchemaStore from 1.28x the code generator's to 1.09-1.12x (three runs) and its
// worst from 25x to 6x. Measured 575.9 KB.
// 578 KB with the kernels' bounded typo distance (the banded one of
// lib/levenshtein.js) and branch keywords that build errors only when they
// fail, which took the module writer's median errors read on SchemaStore
// from 1.16x the code generator's to 0.91x and its p90 from 10.3x to 1.27x.
// Measured 577.05 KB.
// 579 KB with verdicts that read unevaluatedProperties' evaluated names off
// the schema and annotation sets made on first use (yamllint's verdict 1153
// to 279 ns, vector's 47.9 to 24.6 us). Measured 578.45 KB.
// 580 KB with default fills that keep an object in V8's fast mode (htmlhint's
// verdict 1465 to 394 ns), fills that walk an object's own names when many
// properties have defaults inside (tslint 1034 to 616 ns), walked keys told
// apart by length, and the default verdict on the interpreted engine where
// code generation is blocked (670 to 365 ns). Measured 579.74 KB.
// 581 KB with a bit per default name for objects with 24 or more defaults,
// set in one pass over the object's own names (10 SchemaStore schemas faster,
// none slower; rustfmt 1371 to 751 ns). Measured 580.46 KB.
// 582 KB with known-name checks told apart by length, and the runtime's
// generated defaults pass handed to the module writer where its own fill
// declines (ata-validator/build defaultsSource; 20 of the 22 SchemaStore
// schemas it changes faster, none slower). Measured 581.1 KB.
// 583 KB with a small schema's first calls answered on the interpreted engine
// alone once a process has met many schemas (2000 schemas compiled at 13.6
// against 59 us each, 8.37 against 8.57 KB per validator). Measured 582.94 KB.
// 584 KB with calls on a cycle cut in the IR's module and closures (an allOf
// that refers back to its own node threw RangeError where the current engine
// answers; SchemaStore's cloudify). Measured 583.87 KB.
// 589 KB with ES module copies of lib/unique-items.js and lib/branch-collapse.js
// in lib/kernels, so ata-validator/kernels reaches no CommonJS file: Next.js
// with webpack kept six CommonJS files beside a compiled form, 11.6 KB
// gzipped over the page where the form needs 4.1. Measured 587.86 KB.
// 595 KB with the IR's table backend (lib/ir/table.mjs) and its interpreter
// (lib/kernels/table.mjs): ten form validators in a Vite application, 2.37 KB
// gzipped as plans against 5.35 as written modules. Measured 594.83 KB.
// 597 KB with the email, uri and uri-reference checks as regular expressions
// for the plans (lib/kernels/formats-small.mjs): email with uri 2166 to 641
// bytes gzipped in a bundle. Measured 596.84 KB.
// 598 KB with the README's browser section (Next.js, many forms, the same
// decision as the server) and the browser entry's development hint, which a
// production build drops. Measured 597.62 KB.
// 601 KB with plans over the wire (lib/kernels/plan.mjs, plan-rich.mjs,
// order.mjs, tablePlan): a page that receives its schema at run time loads
// 6.2 KB gzipped against 53.0 for the runtime. Measured 600.55 KB.
// 603 KB with ata-validator/openapi (operationSchemas), which a server and the
// build plugin's openapi option share. Measured 602.74 KB.
// 605 KB with a plan checked step by step when it is read, its version
// stamp, operation names from operationId and jsonSchemaDialect. Measured
// 604.45 KB.
// 607 KB with the interpreted engine's closed-object walk and its leaves
// checked in place (lib/plan-compiler.js): an order form with codes blocked
// 189 to 139 ns. Measured 606.14 KB.
// 611 KB with the IR module writer's verdict pass (lib/ir/emit.mjs,
// lib/ir/front.mjs): small checks written in at their call, for-in key loops
// with a module-local own test, defaults as literals, one loop for
// patternProperties beside additionalProperties: false, unread flags
// dropped. Against the compiled modules on SchemaStore, warmed, the verdict
// geometric mean went from 1.018 to 0.878 and the schemas slower by a fifth
// from 129 to 47. Measured 609.57 KB.
// 617 KB with the six plan handlers and the shared default pass a plan
// names (lib/kernels/table.mjs, lib/ir/table.mjs, lib/kernels/plan.mjs),
// the ata-validator/ir declarations (lib/ir/index.d.ts) and the front end's
// refusal of propertyDependencies. Measured 616.07 KB.
// 620 KB with the README paragraphs on the plugin's zod and from options,
// fastify-ata's stream and plans and the six-dialect figures, and the
// runtime's `defaults` part: a compact or schema module with a default asks
// the runtime it imports for the pass (lib/schema-runtime-entry.js,
// lib/error-runtime.js) instead of carrying it as generated code, which was
// 108 KB in pantsbuild's module; forty SchemaStore schemas in schema mode
// bundle to 119.2 KB gzipped from 133.0, in auto mode to 231.5 from 246.4.
// Measured 619.04 KB.
// 621 KB with LeafPlan (lib/interpreter-core.js): nodes without rare
// keywords keep those fields on one prototype, 9.98 to 8.00 KB a compiled
// tool-like schema. Measured 620.37 KB.
// 622 KB with the closure tree's tagged-union table and deferred cycle
// guard (lib/plan-compiler.js) and their tests' notes. Measured 621.17 KB.
// 623 KB with the one-pass normalization scan (lib/schema-scan.js), a new
// schema's first check 12.2 to 10.7 us. Measured 622.22 KB.
// 624 KB with the set-free normalization scan, first check 9.49 to 8.86 us.
// Measured 623.25 KB.
// 625 KB with the fixed unevaluatedProperties model in the code generator
// (staticUnevalPatterns): an OpenAPI 3.1 document validated 7.1 to 4.2 ms.
// Measured 624.85 KB.
// 635 KB with IDNA2008 for `hostname` and `idn-hostname` (lib/idna-impl.js,
// lib/idna.browser.js, idna.js, and the copy the format kernels carry in
// lib/kernels/formats.mjs). Measured 634.9 KB.
// 636 KB with the branch-verdict constants declared in error functions and
// property defaults kept off arrays, both found by the all-paths
// differential. Measured 635.4 KB.
// 637 KB with the corrected Infer (mutable data, open tuples, nullable,
// nested references) and its documentation. Measured 636.2 KB.
// 639 KB with the key loop on any node of 32 or more optional properties,
// taken once the documents show more than four shapes (cypress' configuration
// 2.41 ms to 0.10 ms a pass of 981 documents). Measured 638.2 KB.
// 640 KB with the error code's key loop, the same switch the verdict makes
// for a node of 32 or more optional properties, read into locals that one
// copy of the checks takes (cypress' rejected documents 2.5 to 0.45 ms a
// pass). Measured 639.9 KB.
// 641 KB with modules' error fields held to the Validator's: the code and link
// of a false subschema's error and the link of a collapsed branch error, the
// key loop's table and sampling record carried into a module as a Map and a
// writable object, and the copy count of shared definitions kept whole when
// a trial emission is thrown away (a valid SARIF document was refused).
// Measured 640.5 KB.
// 647 KB with the closure backend of ata-validator/ir (lib/ir/closures.mjs
// and its kernels, lib/kernels/closures.mjs): several forms in one browser
// bundle at two thirds of their plans' size (twenty forms 3.4 KB gzipped
// against 5.0) and checked in a third of the time. Measured 646.4 KB.
// 648 KB with pickModules (lib/ir/pick.mjs), the one place that chooses
// between written modules, plans and closures for an application, so a
// plugin and the command line do not each carry a rule. Measured 647.9 KB.
// 649 KB with the IR's default fills kept off arrays, as the Validator's
// passes are (105 bytes, and the last ceiling had 79 to spare). Measured
// 648.0 KB.
// 651 KB with errors and defaults behind a registered schema or a
// meta-schema as the Validator gives them on every IR path (the order
// skeleton carries those documents, the fill reads the schema the Validator
// fills from), and the old drafts' meta-schemas read by their own dialect.
// Measured 650.8 KB.
// 653 KB with a plainErrors module's errors plain and ordered where its
// program is not the one-pass one, its long lists sorted by the places the
// program records, and a required name that holds undefined reported in
// its place by the interpreted engine. Measured 652.0 KB.
// 654 KB with the date and uuid checks read without a branch per character
// (a date 19 to 11 ns, a uuid 37 to 27 in generated code) and the date-time
// check on the same digit pairs; the bundles got smaller (main entry 61861
// to 61698 bytes gzipped), the source and its notes longer. Measured 653.7 KB.
// 655 KB with the type name escaped in generated error code, a non-numeric
// length bound refused by the IR module writer, and type lookups on own
// names only. Measured 654.2 KB.
// 656 KB with uniqueItems comparing tuple positions by value, bounded
// choices in a pattern counted as a product before it goes to the platform
// RegExp, an over-long IDN label refused before it is encoded, and the text
// scanner declined where two names share a hash. Measured 655.5 KB.
// 660 KB with a fragment-only `$id` read as an anchor in every dialect, a
// null document answered where two shapes of schema threw, a format in a
// branch no longer colliding with the branch scorer in validateJSON(), schema
// text placed into generated code by a function, never as a replacement
// pattern, the format kernels one module each (25 files where one was: a page
// of a ten-page Next.js site loads 4.8 KB of scripts beyond the home page
// where it loaded 9.7), and specialize()'s smallFormats. Measured 659.2 KB.
// 661 KB with the uniqueItems helpers' text written at build time
// (lib/unique-items-source.js), so generated code that carries it works in a
// bundle whose names were minified. Measured 660.2 KB.
// 662 KB with patterns read in unicode mode wherever they are valid in it,
// in the linear engine and on the platform RegExp, so a character above
// U+FFFF is one character (issue #94). Measured 661.1 KB.
// 663 KB with the fixes after it: enum and required shapes refused on every
// path, a nested $dynamicRef with no anchor declined, defaults from `schemas`
// documents filled by isValidObject, the idna import kept by bundlers, the
// warm-up reading its switch through lib/env, and validateJSON's unparsed
// rejection ordered and serialized like the others; most of the growth is
// their CHANGELOG entries. Measured 662.1 KB.
// 664 KB with rejections keeping their internals in private fields and
// removeAdditional keeping the keys patternProperties match (#117), the
// pattern compile shared with the interpreted engine. Measured 663.0 KB.
// 666 KB with removeAdditional reaching array elements, references, allOf
// members and the values under patternProperties, additionalProperties and
// dependentSchemas (#116), lib/remove-additional.js and its notes.
// Measured 664.7 KB.
// On the 2.0 branch, also lib/mutators.js, which the 1.x Validator and the
// 2.0 entry share. Measured 665.4 KB.
// 667 KB on the 2.0 branch after merging 1.65.0 (addSchema id checks, the
// removal pass loaded only for closed objects, its notes). Master measures
// 681769 bytes, this branch 682289. Measured 666.3 KB.
// 668 KB: plainLinear scans characters in one loop instead of a sticky
// RegExp whose first call cost 100 to 160 microseconds (682678 bytes), and
// a second scanner takes one level of group, kept apart so a process whose
// patterns have none never compiles it, and `\uXXXX` with it (683551
// bytes, 667.5 KB).
// 669 KB: a lone high surrogate counts as its own code point, length bounds
// stop scanning for pairs once decided, and a well-formed string is read only
// at the high half of each pair (684179 bytes, 668.1 KB; 683873 before).
// 670 KB: modules of ata-validator/ir take formats as calls to the caller's
// functions, schemas resolved at build time and assertFormat read as the
// runtime reads it (compiledBuildOptions), and verify takes a module's
// options (686031 bytes, 670.0 KB; 684179 before).
// 678.5 KB: ata-validator/ir and ata-validator/kernels give a pattern the
// engine the Validator gives it, with the linear engine as an ES module for
// the modules the ir writes (lib/kernels/safe-re.mjs, a copy of
// lib/safe-regex.js's engine without its comments), the interpreted engine's
// choice copied for the ir's removeAdditional pass, and the code generator's
// choice in a file both read (lib/pattern-choice.js) (694152 bytes, 677.9 KB;
// 686036 before).
// 681.5 KB: the patternFallback option of ata-validator/ir, which the module
// writers settle before they write (the scan the 2.0 Validator's
// patternFallback feature shares, lib/pattern-fallback-scan.js since the
// 1.66.0 merge, lib/ir/pattern-fallback.mjs
// and the option in lib/ir/index.d.ts), and the feature's declarations
// (697197 bytes, 680.9 KB; 694152 before).
// On the 1.x line from 1.65.0 to 1.66.0:
// 668 KB for a silent accept fix, +1,476 B: references inside registered
// documents resolved at their own base before code generation trusts them,
// and the verdict and combined generators declining a reference they cannot
// resolve. Measured 667.2 KB; 667.7 KB with the preprocess passes resolving
// a relative $ref at its document's base and the cross-document cycle
// declined (+508 B); 667.9 KB with a local definition re-entered on an
// undetected cycle declined (+197 B).
// 670 KB with the deep equality and code point fixes in the same release.
// Measured 668.3 KB.
// 672 KB with lib/defaults-safety.js, the static check that keeps a
// validator's buffer APIs on the native walker when its defaults cannot
// change a verdict. Measured 671.9 KB.
// 675 KB with the sweep's fixes together in one tree. Measured 674.0 KB.
// 671 KB for a silent accept fix, +2,363 B over that tree: a $ref that
// resolves to nothing, reached where failing it in place could be inverted,
// ends the whole validation (lib/negative-refs.js for the paths that cannot
// end it). Measured 670.6 KB.
// 677 KB with the sweep's fixes and the unresolved $ref fix together in
// one tree. Measured 676.4 KB.
// 671 KB with the patternFallback option (#131): lib/pattern-fallback.js,
// the ata-validator/pattern-fallback entry, its types and its notes in the
// README and the CHANGELOG. Measured 670.5 KB.
// 682 KB with the sweep's fixes, the unresolved $ref fix and the
// patternFallback option together in one tree. Measured 681.3 KB.
// 674 KB with ata-validator/ir and ata-validator/kernels giving a pattern
// the engine the Validator gives it: the linear engine as an ES module for
// the modules the ir writes (lib/kernels/safe-re.mjs, a copy of
// lib/safe-regex.js's engine without its comments, since the kernels reach
// no CommonJS file), the interpreted engine's choice as one for the ir's
// removeAdditional pass, and the code generator's choice in a file of its own
// that both read (lib/pattern-choice.js). Measured 673.0 KB.
// 689 KB with the sweep's fixes, the unresolved $ref fix, the
// patternFallback option and the ir and kernels pattern engine together in
// one tree. Measured 688.5 KB.
// 690 KB with the code only some schemas or calls need read on first need
// (lib/ref-bindings.js, Validator.fromStandalone in lib/aot.browser.js, the
// buffer API choice in lib/buffer-gate.js): one file more, and moved code
// packs a little worse apart. Measured 689.7 KB.
// 695 KB with toOutput collecting annotations the way the suite's annotation
// tests and Bowtie ask (pattern and additional properties, contains,
// dependentSchemas, $ref and $dynamicRef, unevaluated*, unknown keywords),
// in lib/output-format.js, which only a toOutput call loads. Measured 694.0 KB.
// 698 KB: 1.66.0 merged into the 2.0 branch, with the 2.0 scan for
// patternFallback in lib/pattern-fallback-scan.js beside the 1.x option in
// lib/pattern-fallback.js (713711 bytes, 697.0 KB; 681.5 KB ceiling on the
// 2.0 branch, 690 KB on 1.66.0).
// 679 KB: the table writer of ata-validator/ir takes formats as holes and
// strictRefs, so a page whose validator has format functions can be a plan
// (695090 bytes, 678.8 KB; 694152 before).
// 700 KB: the two above with the 2.0 branch's `assertFormat: false` fix
// (lib/format-off.js, the formatsOff feature; 714660 bytes, 697.9 KB) in one
// tree (715554 bytes, 698.8 KB; 698 KB ceiling before).
// 705 KB with 1.x master merged in: toOutput collecting annotations
// (lib/output-format.js, loaded only by a toOutput call) and the v1 rules.
// Measured 703.8 KB.
// 775 KB at 2.0.0: the 2.0 entries ship. The browser and worker conditions of
// the root export name them (index.v2.browser.mjs, index.v2.edge.mjs and
// their require forms), with the small and full Validator, their engines,
// lib/core/, lib/fmt/, lib/features/ and features/, 102 files that the 1.x
// tarballs left out (793093 bytes, 774.5 KB, on the 2.0 branch with 1.66.0
// merged; 764875 bytes on the branch before it). lib/core/engine.js
// stays out: no entry imports it.
// 781 KB with 1.x master at 69fff2f merged into that tree (799099 bytes,
// 780.4 KB): the 705 KB tree above with the 2.0 entries shipped.
// 784 KB (801676 bytes, 782.9 KB): the refusal of idn-hostname and idn-email
// where IDNA2008 is absent (lib/need-idna.js and its copies), the `imports`
// entries, and the README's and declarations' account of both.
// 697 KB with the core taking its platform files from the entry: lib/host.js,
// its browser and edge forms, the buffer APIs' validate() path in a file of
// its own (lib/buffer-slow.js) and lib/native-slot.js, five small files and
// their notes, with the host written out in index.js, lite.js and
// index.edge.js to keep their first read as it was, so a Workers bundle holds the same files however it is built.
// Measured 696.97 KB (713,693 bytes).
// 788 KB (806615 bytes, 787.7 KB) on the 2.0 branch with that merged in and
// the `imports` field gone: the five files above, lib/formats-full.js (the
// format checks for the 2.0 engines, lib/formats.js without its notes and
// with the IDNA2008 stand-in named exactly, 4314 bytes gzipped on its own of
// the 4939 more than the 801676 before), and the
// Node entries of ata-validator/v2/verdict-core and
// ata-validator/v2/plugin-core (index.v2.node.js, index.v2.core.node.js).
// 801 KB (818893 bytes, 799.7 KB) with ata-validator/v2/web merged in: the web
// engine for the integrations' wrappers (lib/core/web.mjs,
// lib/core/web-linear.mjs and lib/core/web.d.ts).
// 811 KB (measured below) with the web engine as the browser and worker
// entry: the Validator over it (lib/core/entry.mjs), ata-validator/load
// (lib/core/load.mjs, load.js, load.mjs, load.d.ts), the schema copy and the
// rejection steps the option features share on it (lib/core/pre.js,
// lib/core/post.js), each feature's own step there, and the full Validator
// kept under its own name (index.v2.full.mjs, index.v2.full.js).
// 821 KB (839493 bytes, 819.8 KB) with the format pieces as ES modules too:
// lib/features/format<Name>.mjs, formats.mjs, uri.mjs, lib/fmt/*.mjs,
// lib/uri-core.mjs and lib/idna.browser.mjs, the twins a page's import
// resolves (scripts/gen-group-copies.js). A bundle holds their declarations
// without a wrapper each: email adds 1,138 bytes to a page where the CommonJS
// piece added 1,598, uri 1,581 for 1,963.
// 822 KB (840989 bytes, 821.3 KB) with the eight common format checks the
// browser and worker entry carries as expressions (lib/core/web-formats.mjs).
// 839830 bytes once they left the entry for the formats and uri pieces again.
// 841282 bytes with the web engine of perf/v2-web-shapes-2 (b469642) merged in.
// 825 KB with the module writer's page modes (lib/ir/emit.mjs `only`, `fields`,
// errorMessage written in) and the small format checks generated as literals,
// which a page that names one check bundles alone, and the gate's 28th path in the correctness report. Measured 843852 bytes.
// 827 KB with the module writer's parse (lib/ir/emit.mjs parseModule) and the
// code point count that stops at its bound (cpAtLeast). Measured 846545 bytes.
// 828 KB with the verdict of one export written to stay inside V8's inlining
// size (a helper for the required names, module constants, var locals) and its
// documentation. Measured 847418 bytes.
// 829 KB with the choice of those forms by the verdict's size and the closed
// walk test cases. Measured 848108 bytes.
// 853,872 bytes, the exact size measured, with the 1.x fixes since 1.66.0
// brought over (848,437 before): the uniqueItems collision settling in
// lib/unique-items.js and its three generated copies (lib/unique-dup.js,
// lib/unique-items-source.js, lib/kernels/unique.mjs), 4,360 bytes; the
// output format's annotation walk in a file of its own
// (lib/output-format-impl.js) and tier 0's lazy formats, 387;
// dependentRequired and dependentSchemas reading a key holding undefined as
// required does, with DURATION_RE exported once, 435; useDefaults filling
// such a key, 236; the ledger check in package.json's release:check, 17.
// 853,932 bytes measured with the closed-object fix merged in: its key walk
// in lib/js-compiler.js, the closure tree's collecting walk in
// lib/plan-compiler.js, the per-engine verdict text in lib/aot-impl.js and
// their documentation. 855,802 with the object-kinds fix (Object.prototype
// asked for a name at the call in the generated code, the modules and the
// closure engines, and why) and features/groups.d.ts. 857,177 with the
// prototype read through Object.getPrototypeOf after a property read in every
// path, the names asked once per verdict, the closed walk of its own, the
// parse copy's own test by hasOwnProperty alone and their documentation.
// 862,291 bytes, the exact size measured on the 2.0.0-rc.1 tree (857,177
// at rc.0), with what came in since: unevaluatedProperties and
// unevaluatedItems beside a recursive reference or branches that evaluate
// different prefixes (issue #161); every `new Validator(schema)` a validator
// of its own (issue #122); the numeric keywords applied to every number,
// finite or not, and constants holding a number that is not finite declined
// where they are written as JSON; the native engine as an opt-in, one
// optional peer (@ata-validator/native) for the seven optional dependencies
// and the loader looking for it first; ata-validator/v2 and v2/load in the
// export map, defineSchema on the 2.0 entry and its declarations; a required
// reference, allOf or object beside composition read into a local in the
// generated verdict; and the README, CHANGELOG and documentation of each.
// 864,044 with the ownership-tiers work: the interpreter's walk, the switches on
// how generated code asks Object.prototype and their notes, the frozen-prototype
// verdict form, _ok's own test first and the parse copy's defineProperty.
// 864,735 with large verdicts split by their references' size and validate()
// calling a large verdict rather than carrying a rewritten copy of it; 865,032
// with the exact-keys walk for a count that comes out wrong; 866,006 with a
// oneOf told apart by a tag running only the branch the tag names; 866,810
// with the cheap-first property order in the verdict `ata build` writes.
// 864,303 bytes with the format scanners of a multi-schema build's compact
// modules written once in its runtime (lib/shared-scanners.js) and its test.
// 867,379 bytes measured on perf/lemire: the smaller email and uri checks
// (lib/kernels/formats-small.mjs, the tables built from strings) and the test
// fixture they are held to are lighter, and the tree adds the generated date
// check's two-digit helper, the uuid format left out beside a pattern proved
// to imply it (lib/pattern-implies-format.js), one converter's email pattern as its
// minimal automaton written as code (lib/pattern-scanners.js), uniqueItems on
// numbers through a table (lib/unique-items.js and its three copies), the
// code-point count by hand and the documentation of each. 869,220 with the
// pair search of uniqueItems on the same table (_uqnp), the scanner a compact
// build's modules take from their shared runtime (lib/pattern-texts.js and
// patternScanner in the runtime), and a written uuid check left out of an
// ata-validator/ir verdict beside its proved pattern.
// 867,874 bytes with the nodes form (10,697 more): its kernel
// (lib/kernels/nodes.mjs), the kernel as text for a page's flags
// (lib/ir/nodes-kernel.mjs, generated), its writer (lib/ir/nodes.mjs), their
// types in lib/ir/index.d.ts, the `ata-validator/nodes` export and verify's
// comparison on the fields a module gives (lib/verify.js).
// 880,937 bytes with the nodes form's coverage (13,063 more): closed objects,
// references, applicators and the other object keywords in the kernel and
// its writer, the kernel as text for them, the table loader, the small
// email and date checks, and ata build --mode nodes (lib/nodes-build.js).
// 882,453 bytes with the property names as one list, references by $id
// across a set and the closed object's default of every name required (1,516
// more).
// 883,211 bytes with the kernel's own uri check and the date, date-time and
// uuid checks as one expression each, and each message behind its check's
// flag (758 more, the kernel in two files).
// 883,962 bytes with the option fast, a closed object's verdict in one walk
// of its keys (776 more: the kernel in two files, its writer, the CLI flag,
// the flag off in the kernel every check imports).
// 902,072 on the rc.2 candidate: perf/ownership-tiers, perf/build-shared-scanners,
// perf/lemire and perf/nodes-coverage merged (the nodes form, its kernel in two
// files, ata build --mode nodes, and their tests and documentation, most of it).
// 903,355 with the url format: its check, its feature in two module forms, its
// kernel, types and documentation.
// 903,998 with an items loop's question asked once for JavaScriptCore (askOnce).
// 904,086 with the scanner question asked after the inline check, and why.
// 904,935 with the generators' rare branches in functions of their own.
// 904,979 with the error generators' map of required names without a prototype.
// 905,679 with the in-process forms that leave out the question about a closed
// Object.prototype, and why the written ones keep it.
// The question of an items loop is asked per item again; askOnce is gone.
// 546,696 bytes, the tarball made without the comments in its code
// (scripts/pack-release.js), which is what is published from here on. The same
// tree with its comments, as every figure above counts it, is 905,040. The
// ceiling leaves 904 bytes over the figure, measured on macOS arm64: the zlib of
// another platform may write the same files as a few bytes more.
// 547,585 on the rc.2 candidate, 889 of those bytes spent on features, which
// left 15 for another platform's zlib. From here the ceiling is the figure
// measured on macOS arm64 plus 300 for that, and the growth past 547,585 stays
// at or under 1,000 bytes. 547,659 with `richErrors: false` described as a
// choice of error shape, the fields it leaves out named (74 more: README.md and
// index.d.ts). 547,622 with the unused value-read form of the Object.prototype
// question taken out of the compiler (37 fewer). 547,903 with the constant
// helpers of generated code compiled once per process for the functions that
// stay in it (281 more: the table of their names and the binding in
// hoistOnce). 547,918 with the format helpers not shared on Bun (15 more).
// 548,248 with one check for a date or date-time format beside the pattern a
// schema converter writes for it, in the in-process verdict (330 more: the
// two pattern texts, the question whether a node has them, and the date-time
// residual).
// 548,365 with the generated functions that stay in this process written in
// parentheses, so V8 compiles each with its factory once (117 more).
// 548,842 with bytes that are not UTF-8 refused on every entry instead of
// decoded lossily: +461 for refusing bytes that are not UTF-8 (the strict
// decode in lib/validator-core.js, the NDJSON lines split as bytes when the
// input is not UTF-8, the fatal stream decoder, and the decode in the 2.0
// entries, the verdict core, the compiled wrappers and the positions
// template). A wrong accept, not a speed trade, so this sits outside the
// 1,000 bytes the speed changes may add past 547,585.
// 548,495 with the exports map of package.json taking the ./features/format*
// and ./features/* patterns again, one condition object per line, and the
// files no export names moved out of the directories the patterns reach
// (lib/core/table/helpers, lib/twins): 347 fewer.
// 550,380 with module writers that carry errorMessage and the Validator
// options that change a result (lib/aot-impl.js), or refuse them by name:
// +1,853 from 548,527. Silent loss of the schema author's messages and of
// those options, wrong accepts among them, not a speed trade.
// Design 3, one program at a twin's first rejection: +432 B, cold 258-schema start with rejections 0.57-0.85.
// 550,812 measured; the ceiling is raised by the same 432 bytes.
// Compact whitespace between JavaScript tokens. With pattern tables and the
// size-first module option the release pack measured 523931 bytes on Node 24.
// The browser target, compact kernel text and token gaps measured 522059 bytes.
// 524999 bytes with the exact multipleOf rule in every engine, the format
// grammars, the references by the empty name and the cheap checks first.
// 528936 bytes with the patternFallback option on the browser and worker entry
// (524983 before): the proof of lib/regex-linear.js as an ES module
// (lib/core/regex-linear.mjs, 3.2 KB gzipped alone), which keeps a second
// pattern parser out of every page that registers the piece, and the README's
// notes; lib/defaults-match.js is gone.
// 526727 bytes with the closure compiler gone from lib/js-compiler.js (529032
// before), the verdict core's check for keywords for-in does not name and the
// ir refusal of them (+277 together).
// 526920 bytes with three files filled up to the 4,096 from which Bun keeps a
// file's transpiled text (+116), and the defaults pass's receiver on Bun (+80).
// 527498 bytes with the uuid and email expressions V8 runs, the bounded length
// scan, and one table of draft names and the hidden-keyword scan (+578).
// 528165 bytes with the names a module may import from the kernels written to a
// file (lib/ir/kernel-names.mjs), which takes 37.8 KB gzipped off a page that
// bundles ata-validator/ir, the keywords kept through a rewrite, and the walk
// for unresolved references in a file of its own (+667).
// 528221 bytes with modules that take a pattern valid only without the u flag
// (+56).
// 464896 since the tarball is written again in an order that compresses better
// and by a denser gzip (scripts/tar-order.js, scripts/dense-gzip.js): 528271 to
// 463152 bytes with the same files. The room is for another zlib, whose sizes
// decide the order.
// 441718 since the README keeps what a new reader needs and links the rest in
// docs/: 463043 to 439974 bytes, with the same room above the figure.
// 440770 since package.json is packed without scripts, devDependencies and files:
// 439974 to 439026 bytes, the room as before.
// 437727 since a second pass moves files a few places (scripts/tar-order.js):
// 440385 to 435983 bytes with the same files, the room as before.
// 433505 since a file is also tried at every place in the list: 437642 to
// 431761 bytes with the same files (431805 now), the room as before.
// 441700 with the writer of one-program modules (lib/module-program.js,
// lib/module-email.js): 432725 to about 440000 bytes. It is read by ata build
// only, and takes 20% off the validate() pages it writes for SchemaStore.
// 446300 with the coercion and removal passes that reach what validation does,
// their options in ata build, and bundles that name what they cannot compile:
// 439956 to 444545 bytes.
// 447900 with errors that are written once where they happen: the texts, hints
// and order of a list worked out from what the schema and the error already
// say (lib/enrich-site.js). 445338 to 447038 bytes.
// 446500 since the order the search found is kept in scripts/tar-order.json and
// searched on from there: 448158 to 445595 bytes with the same files (445633 now). Run
// `node scripts/tar-order.js <tarball>` again when files have changed a lot.
// 446600 with parse() bound to the validator after its first call, and
// built again when a check is added (lib/validator-core.js): 446426 to 446496
// bytes. parse() of a ten-field document goes from 8.3 to 6.5 ns on Node 24,
// and from 10.6 to 6.7 where a second validator parses in the process.
// The same ceiling holds the ownership question asked where it decides the
// answer (lib/tier0.js, ownLoop in lib/js-compiler.js): 446572 bytes.
// 446700 with the fixes of 2.0.0-rc.10: lib/buffer-gate.js sends to validate()
// a pattern the native engine reads as a different expression and a name held
// under both `$defs` and `definitions`. 446623 bytes at the version rc.10.
// 447100 with the fixes after 2.0.0-rc.10: a string that is not well formed
// kept from the native engine (lib/validator-core.js, lib/native-attach.js),
// a generated name that no longer meets a format check's local or the IPv4
// helper, and the error code's own registry of definition functions
// (lib/js-compiler.js, lib/js-compiler-errors.js). 447019 bytes.
// 449500 with the generated code read apart from its literals wherever a step
// rewrites it (maskLiterals, rewriteCode and declaredNames in
// lib/js-compiler.js, used from lib/js-compiler-errors.js, lib/aot-impl.js,
// lib/aot-build.js, lib/module-program.js and lib/shared-scanners.js), the
// run-time unevaluated forms written from the error generator, and the first
// argument rule of isValidPrepadded (lib/buffer-slow.js): a schema whose
// names or values spell generated code was answered wrongly or threw.
// 447019 to 449475 bytes.
// 449600 with the decline an ordered module keeps for run-time unevaluated
// in a definition (lib/js-compiler-errors.js, lib/aot-impl.js) and its
// changelog entry: 449535 bytes.
// 450400 with the literals of a text found by search and kept as ranges, the
// shared declarations cut in one reading and the shape pass that skips the
// reading (lib/js-compiler.js, lib/js-compiler-errors.js, lib/aot-impl.js):
// writing a module of a 30-format schema took 1.75 times as long with the
// reading done per rewrite. 450320 bytes, and 450477 with the ordinal markers
// read the same way and a check's declared names kept: 450500.
// The reading is gone: the schema's own text is written in an alphabet of its
// own while generated code is put together and rewritten, and turned back
// once (lib/schema-text.js), so a rewrite is a search again. The tarball is
// under the ceiling as it stood.
// 451600 with the fixes after 2.0.0-rc.11: a closure tree asked whether it
// comes back to a node on the same value (lib/plan-compiler.js), and one
// reading of a `$ref` fragment on every entry, which the module writer's
// passes are built with before a module is handed out (lib/local-refs.js,
// lib/pointer.js, lib/aot-impl.js). 450220 to 451549 bytes.
// 451900 with `ata verify` holding a module against the schemas it was built
// with, which follows a reference into another file (lib/verify.js,
// lib/aot-build.js), and with a module's text kept free of lone surrogates
// (lib/aot-impl.js). 451845 bytes.
// 454200 with a compact bundle written as one walk per schema and its helpers
// declared once (lib/bundle-errors.js, lib/aot-impl.js, lib/module-program.js):
// three schemas of an application go from 47184 to 22769 bytes.
// 453942 bytes.
// 459600 with the modules for a server and what they import
// (lib/compiled-server.js, lib/compiled-server-object.js, lib/server-errors.js,
// lib/rich-builder.js, lib/kept-paths.js).
// 460200 with the union branches the verdict compares in place (lib/js-compiler.js).
assert.ok(size <= 460200, `tarball ${size} bytes exceeds ceiling (adjust only with a reviewed reason)`);

// Every module the `./features/*` subpath reaches carries its types:
// ata-validator/features/groups resolved without them.
{
  const untyped = fs.readdirSync(path.join(root, 'lib/features')).filter((f) => f.endsWith('.js')).map((f) => f.slice(0, -3)).filter((n) => !files.includes(`features/${n}.d.ts`));
  assert.deepStrictEqual(untyped, [], `features without a .d.ts in the pack: ${untyped.join(', ')}`);
}

console.log(`ok: core tarball is pure JS (${files.length} files, ${size} bytes packed)`);
