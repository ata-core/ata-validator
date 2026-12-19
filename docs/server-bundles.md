# Server bundles: which entry, and what it costs

ata-validator checks a document against a JSON Schema in three ways on a
server. They give the same verdicts on the schemas below. They differ in what
a bundle carries, how long a process takes to build its validators, and what a
check costs once it has run many times.

| | bundle, 200 schemas, esbuild / Rspack | the entry alone, esbuild / Rspack | 200 validators built, one accepted document each | the same, and one rejected each | a hot check, 200 validators in turn | a hot check, one validator alone | heap |
|---|---:|---:|---:|---:|---:|---:|---:|
| `ata-validator` on Node | 181.3 / 173.5 kB | 175.3 / 167.0 kB | 34.5 ms | 157.9 ms | 202 ns | 19 ns | 60.1 MiB |
| `ata-validator/v2` with `formats`, `uri`, `patterns` | 23.6 / 22.8 kB | 10.2 / 9.8 kB | 15.6 ms | 16.4 ms | 737 ns | 287 ns | 13.7 MiB |
| `ata-validator/v2` with `formats`, `uri`, `patterns`, `pattern`, `more`, `codegen` | 203.2 / 194.3 kB | 5.9 / 5.6 kB | TBD | TBD | TBD | TBD | TBD |
| modules written by `ata build` (production) | 106.4 / 77.6 kB | none | 18.1 ms | 32.1 ms | 150 ns | 18 ns | 20.7 MiB |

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
  ran twice under two names: 34.5 and 33.7 ms, 15.6 and 15.5 ms in the first
  column, 157.9 and 157.4, 16.4 and 16.6 in the second.
- Hot: `node benchmark/server-bundles/measure.mjs time warm,hot 5`. "In turn"
  calls the 200 validators one after the other, as a server with many routes
  does, after 300 passes over them with an accepted and a rejected document;
  `validate()` of an accepted document, median of 5 processes (the arms run
  twice read 202 and 200 ns, 737 and 734 ns). "Alone" is one validator in a
  loop, the schema whose accepted document is the median length of the set
  (70 bytes). Heap is `heapUsed` at the end of the in-turn run.
- The row with `codegen`: the same one-file bundle as the others, so the
  generator is inside it. Its two hot cells and its heap come from
  `node benchmark/server-bundles/measure.mjs time warm-turning,hot-turning 5`,
  the same loops with the event loop turning while the validators warm up
  (a `setImmediate` after every pass, then 100 ms idle), because the hand-over
  to generated code waits for a timer. The run fails unless every validator
  was handed over. In `warm` and `hot`, which never yield, no validator is
  handed over. Code splitting, measured with `bytes`: the generator is a chunk
  of 179.7 kB with esbuild and 171.4 kB with Rspack, and the rest is 22.4 kB
  plus a 2.5 kB chunk with esbuild, 24.2 kB with Rspack.
- Node 24.19.0, Apple M4 Pro, one timed process at a time.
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

**`ata-validator/v2`** is the 2.0 Validator, the one a browser or Worker
bundle gets from `ata-validator`, importable by that name on every platform.
It interprets the schema and generates no code. On these schemas its bundle is
0.13 of the Node entry's, it builds 200 validators that accept a document in
about half the time (15.6 against 34.5 ms), and in about a tenth once each has
rejected one (16.4 against 157.9 ms), and its heap is about a fifth. A hot
check of an accepted document is slower: 3.6 times across 200
validators called in turn (737 against 202 ns), and 6 to 15 times for one
validator in a loop (287 against 19 ns at the median schema; 92 against 9 on
the smallest, 1,982 against 315 on the largest). A rejected document with its
errors read is faster in turn (812 against 1,335 ns). Choose it for a bundled
server, a function that starts often, or a program with many schemas.

**`ata-validator/v2` with the `codegen` piece** starts as the 2.0 Validator
does and then gets hot. A validator is answered by the interpreted engine
until it has been called 1,000 times within a second. Then the first such
validator loads the code generator, and each hot validator is built as the
Node entry's Validator on a timer, off the call path, and takes its own calls
over. A function that starts often and a server that stays up can use the
same import. Choose it for serverless functions and other processes that
start cold, and for many schemas that reject documents: TBD ms against the
Node entry's TBD with one rejection each, on the start columns above. What it
costs:

