# Server bundles: which entry, and what it costs

ata-validator checks a document against a JSON Schema in three ways on a
server. They give the same verdicts on the schemas below. They differ in what
a bundle carries, how long a process takes to build its validators, and what a
check costs once it has run many times.

| | bundle, 200 schemas, esbuild / Rspack | the entry alone, esbuild / Rspack | 200 validators built, one accepted document each | the same, and one rejected each | a hot check, 200 validators in turn | a hot check, one validator alone | heap |
|---|---:|---:|---:|---:|---:|---:|---:|
| `ata-validator` on Node | 193.5 / 184.8 kB | 187.5 / 178.4 kB | 33.6 ms | 140.4 ms | 181 ns | 19 ns | 60.2 MiB |
| `ata-validator/v2` with `formats`, `uri`, `patterns`, `pattern`, `more` | 20.6 / 20.3 kB | 6.1 / 5.8 kB | 14.6 ms | 14.5 ms | 668 ns | 232 ns | 11.6 MiB |
| `ata-validator/v2` with `formats`, `uri`, `patterns`, `pattern`, `more`, `codegen` | 209.1 / 199.6 kB | 6.1 / 5.8 kB | 21.9 ms | 22.8 ms | 230 ns | 29 ns | 49.5 MiB |
| modules written by `ata build` (production) | 103.9 / 80.4 kB | none | 17.2 ms | 30.6 ms | 135 ns | 17 ns | 20.1 MiB |

How these were measured, all from this repository
(`benchmark/server-bundles/`):

- The schemas are 200 small objects made by `benchmark/server-bundles/schemas.mjs`:
  number bounds, enums, formats (`email`, `uuid`, `uri`, `date-time`, `date`,
  most with a `pattern` beside them), tag lists, list responses that hold an
  entity, tagged unions, query objects and a shared object behind `$ref`. Each
  has an accepted document and a rejected one.
- Bytes: `node benchmark/server-bundles/measure.mjs bytes`. One bundle per
  row, platform node, ESM, minified, one file, gzip level 9; esbuild 0.28.2
  and Rspack 2.3.7 (`npm install` in `benchmark/server-bundles/rspack`). Each
  bundle builds every validator and reads the errors of a rejection, so the
  bundler keeps what a server that reads errors keeps, and each bundle was run
  from a directory with no `node_modules` before its size was taken. "The
  entry alone" is one small schema and the import, nothing registered.
- Start: `node benchmark/server-bundles/measure.mjs arms`, then
  `node benchmark/server-bundles/measure.mjs time start,start-rejected 11`.
  Milliseconds from process start to the end of the loop, less the same for an
  empty script, medians of 11 processes an arm with the arms rotated. Each arm
  ran twice under two names: 33.6 and 34.7 ms, 14.6 and 13.7 ms, 21.9 and
  21.5 ms in the first column, 140.4 and 139.8, 14.5 and 14.4, 22.8 and 22.9
  in the second.
- Hot: `node benchmark/server-bundles/measure.mjs time warm,hot 5`. "In turn"
  calls the 200 validators one after the other, as a server with many routes
  does, after 300 passes over them with an accepted and a rejected document;
  `validate()` of an accepted document, median of 5 processes (the arms run
  twice read 181 and 182 ns, 668 and 670 ns). "Alone" is one validator in a
  loop, the schema whose accepted document is the median length of the set
  (70 bytes). Heap is `heapUsed` at the end of the in-turn run.
- The row with `codegen`: the same one-file bundle as the others, so the
  generator is inside it. Its two hot cells and its heap come from
  `node benchmark/server-bundles/measure.mjs time warm-turning,hot-turning 5`,
  the same loops with the event loop turning while the validators warm up
  (a `setImmediate` after every pass, then 100 ms idle), because the hand-over
  to generated code waits for a timer. The run fails unless every validator
  was handed over; the arm run twice read 230 and 234 ns in turn. In `warm`
  and `hot`, which never yield, no validator is handed over, and the same
  arm reads 702 ns in turn and 233 ns alone. Code splitting, measured with `bytes`: the generator is a chunk
  of 185.6 kB with esbuild and 176.7 kB with Rspack, and the rest is 22.4 kB
  plus a 2.5 kB chunk with esbuild, 24.3 kB with Rspack.
- Node 24.19.0, Apple M4 Pro, one timed process at a time. The bytes were
  measured again on 2026-12-22, after changes to `multipleOf` and the format
  checks; the times and the heap are from the run of 2026-12-20, before them.
  `node benchmark/server-bundles/measure.mjs report` prints the table from
  `benchmark/server-bundles/results.json`.

## Which one

