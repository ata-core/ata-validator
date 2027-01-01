# The ata CLI: compile, verify, diff

## Build-time compile (`ata compile`)

The `ata` CLI turns a JSON Schema file into a self-contained JavaScript module. No runtime dependency on `ata-validator`, so only the generated validator ships to the browser. For the ten-field user schema in `tests/fixtures/error-dx/user.schema.json` the module is 2.1 KB gzipped, full error detail included, against 123.9 KB for the runtime bundled for the browser (ata 1.51.0).

```bash
npx ata compile schemas/user.json -o src/generated/user.validator.mjs
```

The CLI emits two files: the validator itself and a paired `.d.mts` (or `.d.cts`) with the inferred TypeScript type plus an `isValid` type predicate.

```ts
import { isValid, validate, type User } from './user.validator.mjs'

const incoming: unknown = JSON.parse(req.body)

if (isValid(incoming)) {
  // TypeScript narrows to User here
  incoming.id      // number
  incoming.role    // 'admin' | 'user' | 'guest' | undefined
}

const r = validate(incoming)
// { valid: true, errors: [] } | { valid: false, errors: ValidationError[] }
```

CLI options:

| Flag | Default | Description |
|---|---|---|
| `-o, --output <file>` | `<schema>.validator.mjs` | Output path |
| `-f, --format <fmt>` | `esm` | `esm` or `cjs` |
| `--name <TypeName>` | from filename | Root type name in the `.d.ts` |
| `--abort-early` | off | Generate the stub-error variant, about a third of the source |
| `--order` | off | Hand errors out in the runtime's order (schema declaration order), not the order the collector found them in |
| `--coerce-types [array]` | off | Convert values to the schema's types before the check, as `coerceTypes: true` or `'array'` |
| `--remove-additional [all\|failing]` | off | Delete undeclared keys before the check, as `removeAdditional: true`, `'all'` or `'failing'` |
| `--use-defaults` | off | Fill each `default` before the check, as `useDefaults: true` |
| `--no-types` | off | Skip the `.d.mts` / `.d.cts` output |

A module answers `validate()` as the runtime does, with two differences a caller reading the module directly should know. The runtime fills in `default` values before it checks under `useDefaults: true`, and the module does not: where the schema declares a default the module exports `applyDefaults(data)`, the runtime's own pass, to call first. And the module returns its errors in the order its collector found them, which can put a field's `format` error before its `pattern` error, or behind a `$ref` a definition's `required` before its `properties`; `--order` sorts them as the runtime does. It is off by default because it costs bytes: 225 more gzipped for an eight-field form, about 1 KB for a small schema with references, whose key skeleton the module then carries, and 12.6% over 267 SchemaStore schemas. With both, a module matched the runtime's verdict, filled data and error list, in order, on every case of the official suites it compiles (1,500 groups, 5,324 cases across six dialects) and on 1,952 of SchemaStore's sample documents. `fromCompiled()` and modules that share the error runtime sort already and need neither.

For a project with many schemas, `ata build <glob>` compiles them all in one command:

```bash
npx ata build 'schemas/*.json' --out-dir build/validators --check
```

Run with `--watch` during development for incremental rebuilds.

In a production build (`--no-source`, or `NODE_ENV=production`), `ata build` can leave the
error collector out of the modules: each one carries its verdict and its schema, and takes
its errors from one `ata-errors.mjs` the build writes beside them. The build does this only
where it makes the output smaller, so a single small schema keeps its self-contained module.
The errors are the ones `new Validator(schema, { richErrors: false })` reports, in the same
order. Forty SchemaStore schemas imported into one app, minified with esbuild, go from 571.7 KB
to 224.9 KB gzipped, and from 61.5 ms to 29.5 ms to import with code generation blocked. A
rejected document costs more this way, since its errors come from an interpreted walk:
`--errors inline` keeps every module self-contained. `--mode schema` writes each module as
its schema and takes the verdict from the runtime too: forty SchemaStore schemas in one app
come to 104.4 KB gzipped against 224.9 KB as compact modules, and load and check each once in
23.4 ms against 35.8, while a check once warm costs about five times what generated code costs.
These are ata 1.54.0 figures; 1.51.0 measured 513.8, 213.3 and 102.4 KB, and the growth is the
RFC 3986 walk that every module with a `uri` or `uri-reference` field now carries.
Schemas that reference each other by `$id` are built against each other, and in schema mode
they are written once to a shared registry that keeps only the definitions the modules reach;
`--base-uri <uri>` names files that declare no `$id`. Eight Kubernetes kinds, whose schemas
share one 1.1 MB definitions file, come to 32.6 KB gzipped as schema modules against 68.6 KB
self-contained, on ata 1.51.0.