- Every piece the schemas need has to be registered. These need `formats`,
  `uri`, `patterns`, `pattern` and `more`. A schema that needs a piece that is
  not registered is refused on its first call.
- Errors have five fields, also after the hand-over, until `richErrors` is
  registered.
- The hand-over waits for a timer. A loop that never yields to the event
  loop, a synchronous batch job for instance, never gets hot and keeps the
  interpreted engine's speed.
- The generator is in the bundle, and it is most of it: in one file the
  bundle is 203.2 kB. With code splitting the generator is a chunk of its
  own, 179.7 kB with esbuild, which the first hot validator loads and a
  process that never gets hot does not; the rest is two files of 22.4 and
  2.5 kB.
- Once hot, a warm accepted check is slower than the Node entry's, by TBD%
  in turn (TBD against TBD ns).

**Modules written at build time** have the fastest check and need no
ata-validator at run time. Each schema becomes code, so the bundle grows with
the number of schemas: about 407 bytes a schema here, on top of 25.0 kB for
the error runtime the production modules share (esbuild). Choose them for a
page with a few forms, where they are the smallest, and for a server's hottest
validators. For hundreds of schemas whose errors are read, `ata-validator/v2`
is the smaller bundle. `toStandaloneModule()` writes one self-contained module;
use `ata build` for many, which in a production build moves the errors' detail
into one file the modules share.

When the Node entry's compile pays for itself: from the start columns, it
costs about 0.71 ms a schema more than the 2.0 Validator takes to build one
((157.9 - 16.4) / 200). A hot accepted call is 535 ns faster in turn and 268
ns faster alone. A validator has to answer about 1,300 accepted documents in
turn, or about 2,600 alone, before the compile is repaid. A server that checks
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
(`index.v2.browser.mjs`, `index.v2.browser.js` for `require`), the files the
`browser`, `workerd` and `edge-light` conditions of `ata-validator` name, typed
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
(`node tests/test_v2_export_suite.mjs`, suite at e2a68a1):

| dialect | answered as the suite expects, formats as annotations | format-assertion cases | refused by name | answers that differ from the Node entry |
|---|---:|---:|---:|---:|
| Draft 2020-12 | 1,314 of 1,319 | 763 of 763 | 5 | 0 |
| Draft 2019-09 | 1,287 of 1,292 | 751 of 751 | 5 | 0 |
| draft-07 | 972 of 972 | 683 of 683 | 0 | 0 |
| draft-06 | 878 of 878 | 340 of 340 | 0 | 0 |
| draft-04 | 672 of 672 | 239 of 239 | 0 | 0 |
| v1 | 1,290 of 1,290 | 737 of 745 | 0 | 0 |

The 10 refusals are the cases that declare a meta-schema with `$vocabulary`
(`ata2: vocabularies`); the Node entry answers them. The 8 v1 format cases not
answered as the suite expects are RFC 9557 date-time strings, which the Node
entry rejects as well. With nothing registered, every case is either refused
by name or answered as the Node entry answers it. The same test holds every
answer and refusal equal to those of a separate copy of the 2.0 entry, bundled
for a browser.

### Through require

`index.v2.browser.js` requires an ES module, so `require('ata-validator/v2')`
in plain Node needs Node's `require` of ES modules. Bundlers take the file
either way.

| Node | `require('ata-validator/v2')` and `require('ata-validator/v2/load')` |
|---|---|
| 24.18.0, 24.19.0, 25.2.1, 26.12.1 | return the module |
| the same with `--no-experimental-require-module` | throw `ERR_REQUIRE_ESM` |
| 20 and 22 | not run here. The release notes of Node 20.19.0 and 22.12.0 say `require` of ES modules is on by default from those versions; before them the call throws `ERR_REQUIRE_ESM`, as in the row above |

Where `require` of an ES module is not available, use `import`, or
`await import('ata-validator/v2')` from CommonJS. There is no second CommonJS
copy of the engine.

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