**`ata-validator` on Node** compiles each schema to JavaScript. It has the
fastest hot check of the two run-time entries and every method and option. It
is large in a bundle, because the compiler is in it, and compiling costs time
at start and memory. A process that has met 16 schemas answers a small
schema's accepted documents from an interpreted copy at first, and compiles a
validator at its first rejected document or its 64th call: that is the
difference between the two start columns. Choose it for a long-running server
that does not bundle, or where bundle size and start-up do not matter.

**`ata-validator/v2`** is the 2.0 Validator with nothing registered. A browser or
Worker bundle gets the same Validator with every piece from `ata-validator`.
It interprets the schema and generates no code. On these schemas its bundle is
0.11 of the Node entry's, it builds 200 validators that accept a document in
0.43 of the time (14.6 against 33.6 ms), and in 0.10 once each has rejected
one (14.5 against 140.4 ms), and its heap is 0.19 of the Node entry's. A hot
check of an accepted document is slower: 3.7 times across 200 validators
called in turn (668 against 181 ns), and 8.4 to 12.4 times for one validator
in a loop (232 against 19 ns at the median schema; 75 against 9 on the
smallest, 2,112 against 252 on the largest). A rejected document with its
errors read is faster in turn (661 against 1,334 ns). Choose it for a bundled
server, a function that starts often, or a program with many schemas.

**`ata-validator/v2` with the `codegen` piece** starts as the 2.0 Validator
does and then gets hot. A validator is answered by the interpreted engine
until it has been called 1,000 times within a second. Then the first such
validator loads the code generator, and each hot validator is built as the
Node entry's Validator on a timer, off the call path, and takes its own calls
over. A function that starts often and a server that stays up can use the
same import. Choose it for serverless functions and other processes that
start cold, and for many schemas that reject documents: 22.8 ms against the
Node entry's 140.4 with one rejection each, on the start columns above. What it
costs:

- Every piece the schemas need has to be registered. These need `formats`,
  `uri`, `patterns`, `pattern` and `more`. A schema that needs a piece that is
  not registered is refused on its first call.
- Errors have five fields, also after the hand-over, until `richErrors` is
  registered.
- The hand-over waits for a timer. A loop that never yields to the event
  loop, a synchronous batch job for instance, never gets hot and keeps the
  interpreted engine's speed: 702 ns in turn and 233 ns alone, against 230
  and 29 once handed over.
- It starts slower than the 2.0 Validator without the piece, 21.9 against
  14.6 ms on the first start column, since the one-file bundle carries the
  generator. Once hot its heap is 49.5 MiB, against 11.6 without the piece and
  60.2 for the Node entry.
- The generator is in the bundle, and it is most of it: in one file the
  bundle is 209.1 kB. With code splitting the generator is a chunk of its
  own, 185.6 kB with esbuild, which the first hot validator loads and a
  process that never gets hot does not; the rest is two files of 22.4 and
  2.5 kB.
- Once hot, a warm accepted check is slower than the Node entry's: 1.378
  times in turn (230 against 167 ns) and 1.230 times alone (29 against 24 ns
  at the median schema), both against the Node entry in the same scenarios
  with the event loop turning.

**Modules written at build time** have the fastest check and need no
ata-validator at run time. Each schema becomes code, so the bundle grows with
the number of schemas: about 390 bytes a schema here, on top of 26.0 kB for
the error runtime the production modules share (esbuild). Choose them for a
page with a few forms, where they are the smallest, and for a server's hottest
validators. For hundreds of schemas whose errors are read, `ata-validator/v2`
is the smaller bundle. `toStandaloneModule()` writes one self-contained module;
use `ata build` for many, which in a production build moves the errors' detail
into one file the modules share.

When the Node entry's compile pays for itself: from the start columns, it
costs about 0.629 ms a schema more than the 2.0 Validator takes to build one
((140.4 - 14.5) / 200). A hot accepted call is 487 ns faster in turn and 213
ns faster alone. A validator has to answer about 1,291 accepted documents in
turn, or about 2,951 alone, before the compile is repaid. A server that checks
a few hundred requests per route between deploys does not get there; one that
checks millions does.

A bundle that reaches both `ata-validator` and `ata-validator/v2` holds both
Validators. A library that imports `ata-validator` itself brings the Node
entry into a server bundle whatever the application imports.

## ata-validator/v2

```js
import { Validator } from 'ata-validator/v2'
import { formats } from 'ata-validator/features/formats'
Validator.use(formats)

const v = new Validator(schema)
```

It sits beside `ata-validator/v1`, which is the 1.x Validator under every
condition: each of the two is one Validator everywhere, and `ata-validator`
picks between them by platform. `ata-validator/v2` resolves to the same two
files under every export condition
(`index.v2.small.mjs`, `index.v2.small.js` for `require`), typed
by `index.v2.d.ts`. In a bundle for Node it is the same bytes as in a bundle
for a browser (`tests/test_v2_export_bundle.mjs`). It exports `Validator` and
`defineSchema`. `ata-validator/v2/load` is its `load(schema, options)`, which
imports the pieces a schema names and builds the validator; on Node,
`ata-validator/load` builds the Node entry's Validator instead.

