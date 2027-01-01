'use strict'

// What ata-validator/lite costs a browser page: the entry bundled the way a
// page bundler does it (browser platform, minified, ESM) and gzipped. The
// budget is the measured size plus a little room, so growth shows up here
// rather than on someone's page. The bundle must also leave out every module
// that generates source, since that is what lite is for.

const assert = require('assert')
const path = require('path')
const zlib = require('zlib')
const esbuild = require('esbuild')

// bytes gzipped by zlib level 9. Measured 45009 on 2026-09-28 at 1.35.0, 45863 at
// 1.36.1, and 46034 once `~standard.jsonSchema` (Standard JSON Schema) was added.
// 46317 once the regex engine became one function whose text the standalone
// emitter embeds, which removed its generated copy from the package. 46520
// once branch errors were ordered and shaped the same whichever engine answers,
// 46826 once a rejection read its errors in one layer instead of three, and
// 47059 once `verbose` moved into the core: lite, which is the interpreted
// engine only, ignored the option before. 47159 on CI (47138 here) once
// normalization decodes percent-encoded `$ref` fragments, which the interpreter
// in lite resolved already but the other engines did not. 47457 once reading
// errors got faster: shared error literals are marked rather than found with
// Object.isFrozen, enrichment keeps the fields fixed per literal, and a
// validator whose errors are read switches to one-pass validation. Lite gains
// little of that itself; the markers on its own shared errors are needed for
// the copy they get.
// 47591 with the wiring for errors built enriched in generated code (41
// bytes); the generated-code half lives in lib/enrich-site.js, which lite
// does not reach.
// 47697 with the read-path dispatch (which builder serves a validator's
// errors, and the switch to a generated validate()), which sits in the core
// both builds share.
// 47837 once the switch to one-pass validation after errors are read joined
// that dispatch; the one-pass function itself is built in index.js.
// 47881 with the interpreter's resolver exported for compile-time reference
// resolution (normalizeRefs), which lite carries because it carries the
// interpreter.
// 47904 with `_ataRaw()` handing out the plain shape (no ordering key).
// 47984 with the multi-match oneOf error as a function of its own
// (`__ataMulti`), which generated code builds from a branch count instead of
// running the branches; lite carries it because it carries the collapse.
// 48090 with the compile and preprocess caches bounded (_boundedSet in
// lib/validator-core.js): unbounded, they kept 1.2 GB after compiling each
// SchemaStore schema once. 48200 because the same tree measures 48090 bytes
// on an Apple M4 Pro and 48109 on the CI runners (Node 20 and 22), and the
// budget is for weight added, not for the toolchain's rounding.
// 48300 with validateJSON handing the document it parsed to its rejection,
// so reading the errors does not parse the text again.
// 48400 with the banded edit distance, which made reading the errors of
// SchemaStore's negative samples 8% cheaper where typo hints run.
// 48500 with validateJSON errors in validate()'s order without enrichment, and
// draft-07 dependencies on a property named "__proto__" kept (a silent accept).
// 48800 with enum membership and uniqueItems by Set and Map in the interpreted
// engine, which is lite's engine: SchemaStore's valid samples check 36% faster.
// 49200 with uniqueItems through a structural hash shared with generated code
// (lib/unique-items.js), in place of a canonical string per item.
// 49400 with the interpreter asking a leaf child for its verdict before
// building the paths for its errors: tsconfig's samples collect 42% faster.
// 49500 with the environment reads and the one `new Function` site behind
// two small modules (lib/env.js, lib/compile-fn.js): 28 bytes.
// 49800 with the position map resolved on the first read of a frame instead
// of with the error list (defineLazyFrames in lib/enrich-error.js): 266 bytes.
// 50100 with the deterministic rule in lib/regex-linear.js (49821 measured):
// 90 more SchemaStore patterns on the platform RegExp, at 3.5 to 5x the
// linear engine's speed per character.
// 51200 with draft-06 and 2019-09 read rather than taken for 2020-12: their
// meta-schemas are vendored so a `$ref` to them resolves offline, eight
// documents, about 1.1 KB of the growth.
// 51500 with the closure tree compiled after a schema's first 1000 calls
// rather than on the first (51259 measured): the first check of a 97 KB
// schema went from 9.45 to 5.83 ms in a bundle with code generation blocked.
// The growth is the tiering, the deep-data fallback to the closure tree, and
// custom keywords checked by the plain walk on nodes that are not leaves.
// 52000 with the error order following a `$ref` into another document
// (51733 measured): lite has the `schemas` option, and without it the two
// engines ordered such errors differently.
// 52500 after 1.52.0 (52228 measured): the typo distance counts a swap of
// two characters (lib/levenshtein.js) and normalization compares the copy in
// place instead of serializing it twice (lib/validator-core.js), which took a
// Stripe-sized OpenAPI document's load from 14.6 to 6.6 s in openapi-backend.
// 53000 (52740 measured): custom keywords that read their data's context
// (parentData and the rest, lib/interpreter-core.js) and normalized schemas
// cached per object (lib/validator-core.js), which took express-openapi-
// validator's first request on GitHub's API description from 10.5 to 1.1 s.
// 55100 (54767 measured): the interpreter coerces where each type is checked,
// reads the discriminator, checks formats registered for numbers, runs `post`
// keywords last and keeps anyOf and oneOf branch errors for keywords that
// change the data, all for compat.
// 54200 (53833 measured): compat's coercion and discriminator moved to
// lib/interpreter-compat.js and its scan questions to compat.js, so lite
// carries neither.
// 54400 (54239 measured, 54767 at 1.53.0): a required key holding undefined is
// missing in the interpreted engine too (lib/interpreter-core.js,
// lib/plan-compiler.js).
// 54600 (54581 measured, still under 1.53.0's 54767): draft-04 as a dialect,
// its vendored meta-schema and its URIs (lib/metaschemas.js, lib/dialect.js,
// lib/draft7.js).
// 54620 (54605 measured, still under 1.53.0's 54767): the linear regex
// engine's DFA loop reads its tables through locals, popxf-1.0 18% faster
// (lib/safe-regex.js).
// 54760 (54735 measured, still under 1.53.0's 54767): the URI family walks
// RFC 3986 in full (lib/uri-core.js, shared with the code generator), a
// uri-template literal's "%" needs two hex digits, and a quoted email local
// part is checked inside the quotes; 17 official format tests that failed now
// pass, and the old uri walks and their tables are gone from lib/formats.js.
// 54860 (54844 measured, 77 bytes over 1.53.0's 54767): the URI walk's
// authority read in one pass with a port and a bracketed host told apart,
// and the plain-reference scan in front of it, which keeps a reference check
// at the speed of the character scan it replaced.
// 54900: esbuild 0.28.2 on Windows measured 54863, 19 bytes more than 0.28.0
// here; the budget leaves room for the bundler, not for the package.
// 55600 (55503 measured, 736 bytes over 1.53.0's 54767): the interpreted
// engine's fused leaves, the leaf run inside the property step and the
// direct read of declared properties on ordinary objects (lib/plan-compiler.js),
// which take a document on this bundle's own engine from 195 to 144 ns.
// 55800 (55722 measured): the core's hooks for the browser build's
// on-demand code generator (lib/tiering.js is not in lite) and parse()
// declining without caching until the generator loads.
// 56200 (56167 measured): the interpreted engine gives plain linear patterns
// to the platform RegExp (plainLinear in lib/interpreter-core.js), which takes
// a form's first check on lite from 3.83 to 3.49 ms and a valid document from
// 205.8 to 193.0 ns; and the core's hook for the browser build's idle engine
// build (lib/tiering.js is not in lite).
// 57200 (57151 measured): the closure defaults pass, lite's, fills defaults
// in every schema applied to a value, as ajv's useDefaults does: through
// `$ref`, `allOf`, array elements, `additionalProperties`,
// `patternProperties` and `dependentSchemas` (lib/defaults.js, 484 to 1368
// bytes on its own). It stopped at `properties`, so a `required` property
// with a default behind a reference was rejected where ajv accepts it. It
// also stops where an object default refers back to an enclosing schema
// (Renovate's schema took it to the heap limit), and a schema with defaults
// builds its errors only when they are read.
// 57400 (57380 measured): the plan compiler comes through a dynamic import
// (lib/interpreter.browser.js), and this bundle does not split chunks, so it
// stays in and the code that loads it is added. With a bundler that splits,
// lite's first load went from 57283 to 51839 bytes.
// 57500 (57405 measured): the native engine's depth error has an entry in
// lib/error-codes.js, now that its walker rejects past its depth limit.
// 57700 (57599 measured): Standard Schema is built by lib/standard-schema.js,
// shared with the wrapper around a module written ahead of time
// (lib/compiled.js), which now carries `~standard` too; the bytes are the
// module boundary, the code moved as it was.
// 57800 (57706 measured): schemaOf(), the build-time placeholder whose run-time
// form is an error naming the plugin, and aotHost(), which picks the
// interpreted engine where code is compiled ahead of time.
// 57900 (57828 measured): tier 0, the shared verdict for flat object schemas,
// checks `format` on strings with the table the interpreted engine reads
// (formats.formatChecks), and answers the verdict on the interpreted engine
// too, not only on a first isValidObject(). A schema with an email field
// stays on it: 86 to 70 ns a valid document on Node's interpreted engine, and
// under Bun's ahead-of-time compiler 78 to 48. 85 bytes for this, 113 over
// 1.61.1 (57715) with the "aot" entry's mark in the core.
// 58800 (58722 measured): fixes from an outside scan, each with its test.
// The regular expression compiler caps its program and refuses escapes it
// would have read as literals (lib/safe-regex.js); the defaults pass keeps
// a visited set against repeated $refs, resolves a $ref inside an embedded
// $id against that resource, and matches patternProperties keys on the
// linear engine (lib/defaults.js); uniqueItems hashes every bit of a number
// (lib/unique-items.js); a long line's dataFrame is an excerpt
// (lib/data-positions.js); long error lists sort stably (lib/rejections.js);
// format lookups read own properties only (lib/tier0.js,
// lib/interpreter-core.js); coercion and removal stay off inherited objects
// (lib/validator-core.js). The native engine's setup moved out to
// lib/native-attach.js, which the browser build maps to a stub.
// 58820 (58813 measured): a compile that throws no longer leaves the
// validator marked compiled, where the next call's lazy method called itself
// until the stack ran out (lib/validator-core.js _ensureCompiled).
// 58830 (58822 measured): under verbose and plain errors, a collapsed
// anyOf/oneOf error keeps parentSchema, schema and data (lib/rejections.js
// stripOrdinal dropped them).
// 58900 (58891 measured): coerceTypes: 'array' wraps a lone top-level value
// on the interpreted engine too, as the generated pass did, so the two
// engines leave the same document (lib/validator-core.js buildCoercer).
// 58920 (58913 measured): a resource's anchor maps and the pattern cache made
// on first use, 0.54 KB less per interpreter of a small schema (7.83 to 7.29).
// 58940 (58932 measured): the compile reuses the cache key the code
// generator's twin check built for the same call, which kept ten route
// schemas' readiness where it was (66.8 against 68.1 us; without it 75).
// 59500 (59481 measured): the interpreted engine walks a closed object of 3
// to 32 names with for-in and checks its commonest leaves in place by code
// (lib/plan-compiler.js), an order form 189 to 139 ns with code generation
// blocked. All of it is in the plan compiler, which a bundler that splits
// loads on demand: lite's first load stays at 52237 bytes, the compiler's
// chunk goes from 6331 to 6899.
// 59900 (59784 measured): a property hidden from enumeration under a listed
// name is read on every interpreter path, as the generated code reads it
// (lib/interpreter-core.js eval, lib/plan-compiler.js both walks and the
// closed walk's bitmask of names met), and addSchema() refuses a schema
// after the verdict-only compile too (lib/validator-core.js). 314 bytes
// gzipped across the three files for the same answer on every path.
// 60500 (60442 measured): the tier-0 object verdict as one closure over its
// plan, bound directly where no code is generated; a node of enum or const
// alone admitted to tier 0; the interpreter's keywords read in one pass into
// a record (lib/tier0.js, lib/shape-classifier.js, lib/interpreter-core.js).
// An invalid flat form with code generation blocked 25 to 15 ns.
// 60850 (60814 measured): a schema node without a reference, applicator,
// unevaluated, tuple, contains or pattern/dependent keyword is a LeafPlan,
// whose 35 fields for those keywords live once on its prototype
// (lib/interpreter-core.js): 1000 tool-like schemas held 9.98 KB each after
// their first check, now 8.00. 317 bytes gzipped for 20% of every compiled
// schema's memory; no verdict or request row slower.
// 61150 (61101 measured): a union of objects that each require one property
// fixed by a primitive const goes straight to the branch the value names
// (tagged() in lib/plan-compiler.js). With code generation blocked a union
// of five messages 117 to 47 ns, nested tagged unions 349 to 324; 251 bytes.
// 61250 (61214 measured): the interpreted engine's index skipped for a schema
// with no id or anchor (_flatOf in lib/validator-core.js, the idle prebuild
// in lib/tiering.js deciding it the same way); a new schema's first check
// 16.3 to 13.8 us, 64 bytes.
// 61400 (61345 measured): the normalization scan reads each node's own names
// in one pass (lib/schema-scan.js) instead of asking about ten keywords by
// name, each a read that missed on a new object shape: a new schema's first
// check 12.2 to 10.7 us, 2000 schemas compiled 9% faster; 95 bytes. Folding
// the decisions into a shared function gzipped larger: not taken.
// 61450 (61441 measured): the rare-keyword test reads the keyword record's
// fields by name instead of looping over a list of names, a computed read
// V8 could not cache 21 times a node, and the first-check modules are held
// after their first load: building a tool-like schema's nodes 3.72 to 2.35
// us, 2000 schemas compiled 20% faster; 96 bytes. Marking the keywords in
// readKeywords' switch measured the same speed and 18 bytes more.
// 61560 (61552 measured): the normalization scan walks without a set of
// seen nodes and falls back to one past a depth or node budget, and skips
// the call on primitive values: a new schema's first check 9.49 to 8.86 us
// (median of nine); 102 bytes. Keeping the set-free walk alone saved 6
// bytes and most of the gain.
// 61710 (61700 measured): `idn-hostname` in the format table and the
// hostname scan noting `xn--` labels, with the IDNA2008 checks themselves
// left out of a browser build (lib/idna.browser.js, `ata-validator/idna`
// adds them); 148 bytes.
// 61730 (61722 measured): property defaults kept off arrays and the
// meta-schema loader ata-validator/ir reads (lib/vocabularies.js); 22 bytes.
// 61960 (61948 measured): collecting errors, anyOf and oneOf ask their
// branches for verdicts first and contains, not and if only for verdicts,
// on the walk and the closure tree, and isValidObject() with a preprocess
// pass takes the verdict instead of validate(); a rejected GeoJSON
// collection's errors 0.40 to 0.04 ms on the tree, prometheus' verdict 40 to
// 5 us with defaults; 226 bytes.
// 61875 (61861 measured): the vendored meta-schemas are held as each
// dialect reads them (scripts/gen-metaschemas.js) instead of rewritten at
// load, the draft-07, draft-06 and draft-04 ones included (the draft-04 one
// accepted `multipleOf: 0` and `exclusiveMaximum` without `maximum`); 87
// bytes less.
// 61710 (61698 measured): the date, date-time and uuid checks on shared
// digit pairs and one table; 163 bytes less.
// 61790 (61775 measured): asking anyOf's and oneOf's branches for their
// verdict first stops after four misses in a row, until a branch passes:
// where none passes it walked them twice (SchemaStore's pre-commit-config
// rejected 8% slower than 1.63.2, now level); 77 bytes.
// 61835 (61821 measured): the anyOf/oneOf collapse reaches its score, its
// oneOf-matched-twice error and the severity table through properties on
// its own functions, so the text generated code carries still works in a
// bundle whose names were minified (it threw there); 46 bytes.
// 61935 (61922 measured): a pattern is read in unicode mode wherever it is
// valid in it, in the linear engine and on the platform RegExp, so `^.$`
// matches "🐲" and `^.{2}$` does not (issue #94); 101 bytes, paid in part by
// folding the engine's class escapes and its DFA closure walk into one.
// 61965 (61964 measured): an `enum` or `required` that is not an array is one
// schema error, "invalid schema: "enum" must be an array", where the
// interpreter threw from inside itself or skipped `required` and accepted
// every object; 42 bytes.
// 61975 (61970 measured): isValidObject's first call marks its stub bound
// only once the compile has returned, so a compile that threw throws the
// same error on the next call instead of overflowing the stack; 6 bytes.
// 62010 (62008 measured): isValidObject fills a default from a document
// given through `schemas` as validate() does, where it answered before the
// fill and rejected what validate() accepted; 38 bytes.
// 62080 (62075 measured): removeAdditional keeps the keys a patternProperties
// pattern matches, matched by the interpreted engine's pattern compile, where
// it deleted them from a document that then passed (#117); 107 bytes. The
// private rejection fields before it took 40 off.
// 62900 (62890 measured): removeAdditional reaches closed objects in array
// elements, behind a $ref and in allOf members, and the values under
// patternProperties, additionalProperties and dependentSchemas, as the
// defaults pass does (issue #116), in lib/remove-additional.js, with a
// reachability worked out once per schema in linear time; 815 bytes.
// 62920 (62917 measured): whether a default is reachable is worked out once
// per schema in linear time, by the walk removeAdditional now shares; it grew
// exponentially on an allOf chain naming each definition twice; 27 bytes.
// 62950 (62942 measured): addSchema() names a document as the schemas option
// does and refuses a fragment-only $id, which it registered under undefined
// and then threw a TypeError on (issue #121), and both refuse any non-empty
// fragment-only $id; 25 bytes.
// 62980 (62976 measured): addSchema()'s refusal after compilation says how to get a
// validator of one's own when the schema object was compiled before (issue
// #122); 31 bytes.
// 63040 (63032 measured): the removal pass and the defaults module load only
// for a schema with a closed object in its text, which kept 0.25 ms off a
// server's first validated request; 56 bytes.
// 63180 (63166 measured): plainLinear scans characters in one loop in place
// of a sticky RegExp whose first call cost 100 to 160 microseconds (62823 on
// the 2.0 branch, 62768 before), and a second scanner, compiled only when a
// pattern has a group or `\uXXXX`, takes one level of group and that escape,
// so such a pattern gets the platform RegExp instead of the linear engine's
// first compile; 343 bytes.
// 63250 (63241 measured): a lone high surrogate counts as its own code
// point, length bounds stop scanning for pairs once decided, and a
// well-formed string is read only at the high half of each pair; 78 bytes.
// On the 1.x line from 1.65.0 to 1.66.0:
// 63064 (63059 measured): deep equality (enum, const, uniqueItems) reads the
// enumerable own keys of both sides, so an object with a non-enumerable key no
// longer compares differently by argument order; 27 bytes.
// 63090 (63083 measured): a lone high surrogate counts as its own code
// point, and length bounds stop scanning once decided; 51 bytes.
// 63110 (63103 measured): the defaults, removal and coercion passes resolve a
// relative $ref at its document's base, not by path suffix, so they no longer
// act on a different registered document; 71 bytes.
// 63180 (63171 measured): the three fixes above together in one tree.
// 63210 (63202 measured): a validator with a preprocess pass answers its
// buffer APIs through validate() unless the Node entry says its defaults
// cannot change a verdict; 31 bytes, the check itself left out of lite.
// 63350 (63345 measured): a schema holding a value JSON cannot carry gets a
// compile cache key of its own, read from the normalization walk; 174 bytes.
// 63230 (63226 measured): Validator.fromStandalone fills defaults from the
// documents given through `schemas` and before every verdict, as a Validator
// does; 55 bytes.
// 63440 (63434 measured): the sweep's fixes together in one tree.
// 63590 (63579 measured): a $ref that resolves to nothing, reached under not,
// an if condition, a oneOf branch, a contains with maxContains or unevaluated*,
// ends the whole validation instead of failing in place, which there could
// accept; 408 bytes.
// 63870 (63853 measured): the sweep's fixes and the unresolved $ref
// fix together in one tree.
// 63180 (63173 measured): the patternFallback option (issue #131): one
// optional hook argument through the interpreted engine's pattern compile, a
// key matcher for the defaults and removal passes, and the refusal that names
// the import; the option itself is in lib/pattern-fallback.js, which lite
// carries only when ata-validator/pattern-fallback is imported; 141 bytes.
// 64030 (64016 measured): the sweep's fixes, the unresolved $ref fix
// and the patternFallback option together in one tree.
// 63500 (63479 measured): Validator.fromStandalone lives with the loader of
// built modules (lib/aot.browser.js), which lite does not carry since it
// refuses the method, and the choice between the native walker and validate()
// for the buffer APIs lives in lib/buffer-gate.js, whose browser twin only
// throws; 537 bytes less.
// 63540 (63527 measured): under v1 a `$dynamicRef` written as a bare anchor
// name is read as that fragment (lib/interpreter-core.js dynamicRefUri), as
// the suite at e2a68a1 writes it, and the buffer APIs route that spelling
// through validate(); 48 bytes.
// 63690 (63677 measured): 1.66.0 merged into the 2.0 branch, the character
// scan with its group scanner and the code point counters above with 1.66.0's
// fixes in one tree (63250 on the 2.0 branch, 63500 on 1.66.0).
// 63270 (63252 measured): `assertFormat: false` leaves a custom keyword's
// parameters whole and removes formats as the schema is copied
// (lib/validator-core.js, lib/keywords.js); 11 bytes.
// 63680 (63669 measured): 1.66.0's tree above and the `assertFormat: false`
// fix together (63677 on the 2.0 branch with 1.66.0, 63252 on the fix's base);
// the copy without formats replaces stripFormatAssertions, 8 bytes less.
// 63710 (63696 measured): 1.x master merged in, whose v1 `$dynamicRef` rule
// and buffer-gate routing master measured at 48 bytes on its own tree; 46.
// 63380 (63372 measured): the native error table is registered by the
// addon's loader, so its stand-in is gone, and the core takes its platform
// files from this entry instead of requiring them; 162 bytes less.
// 63890 (63884 measured) on the 2.0 branch with that merged in, 183 over the
// 63701 this tree measured before it. The change is the same minified bytes
// here as on master (268 more against 276: the host written out in lite.js
// and lib/host.browser.js, less the native stand-in and the gate's twin), and
// gzip made 162 less of it there and 146 more here; the other 37 are the
// IDNA2008 stand-in looking for its registration again until it is there
// (lib/idna.browser.js).
// 63930 (63918 measured): the hostname walk on a class table and the email
// local part read to 65 characters at most (lib/formats.js).
// 64530 (64513 measured): the 1.x fixes since 1.66.0 brought over, which
// master measures at 64010 on its own tree: uniqueItems under hash collisions
// settles a bucket past 64 after the loop, pairwise up to 80 and by a sort
// over a total order past that (lib/unique-items.js), 565 bytes;
// dependentRequired and dependentSchemas read a key holding undefined as
// required does, 20; useDefaults fills such a key, 4; the three 1.66.1
// fixes brought before them (tier 0, toOutput), 5.
// 64508 measured with the closed object's key walk merged in.
// 64790 (64776 measured): every `new Validator(schema)` a validator of its
// own, answering through the cached one's methods, and taken off them when
// either is extended (issue #122).
// 64795 measured on the 2.0.0-rc.1 tree (64796 before the schema copy's
// defineProperty for names Object.prototype carries): the numeric keywords applied to
// every number, finite or not, and constants holding a number that is not
// finite declined, beside the change above.
// 64948 (64942 measured): the same ownership-tiers changes.
// 64935 measured with uniqueItems on an array of numbers checked through an
// open-addressing table of indices (_uqn in lib/unique-items.js, 0.14 to 0.33
// of the Set it replaces on Node 24, 26 and Bun). 65041 with the same table
// for the duplicate pair an error reports (_uqnp).
// 65185 (65184 measured) on the rc.2 candidate: the same branches merged.
// 65331 (65330 measured) with the url format check.
// 65339 (65339 measured): the error path's compiles say that their functions
// stay in the process (closedFor in lib/js-compiler.js).
// 65342 (65342 measured): an error's params are a copy per schema node, not
// the schema's own value (the error params fix), and format url asks the URL
// constructor again after a false from URL.canParse.
// 65407 (65407 measured): +65 for refusing bytes that are not UTF-8.
// 65782 (65782 measured): the exact multipleOf rule and the format grammars of
// uri-template, idn-email and iri, wrong accepts all.
// 65700 (65699 measured) with the defaults pass asking the interpreter what a `$ref`
// names instead of carrying a reading of its own (targetsOf in
// lib/interpreter-core.js), and leaving out a default that needs itself.
// 65800 (65798 measured) with the defaults pass in one file for every entry.
// 67800 (67753 measured) with coerceTypes behind references, allOf and settled
// branches, and removeAdditional 'all' and 'failing', both read as true before.
// 67904 (67904 measured): the typo hints leave out names too far off before
// computing their distance.
// 68580 (68580 measured): one reading of a `$ref` fragment in every writer
// (lib/draft7.js, lib/pointer.js, lib/local-refs.js), the closure tree that
// asks whether it comes back to a node on the same value
// (lib/plan-compiler.js), and the typo hint that reads the object its error is
// about (lib/suggestions.js).
const BUDGET = 68580

const result = esbuild.buildSync({
  entryPoints: [path.join(__dirname, '..', 'lite.mjs')],
  bundle: true,
  minify: true,
  platform: 'browser',
  format: 'esm',
  write: false,
  metafile: true,
  logLevel: 'error',
})

const inputs = Object.keys(result.metafile.inputs)
const generators = inputs.filter((f) => /lib\/(js-compiler|codegen-[a-z-]+|scan-compiler|clone-emit|aot|ts-gen|render-[a-z]+|output-format)\.js$/.test(f))
assert.deepStrictEqual(generators, [], 'the lite bundle carries modules it should not: ' + generators.join(', '))

const size = zlib.gzipSync(result.outputFiles[0].contents, { level: 9 }).length
assert.ok(size <= BUDGET, `ata-validator/lite is ${size} bytes gzipped, over its ${BUDGET} byte budget`)
console.log(`ok: ata-validator/lite bundles to ${size} bytes gzipped (budget ${BUDGET}), no code generator in it`)