Bundle sizes for the 10-field user schema in `tests/fixtures/error-dx/user.schema.json`,
minified and gzipped, measured with `bun build --minify --target=browser` (Bun 1.4.6) on the tree after 2.0.0-rc.3:

| What the app imports | Size | Notes |
|---|---|---|
| `Validator` from `ata-validator` | 43.4 KB | The compiler ships with it, because a runtime schema can use any keyword |
| `isValid` from the compiled module | **1.0 KB** | Nothing else is reachable, so the error collector is dropped |
| `validate` from the compiled module | **1.4 KB** | One walk that decides and collects detailed errors |

`--abort-early` makes the generated source about three times smaller, and after
bundling it makes no difference: importing only `isValid` already leaves the error
collector unreachable, and a bundler drops it. Use the flag to cut the file on disk,
not to cut what ships.

To get the compiled module without changing code written against the runtime API, use
`compileAway` in [`@ata-project/unplugin`](https://github.com/ata-core/unplugin-ata): a
`new Validator(schema)` whose schema is known at build time is replaced with the compiled
module wrapped by `fromCompiled()` from `ata-validator/compiled`, which answers `validate()`,
`isValidObject()`, `validateJSON()` and `isValidJSON()` as the runtime does, defaults and errors
included. For the plugin's three-schema test entry a minified Vite build goes from 122.5 KB to
16.7 KB gzipped on ata 1.39.2. In Node, loading the wrapper and a compiled module and answering the first two
checks takes 1.12 ms where the runtime takes 6.63 ms (median of 15 fresh processes). Across
SchemaStore's 977 schemas, 725 can be compiled away; the rest stay on the runtime. Where the code only calls `isValidObject()` or `isValidJSON()`, the plugin uses
`fromCompiledVerdict()` from `ata-validator/compiled-verdict` instead, which carries no error pipeline: a
small app that only asks for a boolean bundles to 2.6 KB gzipped, against 12.1 KB with the full wrapper, on
ata 1.40.0 with `@ata-project/unplugin` 0.5.0. Where it reads errors but never validates JSON text, the plugin
uses `fromCompiledObject()` from `ata-validator/compiled-object`, the full wrapper without
`validateJSON()` and `isValidJSON()` and the position map behind them; and the wrappers fill
defaults with the compiled module's own `applyDefaults`. A form app with one validator that reads
errors and one that asks for a boolean went from 16.7 to 13.9 KB gzipped (esbuild, minified),
ata 1.61.0 against master with `@ata-project/unplugin` 0.11.0 and the change. The wrappers on
their own: full 13.8 to 12.8 KB, without JSON entry points 10.9, verdict only 2.7 to 1.6.
A validator built with `{ richErrors: false }` is compiled away as well: the module writes its
errors in that plain shape (`compiledModuleFor(schema, { plainErrors: true })`) and
`fromCompiledPlain()` from `ata-validator/compiled-plain` hands them out as they are, with no
error pipeline in the bundle, 2,753 B gzipped for the wrapper. Written with `order: true`, a
module that cannot order its own errors imports the sort from `ata-validator/order` (1.1 KB
gzipped, once in a page). Where the plugin sees a
validator only ever called (`v.validate(x)`, `v.isValidObject(x)`), never handed to other code,
it uses the bare wrappers of `ata-validator/compiled-bare` instead, which leave out Standard
Schema and the extension hook nothing can reach there: 0.3 KB gzipped for both, and
`ata-validator/compiled-bare-rich` for one that reads ata's own errors. On ata 1.61.1 the same form app
bundled to 10.7 KB gzipped, or 3.1 KB with `richErrors: false` on the validator that reads errors.
`serverModuleFor(schema)` from `ata-validator/build` writes the form for code that stays on a server:
the verdict, and the error programs the runtime uses, built when a refused document's errors are first
read. It takes its helpers from `ata-validator/compiled-server`, error pipeline included, so it is not
one for a page.
A validator handed only to a Standard Schema consumer the plugin knows (Hono's
`sValidator`, `hono-openapi`, TanStack Form, oRPC, tRPC, Elysia) takes `ata-validator/compiled-standard`, which
carries `~standard` alone on a module with plain errors: on ata 1.61.3 a Hono route on Cloudflare Workers went
from 21.0 to 12.2 KB gzipped, 4.4 KB over Hono by itself. The errors
then carry `keyword`, `instancePath`, `schemaPath`, `params` and `message`, as that option has
always given them, without `received`, `suggestion` or `docUrl`.

Programmatic API if you prefer to script it:

```javascript
const fs = require('fs');
const { toStandaloneModule } = require('ata-validator/build');

fs.writeFileSync('./user.validator.mjs', toStandaloneModule(schema, { format: 'esm' }));
```

Custom format functions either get their source embedded (the default, refused
at build time with a named error when the function would not survive
serialization) or, with `formatMode: 'inject'`, are supplied at load time
through a `setFormats()` export the module carries. `docs/API.md` has the
details.

**Fastify startup, 10 route schemas, from a cold process to the first validated request:
the default validator 27.2 ms, ata 9.0 ms, no build step required** (Node 25.2.1, ata-validator
1.63.1, 2026-11-06, loading each library included, the median of 7 fresh processes, three runs
agreeing). ata loads in 3.1 ms, registers the routes in 0.24 ms and compiles on the first
request, 5.6 ms, so counting only registration would overstate the gap; the default validator's
split is 8.5 ms to load, 17.6 ms to set up and 1.1 ms for the first request. The first request
here comes in the same tick as setup; a server that listens first has the code generator
loaded by then. Reproduce with `node benchmark/bench_fastify_boot.mjs`.

A server that listens first also gets the engine warmed: once the event loop is free, if a
validator was built and not yet called, ata runs one check of a small schema, accepted and
rejected, so that V8 compiles the generator's functions and the error builders then rather
than on the first request. Measured on a four-field schema with the generator already
loaded: the first verdict 3.1 to 3.4 ms without it, 0.5 to 0.6 with it; the first error
list 6.7 against 0.8; a second route's first verdict 0.9 to 1.0 against 0.7 to 0.9. It costs
the process 1.5 to 2 ms of CPU once. A script that builds a validator and checks in the
same tick never runs it, and the timer is unref'd, so a finished script does not stay for
it; `ATA_NO_WARM=1` turns it off.

## Proving the build (`ata verify`)

A module written at build time is only a good idea if it answers as the
runtime it replaced. `ata verify` checks that on the project's own schemas:

```bash
npx ata verify 'schemas/*.json' --samples test/fixtures
```

For each schema it loads the module `ata build` wrote beside it, makes
documents from the schema (200 by default, half of them with one rule broken,
then a document on either side of each bound the schema states),
reads the project's sample documents (JSON files, JSON Lines, or a directory
of them), and has both the module and a `Validator` built from the schema now
answer every one. Verdicts and error lists have to agree; a module whose
schema hash no longer matches the schema is reported stale. The exit code is
non-zero on any disagreement, stale module or missing module, so the command
works as a CI step. Schemas that refer to each other are verified as they were
built: together, and with the same `--base-uri`. This is the check that found the two silent divergences
fixed in 1.59.0 and 1.60.0, now in a form a project can run on every change.
It does not run the `.bun.ts` target, which needs Bun's compiler.