It behaves the same everywhere, Node included. A schema that needs a piece
that is not registered (`formats`, `uri`, `pattern`, `patterns`,
`uniqueItems`, `deepEqual`, `defaults`, `metaschemas`, `draft7` and the
others in docs/migration-2.0.md) is refused on its first call with an
Error that starts with `ata2:` and names the import, never answered without
it, so a test that runs in Node sees what the bundle will do. It does not
register IDNA2008 by itself: a schema that asserts `idn-hostname` or
`idn-email` needs `import 'ata-validator/idna'`. What each piece adds to a
bundle is in [migration-2.0.md](migration-2.0.md#pieces); the figures there
are for a browser bundle and hold for a server bundle, since the files are the
same.

It does not have the buffer and batch methods (`isValid` on a buffer,
`countValid`, `batchIsValid`, `isValidNDJSON`, `isValidParallel`,
`isValidPrepadded`), `parse()`, `validateAndParse()`, the bundle statics,
`stream`, the tools (`toTypeScript`, the renderers), or the options `engine`,
`keywords`, `strictSchema`, `logger` and `source`, which it refuses by name.
A schema that declares a meta-schema with `$vocabulary` is refused.

On the official suite, through Node's resolution of `ata-validator/v2`, with
every piece registered and `import 'ata-validator/idna'`
(`node tests/test_v2_export_suite.mjs`, suite at 5010d02):

| dialect | answered as the suite expects, formats as annotations | format-assertion cases | refused by name | answers that differ from the Node entry |
|---|---:|---:|---:|---:|
| Draft 2020-12 | 1,395 of 1,402 | 815 of 815 | 7 | 0 |
| Draft 2019-09 | 1,365 of 1,372 | 803 of 803 | 7 | 0 |
| draft-07 | 1,036 of 1,036 | 735 of 735 | 0 | 0 |
| draft-06 | 942 of 942 | 358 of 358 | 0 | 0 |
| draft-04 | 723 of 723 | 247 of 247 | 0 | 0 |
| v1 | 1,369 of 1,369 | 787 of 787 | 0 | 0 |

The 14 refusals are the cases that declare a meta-schema with `$vocabulary`
(`ata2: vocabularies`); the Node entry answers them. With nothing registered, every case is either refused
by name or answered as the Node entry answers it. The same test holds every
answer and refusal equal to those of a separate copy of the 2.0 entry, bundled
for a browser.

### Through require

`index.v2.small.js` requires an ES module, so `require('ata-validator/v2')`
in plain Node needs Node's `require` of ES modules. Bundlers take the file
either way.

| Node | `require('ata-validator/v2')` and `require('ata-validator/v2/load')` |
|---|---|
| 24.18.0, 24.19.0, 25.2.1, 26.12.1 | return the module |
| the same with `--no-experimental-require-module` | throw `ERR_REQUIRE_ESM` |
| 20 and 22 | not run here. The release notes of Node 20.19.0 and 22.12.0 say `require` of ES modules is on by default from those versions; before them the call throws `ERR_REQUIRE_ESM`, as in the row above |

Where `require` of an ES module is not available, use `import`, or
`await import('ata-validator/v2')` from CommonJS. There is no second CommonJS
copy of the engine. Jest does not require ES modules by default, so
`require('ata-validator/v2')` fails in it; `require('ata-validator')` loads.

## A Standard Schema to JSON Schema bridge

The Node entry's Validator, the 2.0 Validator and a compiled module behind
`ata-validator/compiled-standard` all carry `~standard.jsonSchema`. A
framework that documents routes through `@standard-community/standard-json`
0.4.1 converts them as they are. Version 0.3.7 looks the vendor up in a table
of its own and throws:

```
standard-json: Unsupported schema vendor "ata-validator".
```

For those versions, register ata once, before the first route is documented:

```js
import { loadVendor } from '@standard-community/standard-json'

loadVendor('ata-validator', (schema, options) =>
  schema['~standard'].jsonSchema[options?.io === 'output' ? 'output' : 'input']({
    target: options?.target ?? 'draft-2020-12',
  }))
```

Run against this package with the three carriers: `standard-json` 0.3.7 with
`@standard-community/standard-openapi` 0.2.11 throws the error above from
`toJsonSchema`, `toJsonSchema.sync` and `toOpenAPISchema`, and converts all
three after the call; 0.4.1 with `standard-openapi` 0.2.12 converts them with
no call, and the call changes nothing there. The call must reach the copy of
`standard-json` the framework loads: where a package manager has installed
more than one, `npm ls @standard-community/standard-json` shows which.