## What a schema change does (`ata diff`)

Reading two versions of a schema side by side says which keywords changed. It
does not say which documents change verdict, and that is the question before
a deploy: which requests that pass today get a 400 tomorrow. `ata diff` answers
it with documents:

```bash
npx ata diff schemas/user.json schemas/user-v2.json --samples test/fixtures
```

```
401 documents: 102 accepted by both, 293 rejected by both, 6 rejected only by user-v2.json, 0 accepted only by user-v2.json

Rejected by user-v2.json, accepted by user.json (a client sending these gets a rejection after the change):
  minimum@/age: 4 documents, 1 of them the project's own, must be >= 18
    {"email":"kid@example.com","name":"Kid","age":15}  (test/fixtures/signup-teen.json)
  maxLength@/name: 2 documents, must NOT have more than 40 characters
    {"email":"a@b.co","name":"abcdefghijabcdefghijabcdefghijabcdefghijabcdefghijabcdefghij...
```

The documents are the ones `ata verify` makes, from both schemas (200 each by
default, half with one rule broken, then a value on either side of every
bound), plus the project's own samples. Each one is checked by a `Validator`
built from each schema, and the ones that change verdict are grouped by the
rule that decides them, with one example each, the project's own document
when there is one. The exit code is 1 when a document the old schema accepts
is rejected by the new one, so a pull request that tightens a schema fails
the check until someone looks. Generated documents are a sample, not a proof:
a change this reports is real, one it does not report may still exist.
