# Migrating to 2.0

2.0 changes what `ata-validator` resolves to in a browser bundle and in a
Workers or edge bundle. Code that runs in Node keeps its imports; the
changes there are that a `default` is filled in only under `useDefaults: true`
([Defaults](#defaults)), and that the native engine is no longer installed by
default ([The native engine is an opt-in](#the-native-engine-is-an-opt-in)).

2.0.0-rc.11 is a release candidate under the `next` dist-tag:
`npm install ata-validator@next`. A plain `npm install ata-validator` still
installs the 1.x line, the `latest` tag.

## Who has to change something

| How the package is loaded | What it resolves to in 2.0 | Change needed |
|---|---|---|
| Node, `import` or `require` | `index.mjs`, `index.js`, as in 1.x | `useDefaults: true` where a default must be filled in |
| A bundle for Node (the `module` condition) | `index.bundle.mjs`, as in 1.x | the same |
| The `aot` condition | `index.aot.mjs`, `index.aot.js`, as in 1.x | the same |
| A browser bundle (the `browser` condition) | `index.v2.browser.mjs`, `index.v2.browser.js` for `require` where the bundler sets the `module` condition | `useDefaults: true` where a default must be filled in, and what the sections below list |
| Cloudflare Workers and Vercel Edge (`workerd`, `edge-light`) | the same two files as the `browser` condition | the same |
| Jest with the jsdom or the edge environment, `require` | `index.js`, `index.edge.js`, as in 1.x | `useDefaults: true` where a default must be filled in |
| `ata-validator/v2`, new, under every condition | `index.v2.small.mjs`, `index.v2.small.js`: the same Validator with nothing registered | nothing; a choice ([server-bundles.md](server-bundles.md)) |
| `ata-validator/v1`, under every condition | the 1.x Validator ([below](#the-1x-validator-ata-validatorv1)) | nothing |

On every entry, Node included, `format: "url"` is checked: a string the
platform's `URL` does not parse is refused, where 1.x did not know the name and
let every string pass ([API.md](API.md#supported-formats)). `uri` has not
changed. `formats: { url: () => true }` keeps the old answer.

On every entry `multipleOf` is exact on the two numbers as decimals, where 1.x
let a small rounding error pass. The result of `0.1 + 0.2`, which is
`0.30000000000000004`, is no multiple of `0.1` any more, so round a computed
value before it is validated.

On every entry the reference `#/` names the property `""`, as JSON Pointer says,
where 1.x read it as the whole document. Write `#` for the document itself: a
`$ref: "#/"` where the schema has no property `""` names nothing, so the Node
entries refuse every value that reaches it, as the root import does in a browser or worker
bundle, and `ata-validator/v2` refuses the schema at the first call.

`uri-template`, `idn-email`, `iri` and `iri-reference` refuse characters their
grammars leave out, such as `|` in a template's literal text or a comma in an
unquoted mailbox ([CHANGELOG.md](../CHANGELOG.md) lists them).

`Validator.bundleStandalone()` and `Validator.bundleCompact()` throw for a
schema no validator can be generated for, and name its index and `$id`. 1.x
wrote `null` in its place, so the build passed and the program threw at the
first call. A build that bundles schemas it may never call passes
`onMissing: 'null'` to keep the `null`, and checks a place before it calls it.
Where code generation from strings is blocked they throw with that option too,
since every place would be `null`: run the build step where it is allowed. The
bundle it writes needs none. `Validator.bundle()` still writes `null`, and
`loadBundle()` answers for that place with a `Validator`.

The Node entries keep the 1.x Validator with every option, method and export
this page lists as gone from the other two. In a server bundle that is
203.6 kB for `import { Validator } from 'ata-validator'` alone (esbuild,
platform node, minified, gzip level 9), since the code generator is in it;
`ata-validator/v2` is the 2.0 Validator there, 6.0 kB.
[server-bundles.md](server-bundles.md) has what each costs at start and once
hot, measured on 200 schemas. The subpath exports
(`ata-validator/compat`, `/build`, `/aot`, `/compiled` and the others) are the
same files as before. New in 2.0: `ata-validator/v2` and
`ata-validator/v2/load`, the 2.0 Validator and its `load` under every
condition, `ata-validator/features`,
`ata-validator/features/<name>` and `ata-validator/v2/plugin-core`, which the
build plugin uses, and `ata-validator/v2/verdict-core`, the 2.0 Validator with
a second engine for a process that keeps its validators
([v2-edge.md](v2-edge.md)).

`ata-validator/v2/verdict-core` and `ata-validator/v2/plugin-core` each have
two files behind them. Under the `browser`, `workerd` and `edge-light`
conditions they carry no IDNA2008, as the root import does not. Elsewhere
(Node, a bundle for a server) the export map names a file that
registers IDNA2008 first and reads it with the first name that needs it, so
`idn-hostname`, `idn-email` and `xn--` hostnames are checked there with no
import. Run here in Node and through esbuild; Bun and Deno resolve the same
file by the export map and were not run.

Nothing in the package depends on the `imports` field of `package.json`.
An earlier 2.0 build, never published, reached three platform files through it (`#idna`,
`#native-message`, `#native-codes`), and a resolver that does not read that
field could not load the package at all, the Node entry included. The field
is gone: the entries hand the core its platform files, and the 2.0 files
name the one they need exactly.

## The 1.x Validator: ata-validator/v1

`ata-validator/v1` is the Validator of 1.x under every condition: the 1.x
browser entry in a browser bundle, the 1.x edge entry under `workerd` and
`edge-light`, and the Node entry in Node, where it is the same module as
`ata-validator`. A page that needs something this note lists as gone changes
one line:

```js
import { Validator, validate } from 'ata-validator/v1'
```

Measured as the table in the next section: 62,813 B first load in a browser
bundle (the entry and the chunks it imports statically, in a build with code
splitting), and in a Workers bundle of `import { Validator } from
'ata-validator/v1'` alone 70,736 B on esbuild's neutral platform and 70,898 B
built as wrangler builds it (esbuild's browser platform with the `browser`
condition). The 1.x edge entry registers IDNA2008
itself from 2.0, so both builds check `hostname` and `idn-hostname`; a
wrangler build of it checked neither before. In a browser bundle
`ata-validator/v1` has no IDNA2008 without `import 'ata-validator/idna'`, and
from 2.0 it then rejects every `idn-hostname` value and every `hostname`
with an `xn--` label, where it accepted them unchecked. A page that does not import it
carries none of it. A bundle that imports both holds both
Validators.

## Why

The 2.0 entries carry a smaller Validator. Measured on the packed tarball
with esbuild 0.28.2, minified, gzip -9, for a page whose only import is
`import { Validator } from 'ata-validator'`:

| Bundle | 1.66.0 | 2.0.0-rc.1 | 2.0.0 |
|---|---:|---:|---:|
| browser, first load | 58,843 B | 10,107 B | 28,467 B |
| Workers (`workerd`), wrangler's defaults or esbuild's neutral platform | 68,579 B | 10,107 B | 28,467 B |
| the same page on `ata-validator/v2` | | 10,107 B | 6,170 B |

The three conditions resolve to one file, and no file it reaches is one the
`browser` field of `package.json` maps, so the bundle is the same bytes
whichever way it is built, with that field read or not. wrangler 4 leaves esbuild's platform
unset, which is `browser`; the 1.66.0 Workers figure is a neutral-platform
build.

The root import has the pieces most schemas need registered: every keyword,
references to other documents, `useDefaults`, the older spellings, and the
formats `date`, `date-time`, `time`, `duration`, `email`, `hostname`, `ipv4`,
`ipv6`, `uri`, `uri-reference`, `url`, `uuid` and `regex`. An error has the five plain
fields and `code`, in the order Node gives.

What it leaves out is a piece the page registers, with its import line and
`Validator.use()`:

| Needed by | Import | Bytes added to the 28,467 B bundle |
|---|---|---:|
| `docUrl`, `expected`, `received`, `suggestion` and the other rich error fields; `richErrors: true` | `ata-validator/features/richErrors` | 6,611 |
| `verbose: true` | `ata-validator/features/verbose` | 2,130 |
| `coerceTypes` | `ata-validator/features/coerceTypes` | 1,776 |
| `removeAdditional` | `ata-validator/features/removeAdditional` | 2,309 |
| the `errorMessage` keyword | `ata-validator/features/errorMessages` | 2,230 |
| a `$ref` to a json-schema.org meta-schema | `ata-validator/features/metaschemas` | 2,437 |
| `json-pointer`, `relative-json-pointer`, `uri-template` | `ata-validator/features/formats` | 1,137 |
| `iri`, `iri-reference` | `ata-validator/features/uri` | 1,064 |
| `idn-hostname`, `idn-email`, and a `hostname` with an `xn--` label | `import 'ata-validator/idna'`, no `Validator.use`, with `formats` for the first two | 2,670 |

```js
import { Validator } from 'ata-validator'
import { richErrors } from 'ata-validator/features/richErrors'
Validator.use(richErrors)
```

**Code that reads `err.suggestion`, `err.expected` or `err.docUrl` in the
browser needs `richErrors` registered.** Without it those fields are not on
the error, and nothing is thrown, since an error's shape is not something a
schema asks for. Everything else in the table is refused by name on the first
call, with the import line to add, and never answered without the piece. With
all of it registered the bundle is 45,898 B, and `validate()` reports the
errors the Node entry reports, field for field
(`tests/test_gate_browser_entry.js` compares the two on the official suite's
six dialects). Two things it does not do as Node does: a schema that declares a
meta-schema with `$vocabulary` is refused (`ata2: vocabularies`), and the error
of `validateJSON()` on text that is not JSON has the five plain fields. The
options it refuses are under [Options](#options). The build plugin
keeps a page smaller than that: a schema it compiles brings no Validator, and a
file it reads whole takes `ata-validator/v2` with the pieces its schemas name.

`ata-validator/v2` is the engine alone, with Standard Schema. It answers a schema
that names no format, no `pattern`, no `uniqueItems`, no `const` or `enum` of
an object or an array, no reference to another document, no `$dynamicRef`,
no `unevaluated*` and none of the rarer keywords, in the 2020-12, 2019-09
and draft-07 spellings. Anything else a schema names is a piece the page
registers (the table under Pieces below), and a schema that needs one that
is not registered is refused by name. With `formats`, `uri`, `pattern`,
`patterns`, `uniqueItems`, `defaults` and `draft7` registered the bundle is
23,174 B, with `metaschemas` and `resources` as well 27,248 B, and with every
piece of `ata-validator/features/groups`' `all` 29,384 B.
`import 'ata-validator/idna'` adds 2,850 B beside `formats`. With every piece
registered it answers every group of the official suite, in all six
dialects, as the Node Validator does (`scripts/gate.js`, the `table core`
paths). The cases that declare a
meta-schema with `$vocabulary` are refused with `ata2: vocabularies`.

The 1.66.0 browser entry also loads the code generator later, in chunks of
its own, once a validator is used often; the 2.0 browser entry does not load
it unless the page registers the `codegen` feature.

## What the 2.0 entries export

Two names: `Validator`, and `defineSchema`, the typed identity function the
Node entry has for writing a schema inline, so a module shared by a server
and a page can import it from either. A page that imports `defineSchema`
beside `Validator` carries no more bytes than one that does not (esbuild,
minified, gzip level 9), and a module that imports `defineSchema` alone
carries none of the engine (`tests/test_define_schema_bundle.js`). The
`require` form carries the whole entry whichever name is read, in a browser
bundle 29,598 B for `ata-validator` and 6,654 B for `ata-validator/v2`, so
import it there.
`ata-validator/v2/verdict-core` exports `Validator` alone. There is no
default export.

Gone from the browser and worker entries: `compile`, `validate`,
`validateAsync`, `parseAsync`, `parseJSON`, `version`, `createPaddedBuffer`,
`SIMDJSON_PADDING`, `schemaOf`, `toTypeScript`,
`renderPretty`, `renderCompact`, `renderJSON`, `toOutput`, `toRetryMessage`,
`describeSchema`, and the default export.

On the class:

- Kept: `validate`, `isValidObject`, `validateJSON`, `isValidJSON`,
  `addSchema`, `~standard`.
- New: `Validator.use(...features)`, and `load(schema, options)` from
  `ata-validator/load`.
- Gone: `isValid`, `countValid`, `batchIsValid`, `isValidNDJSON`,
  `isValidParallel`, `isValidPrepadded`, `parse`, `validateAndParse`,
  `engine`, and the statics `bundle`, `bundleCompact`, `bundleStandalone`,
  `fromStandalone`, `loadBundle`.

Modules written by `ata build` do not go through the Validator class. They
load through `ata-validator/compiled` and its siblings, as before.

Types follow the conditions. Under `browser`, `workerd` and `edge-light` the
root import is typed by `index.v2.d.ts`, the surface above, so a removed
name or a refused option is a type error. TypeScript reads those conditions
only where the project sets them (`customConditions` in tsconfig, with
`moduleResolution: "bundler"`); without them it reads the Node declarations,
and a missing named import then shows as an error from the bundler.

## Errors

On Node, Deno and Bun the root import gives the rich fields by default, as 1.x
did (`code`, `docUrl`, `expected`, `received`, `detail`, `rank` and the rest).
In a browser or worker bundle it gives the five fields below and `code` until
the page registers `richErrors` ([Why](#why)). On `ata-validator/v2`, without
that feature, and anywhere under `richErrors: false`, an error has five fields:

```js
{ keyword: 'type', instancePath: '/a', schemaPath: '#/properties/a/type',
  params: { type: 'integer' }, message: 'must be integer' }
```

A value in `params` that comes from the schema, such as the list of an
`enum` or the value of a `const`, is a copy and not the schema's own object,
so editing it changes neither the schema nor a verdict. On the 2.0
entries the errors of one validator share that copy: copy a params value
before editing it.

To get the rich fields on `ata-validator/v2`:

```js
import { Validator } from 'ata-validator/v2'
import { richErrors } from 'ata-validator/features/richErrors'
Validator.use(richErrors)
```

`Validator.use()` registers a feature for every Validator of the bundle. Call
it once, before the first validator is used.

The Validator of the Node entries carries every feature. `Validator.use()`
there does nothing and returns the class, so a module that runs on both
sides, in a server render and in the page, calls it the same way. A test
run in Node therefore does not see the refusals of `ata-validator/v2` unless it
imports that name, which is the same Validator in Node.

`validateJSON()` on text that is not JSON returns the `__parse__` error with
five fields. The frame of the text that 1.x attached is not there.

## Pieces

The root import has most pieces of this section registered; the ones it
leaves out are in the table under [Why](#why). On `ata-validator/v2`, the engine alone, what only some
schemas need is a piece, registered once for every Validator of the bundle:

```js
import { Validator } from 'ata-validator/v2'
import { formats } from 'ata-validator/features/formats'
import { uri } from 'ata-validator/features/uri'
Validator.use(formats, uri)
```

A schema that needs a piece that is not registered is refused: an `Error`
whose message starts with `ata2:`, names the piece and gives the import line
to add (`... after import { formats } from 'ata-validator/features/formats'`),
thrown by the first
`validate()`, `isValidObject()`, `validateJSON()` or `isValidJSON()` call of
that validator, and by every call after it. It is never answered without the
piece.

| Needed by | Refusal starts with | Import | Bytes added to the 6,147 B bundle |
|---|---|---|---:|
| a `format` the engine asserts | `ata2: format email needs 'ata-validator/features/formats'` | `ata-validator/features/formats` | 2,636 |
| `uri`, `uri-reference`, `iri`, `iri-reference` | `ata2: format uri needs 'ata-validator/features/uri'` | `ata-validator/features/uri` | 3,680 |
| both | | `formats` and `uri` | 3,778 |
| one format only | the same | `ata-validator/features/formatEmail` and the like | email 1,141, uri 1,586, date-time 480, date 218, time 497, uuid 207, hostname 363, ipv4 98, ipv6 461, url 159 |
| `pattern` or `patternProperties` | `ata2: pattern needs 'ata-validator/features/pattern'` | `ata-validator/features/pattern` | 959 |
| a pattern the platform RegExp does not run in linear time | `ata2: pattern ^(a+)+$ needs 'ata-validator/features/patterns'` | `ata-validator/features/patterns`; the schema needs `pattern` too | 3,226 |
| `uniqueItems: true` | `ata2: uniqueItems needs 'ata-validator/features/uniqueItems'` | `ata-validator/features/uniqueItems` | 1,744 |
| `const` or `enum` of an object or an array | `ata2: const of an object or an array needs 'ata-validator/features/deepEqual'` | `ata-validator/features/deepEqual` | 171 |
| `contains`, `propertyNames`, `dependentRequired`, `dependentSchemas` and the rarer keywords | `ata2: dependentRequired needs 'ata-validator/features/more'` | `ata-validator/features/more` | 451 |
| `unevaluatedProperties`, `unevaluatedItems` | `ata2: unevaluatedProperties needs 'ata-validator/features/unevaluated'` | `ata-validator/features/unevaluated` | 367 |
| `$dynamicRef`, `$recursiveRef` | `ata2: $dynamicRef needs 'ata-validator/features/dynamic'` | `ata-validator/features/dynamic` | 1,615 |
| a `$ref` to another document, given by `addSchema()` or the `schemas` option | `ata2: $ref other.json needs 'ata-validator/features/resources'` | `ata-validator/features/resources` | 1,232 |
| a `$ref` to a json-schema.org meta-schema | `ata2: $ref http://json-schema.org/draft-07/schema# needs 'ata-validator/features/resources'`, then the same for `metaschemas` | `ata-validator/features/metaschemas`, which brings `resources` | 4,051 |
| `useDefaults: true` | `ata2: option useDefaults needs 'ata-validator/features/defaults'` | `ata-validator/features/defaults` | 6,815 |
| a keyword of an older spelling (`items` as a list, `nullable`, boolean exclusive bounds), a schema that declares draft-06 or draft-04, or default filling on one | `ata2: items as a list needs 'ata-validator/features/draft7'`, `ata2: this dialect needs 'ata-validator/features/draft7'` | `ata-validator/features/draft7` | 749 |
| `format: "idn-hostname"` or `"idn-email"`, asserted | `ata2: format idn-hostname needs 'ata-validator/idna'`, once `formats` is registered | `import 'ata-validator/idna'`, no `Validator.use` | 2,850 beside `formats` |
| the `branchErrors` and `params` of an `anyOf` or `oneOf` error | none: the error is reported without them | `ata-validator/features/branches` | 434 |
| errors in the order of the schema as written | none: the errors are reported in the engine's order | `ata-validator/features/order` | 687 |
| a `$ref` that resolves to nothing, failed where it stands | `ata2: cannot resolve $ref X: add its schema by addSchema() or the schemas option, with 'ata-validator/features/resources', or 'ata-validator/features/lax' beside it` | `ata-validator/features/lax`, beside `resources` | 521 |

Measured on the packed tarball of 2.0.0-rc.8 with esbuild 0.28.2, minified,
gzip -9, for a page that imports the piece, then the Validator, registers the
piece and keeps the class.
All of `formats`, `uri`, `pattern`, `patterns`, `uniqueItems`, `defaults` and
`draft7` together add 17,172 B.

The engine reads the 2020-12, 2019-09 and draft-07 spellings with no piece.
`draft7` is for a keyword only an older spelling has, for a schema that
declares draft-06 or draft-04, and for the passes over the document and the
features that show the schema, which work on a rewritten copy. A schema in
the 2020-12 spelling never needs it.

### Defaults

What changed: a `default` in a schema is an annotation on every entry. It is
filled in only when the validator is built with `useDefaults: true`. With the
option left out or false, validation does not change the document. 1.x
filled defaults in Node unless `useDefaults` was false.

This holds for the Node entries, `ata-validator/v1` (in Node the same module
as the root import), `ata-validator/lite`, the edge entries,
`ata-validator/v2/verdict-core` and `ata-validator/v2/plugin-core`,
`Validator.fromStandalone`, the compiled-module wrappers
(`ata-validator/compiled` and its siblings take `{ useDefaults: true }` or,
for the bare wrappers, `true` as their last argument), `Validator#parse()`,
and the `parse()` export of a module written by `toStandaloneModule`, which
fills only when the Validator it was built from had the option. A `parse()`
without the option copies the document as sent, and no longer declines a
schema where a required property has a default. A module
still exports `applyDefaults(data)` where its schema has a default, and
`validate()` of a module never called it. The writers of
`ata-validator/ir` (`specialize`, `compileClosures`, `tablePlan` and the
others, which the build plugin uses) follow the same rule.

Why: the specification treats `default` as an annotation, and a validator
that rewrites its input when nobody asked for it surprises the caller. A
document is now the same object, with the same keys, before and after it is
checked.

The fix is one option:

```js
const v = new Validator(schema, { useDefaults: true })
```

With it, the values filled in, their order and the answers are those of 1.x.
Without it, a document that relied on a default to satisfy `required`, or a
`const`, `enum` or `if` that reads the filled value, is now rejected or
answered on the document as sent.

On `ata-validator/v2` the option needs the `defaults` piece. A module that
runs on both sides and relies on filling passes `useDefaults: true`.

### A schema that arrives at run time

The root import builds one with `new Validator(schema)`, as in 1.x. On
`ata-validator/v2`, or to keep the pieces out of a page's first load:

```js
import { load } from 'ata-validator/load'
const validator = await load(schema)
```

`load` builds the validator, reads the name of each piece its refusals ask
for, imports those pieces together and resolves to the validator, built.
Where the bundler splits chunks, `load` adds 1,736 B to a page's first load
(7,774 B against 6,038 B for the same page with `new Validator`, one object
schema with a required string), and each piece is a request made when a
schema needs it. In a bundle of one file every piece is in the file.
On Node, where the Validator carries everything, `load` resolves to
`new Validator(schema, options)`.

## Features

The root import has `formatsOff` and `abortEarly` of these registered. The
others are registered there too, at the cost in the table under [Why](#why).
On `ata-validator/v2` what an option needs is refused by name until the page
registers it, in the same way.

| Needed by | Refusal | Import | Bytes added to the 6,147 B bundle |
|---|---|---|---:|
| the rich error fields; `richErrors: true` | `ata2: option richErrors needs 'ata-validator/features/richErrors'` | `ata-validator/features/richErrors` | 11,604 |
| `verbose: true` | `ata2: option verbose needs 'ata-validator/features/verbose'` | `ata-validator/features/verbose` | 7,034 |
| `coerceTypes` | `ata2: option coerceTypes needs 'ata-validator/features/coerceTypes'` | `ata-validator/features/coerceTypes` | 7,995 |
| `removeAdditional` | `ata2: option removeAdditional needs 'ata-validator/features/removeAdditional'` | `ata-validator/features/removeAdditional` | 8,495 |
| the `errorMessage` keyword in a schema | `ata2: errorMessage needs 'ata-validator/features/errorMessages'` | `ata-validator/features/errorMessages` | 7,205 |
| `assertFormat: false` | `ata2: option assertFormat needs 'ata-validator/features/formatsOff'` | `ata-validator/features/formatsOff` | 4,770 |
| `patternFallback`, any value | `ata2: option patternFallback` | `ata-validator/features/patternFallback` | 7,598 |
| `abortEarly: true` | `ata2: option abortEarly needs 'ata-validator/features/abortEarly'` | `ata-validator/features/abortEarly` | 151 |

Each figure is that feature alone. They share the code that makes the
schema's rewritten copy, so two of them together add less than their sum.

`patternFallback` is for schemas that come from others: `'reject'` refuses a
pattern that could backtrack on the platform RegExp, and a function hands it
to a matcher of yours ([API.md](API.md), the options table). Beside `pattern`
and `patterns`, which a page that checks patterns has already, it adds
4,346 B, since it shares their pattern parser. What to know on this entry:

- The option is settled at the validator's first use, as everything about its
  schema is. `'reject'` throws, and a function is asked, at the first
  `validate()`, `isValidObject()`, `validateJSON()`, `isValidJSON()` or
  `addSchema()`, not in the constructor. The Node entries do both in the
  constructor.
- Without the piece the option is refused as one the entry does not know,
  whatever its value, `'platform'` included. One the options object inherits
  or does not enumerate is refused at the first call.
- Register `pattern` and `patterns` with it. Only the linear engine can tell
  which patterns it takes, so without `patterns` a pattern it would have to
  judge, `^(a+)+$` or `^(a)\1$`, is refused with `ata2: pattern ^(a)\1$ needs
  'ata-validator/features/patterns'`, as it is without the option. It is
  neither handed to the function nor run on the RegExp. Under the option this
  holds for every pattern in the documents, one that no reference reaches
  included.
- `load()` fetches the three pieces as a schema needs them, and builds the
  validator again after each, so a function can be asked about a pattern more
  than once while it loads.
- `featuresFor()` names the pieces and does not judge the value: it neither
  asks the function nor refuses under `'reject'`. The validator does.
- With the `codegen` piece, a validator that holds a matcher of yours is not
  handed over to generated code.
- It works on `ata-validator/v2/plugin-core`, the same class, and on
  `ata-validator/v2/verdict-core`. `compile()` of `ata-validator/v2/web` has
  no such option.

On `ata-validator/v2` a page that does not pass `richErrors` gets the plain
fields and no refusal. Only asking for the rich ones by name, with `richErrors: true`, is refused
without the feature.

### idn-hostname, idn-email and hostname without IDNA2008

The root import carries the IDNA2008 checks in every bundle. A 1.x browser
bundle left `idn-hostname` unchecked, and so accepted every string.
`ata-validator/v2` and the other 2.0 exports carry them only with
`import 'ata-validator/idna'`, and do not answer without:

- A schema that asserts `idn-hostname` or `idn-email` is refused with
  `ata2: format <name> needs 'ata-validator/idna'`. The refusal comes on
  the validator's first call, like the others, for a format the schema's own
  JSON text shows, wherever it sits. A format in a document given through
  `schemas` or `addSchema()` is refused by the call whose value first
  reaches it, and that call throws whatever keyword it stands under.
  `ata-validator/v2/verdict-core` refuses a format behind a `$ref` the same
  later way.
- Nothing is refused with `assertFormat: false`, where a format is an
  annotation, or for a name the `formats` option gives a function for.
- `idn-email` is refused with the others although its check reads no IDNA
  table, so that the two names behave alike.
- `hostname` is not refused. Without the import a name with hyphens in the
  third and fourth places of a label, which is every `xn--` label, is
  rejected, because only IDNA2008 can tell a valid one from an invalid one:
  `xn--mnchen-3ya.de` fails there and passes with the import. 1.x accepted
  all of them.
- The text check errs towards refusing: a `const`, `default` or `enum` value
  that itself holds `"format": "idn-hostname"` refuses the schema too.
- The import can come after the first validator. One that was refused before
  it is built on its first call after it, and one built on a plain `hostname`
  checks `xn--` names from then on. In an earlier, unpublished 2.0 build the first look was kept, so
  a module that checked a hostname while it loaded, ahead of the import in
  another module, left the page without the checks.

The build plugin's `featuresFor()` names the feature for an idn format but
not the import. A page built on `ata-validator/v2/plugin-core` adds the
import itself, or is refused the same way.

On `ata-validator/v2` every format, default filling and
`uniqueItems` are pieces (the table under Pieces), and `~standard` is built in. `ata-validator/v2/verdict-core`
carries them without registering anything.

Not available on the 2.0 entries, with or without a feature: a registered
meta-schema whose `$vocabulary` turns keywords off (`ata2: vocabularies`).

## Options

The 2.0 entries know these options: `coerceTypes`, `removeAdditional`,
`useDefaults`, `richErrors`, `abortEarly`, `formats`, `schemas`,
`assertFormat`, `baseURI`, `verbose`, and `patternFallback` once its piece is
registered.

Any other key whose value is not `undefined` is refused by the constructor
with `ata2: option <name>`. 1.x ignored a key it did not know. The Node
entries still do.

| Option | 1.x | 2.0 browser and worker entries | What to do |
|---|---|---|---|
| `engine` | `'interpreter'` kept a schema off generated code; other values than `'auto'` threw | refused: `ata2: option engine` | Delete it. These entries generate no code unless the page registers `codegen`. |
| `keywords` | custom keywords, on the interpreted engine | refused: `ata2: option keywords` | No custom keywords on these entries. `instanceof` and `typeof` of `@ata-project/keywords` work here from its version 0.3.4. Import the Validator from `ata-validator/v1`, or express the check as a `formats` function where it reads one string. |
| `strictSchema` | `true` threw on authoring mistakes, `'log'` warned | refused: `ata2: option strictSchema`, for `false` as well | Delete it, and run the check where the schema is written: a test or a build step on the Node entry. |
| `logger` | received `strictSchema: 'log'` warnings | refused: `ata2: option logger` | Delete it with `strictSchema`. |
| `source` | errors carried a `schemaSource` frame | refused: `ata2: option source` | Delete it. The frame is on the Node entry and on `ata-validator/v1`. |
| any key 1.x did not know | ignored | refused: `ata2: option <name>` | Delete it. |

The build plugin does not remove these options. It keeps such a validator on
the runtime and says so in its report, and the page throws the refusal when
the validator is constructed.

None of the five is accepted and ignored. Two of them change the answer
(`keywords`, `strictSchema: true`). For the others the cost decided: each
accepted name adds 5 to 7 B gzip to every page that carries the Validator
(measured on the plugin core when it was 14,592 B; it is 15,380 B at 2.0.0-rc.1), and the entries were held to no
growth.

## The build plugin

`@ata-project/unplugin` compiles a `new Validator(schema, options)` it can
read into a module at build time. With ata-validator 2.0 the modules also
take `formats` written as functions, `schemas` and `assertFormat`; a plugin
release that names 2.0 for those options is needed for that. The plugin
stops the build when the ata-validator it compiles with and the one the page
resolves state different versions.

Plugin 0.17.0 with an earlier, unpublished 2.0 build built the three pages we tried, and
they answered the same. A validator that passes one of those three options
stays on the Validator there.

## The native engine is an opt-in

From 2.0, `npm install ata-validator` installs no native package. 1.x listed
the seven `@ata-validator/native-*` packages as optional dependencies, and npm
installed the one for the platform with it. To keep the engine, install the
opt-in package of the same version beside the core:

```bash
npm install @ata-validator/native
```

During the release candidate both come from the `next` tag:
`npm install ata-validator@next @ata-validator/native@next`.

`@ata-validator/native` holds no binary. It depends on the seven platform
packages as optional dependencies, the package manager installs the one that
fits, and its resolver loads it. `ata-validator` names it as an optional peer
at exactly its own version, so nothing installs it by default, and upgrading
one without the other is a mismatch: npm 11.19.0 printed `ERESOLVE overriding
peer dependency` for a core and an opt-in package one prerelease apart, and
the loader ignores an engine whose version is not its own, with a warning.
Upgrade the two together. pnpm, yarn and bun were not run.

The loader looks for `@ata-validator/native` first, then for a platform
package installed directly (`@ata-validator/native-linux-x64-gnu` and the
others keep working that way), then for a local build. `ATA_NO_NATIVE=1`
turns all three off. `npm install --omit=optional`, the 1.x way to leave the
engine out, changes nothing on a default install. With `@ata-validator/native`
installed it leaves that package in place without its platform package, so no
engine loads.

Without the engine no answer changes. `validate()` and `isValidObject()`
never used it. The buffer and batch APIs (`isValid` on a buffer,
`isValidPrepadded`, `isValidNDJSON`, `isValidParallel`, `countValid`,
`batchIsValid`, `validateAndParse`) and `validateJSON()` and `isValidJSON()`
on text of 8 KB or more answer through the JavaScript engine instead of
simdjson, and the line and column of an error in JSON text of 32 KB or more
are found by a walk in JavaScript. For the buffer path the measurement in
[installs-and-entries.md](installs-and-entries.md) is 177 ns against 92 for a small document on Node 25; the other
paths have no measurement in these docs.

## Small schemas in their first calls

A validator of a small object schema is slower than on 1.66.3 for its first
few thousand calls, and level or faster after that. What stays slower once
warm is under
[Where a warm check is slower than on 1.66.3](#where-a-warm-check-is-slower-than-on-1663).

After reading each required value, the code 2.0 generates asks whether
`Object.prototype` has that name. A name put on `Object.prototype` is inherited
by every plain object, and without the question it passes for the document's
own: 1.66.3 accepts `{ "a": 1 }` for a schema that requires `a` and `size`
once `Object.prototype.size` is set, and 2.0 refuses it. V8 answers the
question from the prototype's shape once a function is fully optimized. Before
that, in its middle tier, each question is a call of 3 to 4 ns, and a
validator runs there until it has had between 5,000 and 20,000 calls.

Measured on 2.0.0-rc.7 against 1.66.3, Node 24.19.0 and 26.12.1, an Apple
Silicon Mac, the pure JavaScript engine: sets of 8, 60 and 300 object schemas
of one to seven typed properties in one process, a validator for each, the
median of seven processes run in turn.

| calls each validator has had | valid documents | rejected documents |
|---|---|---|
| 100 | 8 to 20% slower on Node 24, 4 to 31% slower on Node 26 | from 30% faster to 18% slower |
| 20,000, one in four rejected | from 1% slower to 20% faster | 11 to 26% faster |

A server that builds its validators once and keeps them leaves the window
when each has had that many calls. What stays in it is a process that builds a
validator, calls it a few hundred times and exits, or one that builds a new
validator per request. Building the validator once at module scope keeps the
second kind out of it. A module written by `ata build` asks the same question
and has the same window.

The question is left out where `Object.prototype` cannot be extended before
the validators are built, since nothing can add a name to it then
(`Object.preventExtensions(Object.prototype)`, see [API.md](API.md)). In the
same measurement that made valid documents 4 to 11% faster than 1.66.3 after
100 calls. It did not help every row: rejected documents of the 8-schema set
were 18 to 43% slower than on 1.66.3, and one cell (60 schemas, Node 26, valid
documents after 20,000 calls) was 40% slower in the one run made. It also
changes the process for every library in it: code that adds a method to
`Object.prototype` afterwards fails. Measure your own schemas before relying
on it.

Replacing the question with a read of `Object.prototype` would close the
window by default. It is not done: a read also accepts a document when an
accessor on `Object.prototype` answers differently by receiver or by call,
which the question refuses.

## Where a warm check is slower than on 1.66.3

Three places are slower than on 1.66.3 however many calls the validator has
had. In the first two, 2.0 asks on every call something 1.66.3 settled once
or did not ask, and 1.66.3's answer accepted a document it should have
refused. Measured on 2.0.0-rc.8 from npm against 1.66.3, the pure JavaScript
engine, an Apple M4 Pro; each cell is the lowest and the highest of five
processes run in turn, in ns a call.

**A closed object in which every name is required.** For
`additionalProperties: false` with every property in `required`, 1.66.3
counts the keys the object shows and compares the count with the number of
declared names. A required name that is not enumerable, beside a visible key
the schema does not declare, gives the right count: for `a`, `b` and `c`
required, a document with `a`, `b`, an undeclared `extra` and a hidden `c` is
refused by its first call and accepted once the validator is warm. 2.0 names
each key, and refuses it. The schema timed has seven required names, one of
them a closed object of three, and the document is valid.

| `isValidObject`, valid document | 1.66.3 | 2.0.0-rc.8 |
|---|---:|---:|
| Node 24.19.0 | 8.9 to 9.3 | 12.2 to 13.3 |
| Node 26.12.1 | 8.7 to 9.1 | 11.9 to 12.5 |

With code generation blocked the same check is faster on 2.0: 65 to 68 ns
against 76 to 79 on both Node versions. Rejected documents of this schema
were not timed. A closed object with optional names is not affected: one of
four names, two of them required, was faster or within the range of 1.66.3
in every cell measured, with code generation allowed and blocked.

**A small object, or one of formats, where code generation from strings is
blocked.** Under
`--disallow-code-generation-from-strings`, or a Content Security Policy
without `unsafe-eval`, a check walks closures, and each required value is
asked whether it is the object's own on every call. It is the question of the
section above; generated code has V8 answer it from the prototype's shape
once optimized, and in a closure it stays a call. 1.66.3 does not ask, and
with code generation blocked it too accepts `{ "a": 1 }` for a schema that
requires `a` and `size` once `Object.prototype.size` is set. The schema timed is an open
object of three required properties, an integer, a string and a boolean.

| | Node 24.19.0, 1.66.3 | 2.0.0-rc.8 | Node 26.12.1, 1.66.3 | 2.0.0-rc.8 |
|---|---:|---:|---:|---:|
| `isValidObject`, valid | 19.7 to 22.1 | 28.3 to 31.2 | 21.7 to 23.9 | 29.3 to 32.3 |
| `isValidObject`, rejected | 17.1 to 19.1 | 19.8 to 21.3 | 18.8 to 20.9 | 19.5 to 24.1 |
| `validate()`, valid | 22.1 to 30.7 | 29.8 to 34.3 | 24.4 to 27.7 | 33.3 to 36.0 |
| `validate()`, rejected, errors read | 210 to 222 | 224 to 247 | 218 to 228 | 230 to 251 |
| `~standard`, valid | 21.9 to 24.5 | 32.0 to 40.0 | 25.4 to 27.4 | 31.7 to 35.5 |
| `~standard`, rejected | 146.5 to 158.1 | 160.7 to 170.7 | 161.6 to 174.3 | 174.5 to 193.4 |
| `validateJSON()`, valid | 159 to 169 | 137 to 147 | 146 to 162 | 131 to 143 |

Two of these cells overlap (`validate()` of a valid document on Node 24,
`isValidObject` of a rejected one on Node 26); in the others the ranges are
apart. `isValidJSON()` and rejected JSON text overlap on both versions. The
closure engine does not read `Object.preventExtensions(Object.prototype)`;
only generated code does.

An object of six formats, three of them required, pays for the same question
on `~standard` of a valid document: 163 to 171 ns against 183 to 204 on Node
24.19.0, 167 to 182 against 197 to 203 on Node 26.12.1. Four more of its
cells are slower with the ranges apart, their nearest ends 0.5 to 3% from
each other.

These two schemas were among twelve shapes timed with code generation
blocked, nine operations each on the two Node versions, 216 cells. In 110 of
them 2.0 is faster with the ranges apart, and in 17 slower: the 10 and the 6
above, and the errors of a union read on Node 26.12.1, by 1% (962 to 987
against 997 to 1,034).

**A schema that refers to itself, on Node 24.** With code generation allowed,
the same twelve shapes give 216 cells again: 65 faster with the ranges apart,
148 that overlap, and 3 slower. Two of the three are `isValidObject` on a
tree whose nodes hold a list of nodes, on Node 24.19.0: 37.6 to 41.3 ns
against 43.8 to 48.1 for a valid document, and 35.0 to 39.2 against 41.8 to
45.7 for a rejected one. On Node 26.12.1 the same cells overlap. The third is
`validate()` of a valid tuple on Node 24.19.0, 9.6 to 10.0 against 10.1 to
10.6.

## Packages that depend on ata-validator

- `@rjsf/validator-ata` 6.11.1 depends on `ata-validator ^1.56.0`. npm keeps
  a 1.x copy inside it, also when the application installs 2.0, so rjsf
  forms keep working and keep the 1.x browser entry. Do not force it onto
  2.0 with an `overrides` entry: it was run on 2.0.0-rc.1 only. There it failed
  every document until `verbose` and `metaschemas` were registered before the
  package loads, and then gave the answers of 1.65.0 on all 3,845 documents of
  the JSON Schema Test Suite (draft-07 and 2020-12) and on 33 playground
  samples. The root import registers both now, and that has not been run.
  No release of the package supports 2.0 yet.
- `@hookform/resolvers` 7.0.27 declares the optional peer `ata-validator
  ^1.23.0`. npm refuses to install it beside 2.0 in a new project (`ERESOLVE`)
  until a release of it names 2.0, or the application adds an override:

  ```json
  "overrides": { "@hookform/resolvers": { "ata-validator": "$ata-validator" } }
  ```

  `ataResolver` runs on the browser entry with nothing to register. The value
  it hands to the submit handler has its defaults only where the resolver is
  built with `{ useDefaults: true }`.
- `@ata-project/keywords` 0.3.5 and `ata-vite` 0.8.2 take 2.0.0, but npm does
  not count a release candidate as one, and refuses to install either beside
  `ata-validator@next`. One override covers them and the resolver:

  ```json
  "overrides": { "ata-validator": "$ata-validator" }
  ```

  Not where `@rjsf/validator-ata` is installed: it would lose its 1.x copy.

## From 2.0.0-rc.1

The browser and worker entry, `ata-validator/v2`, `ata-validator/v2/plugin-core`,
`ata-validator/load` and `ata-validator/v2/web` run on a new engine, the
table core (`lib/core/table/`). What a page carries for the same work, on the
packed tarball with esbuild 0.28.2, minified, gzip -9:

| Page | 2.0.0-rc.1 | 2.0.0 |
|---|---:|---:|
| `import { Validator } from 'ata-validator'`, the pieces most schemas need registered | 10,107 B | 28,467 B |
| `import { Validator } from 'ata-validator/v2'`, nothing registered | 10,107 B | 6,170 B |
| a login form (`tests/test_web_page_bytes.mjs`) | 11,320 B | 7,426 B |
| a page that registers the pieces any schema can need (the same test) | 19,320 B | 20,690 B |

The last two rows are on `ata-validator/v2`. The root import is larger than on
rc.1 and rc.2 and smaller than the 58,843 B of the 1.66.0 browser entry: on
those candidates a page without the build plugin whose schema named a format was
refused at its first call, so its form neither showed an error nor sent.

`compile()` of `ata-validator/v2/web` takes the pieces it may use in
`pieces`: 5,143 B with none handed, 9,395 B with the seven rc.1 had built in
(`pattern`, `deepEqual`, `more`, `unevaluated`, `dynamic`, `resources`,
`draft7`), against 8,111 B for rc.1's `compile`, and 10,706 B with `lax`,
`branches` and `order` as well.

What changes for code that ran on rc.1, on `ata-validator/v2` and the exports
beside it (the root import registers the pieces named here, `lax`, `branches`
and `order` among them):

- More of what rc.1 carried is a piece: `pattern`, `deepEqual`, `more`,
  `unevaluated`, `dynamic`, `resources`, `branches`, `order`, `lax` and
  `abortEarly` are new names under `ata-validator/features/`. A schema that
  needs one is refused by name, and `featuresFor()` and `load()` name and
  fetch them.
- Refusals name the import: `ata2: format email needs
  'ata-validator/features/formats'` where rc.1 wrote `ata2: format email,
  Validator.use(formats)`.
- The errors of an `anyOf` or `oneOf` carry no `branchErrors` or `params`
  unless `branches` is registered, and errors come in the engine's order
  unless `order` is registered. For `{ anyOf: [{ type: 'string' }, { type:
  'number', minimum: 5 }] }` and the document `3`, rc.1 and 2.0 with
  `branches` give one error with `branchErrors` (the `minimum` failure) and
  `params` `{ variants: 2, closest: 1, closestName: 'variant 2' }`; 2.0
  without it gives the same error with `params` `{}`. For `oneOf` with two
  passing branches, `params.passingSchemas` is `[0, 1]` with the piece and
  absent without it. For `{ properties: { b: { type: 'string' }, a: { type:
  'string' } }, required: ['c'] }` and `{ a: 1, b: 2 }`, rc.1 and 2.0 with
  `order` report `/b`, `/a`, then `required`; 2.0 without it reports
  `required`, `/a`, then `/b`.
- A schema that declares draft-06 or draft-04 needs `draft7`. rc.1 read
  every dialect with no piece.
- A `$ref` that resolves to nothing is refused when the validator is built,
  unless `lax` is registered beside `resources`: then the document fails
  where the reference stands, and the schema is refused only where a failure
  could turn into an acceptance. The refusal names both ways out: `ata2:
  cannot resolve $ref other.json: add its schema by addSchema() or the
  schemas option, with 'ata-validator/features/resources', or
  'ata-validator/features/lax' beside it`. `featuresFor()` and `load()` do
  not name `lax`. Of the 492 SchemaStore schemas the gate runs, the plugin core with
  the pieces `featuresFor()` names takes 447 where rc.1's took 484; the
  schemas it refuses hold a `$ref` to a document they do not carry.
- A `$ref` to a meta-schema inside a document given by `addSchema()` or
  `schemas` is refused, with `metaschemas` and `resources` registered too:
  8 of the 2,154 schemas of the official suite in the gate's schemas-map run.
- `require()` of a feature in a browser or worker bundle. Where `require('ata-validator')`
  gives the 2.0 browser entry (`workerd`, and `browser` or `edge-light` under
  a bundler that reads the `module` condition, as esbuild and webpack do),
  `require()` of a feature gives the same piece `import` gives, so a page
  written with `require()` alone can register what the root import leaves
  out: `formats`, `uri`, `coerceTypes`, `removeAdditional`, `verbose`,
  `errorMessages`, `richErrors` and `metaschemas`, and likewise `errorCode`,
  `draft7`, `defaults`, `uniqueItems`, `patterns`, `branchCollapse` and
  `formatsOff` on `ata-validator/v2`. Run in esbuild bundles for the three
  conditions; webpack was not run. Not covered: in Node,
  `require('ata-validator/v2')` with `require()` of one of these still gets
  the Node Validators' form and refuses it with `ata2: feature <name> is the
  require() form, import it`. Import them there.
- Pieces are plain objects. The format pieces are frozen as before; the
  others are not.

## Checklist for a browser or worker bundle

Where `npm install` stops with `ERESOLVE`, start at
[Packages that depend on ata-validator](#packages-that-depend-on-ata-validator).

1. Replace a default import, and any named import other than `Validator`,
   or import them from `ata-validator/v1`.
2. Pass `useDefaults: true` where the code reads a value the schema's
   `default` filled in, on the page and on the server.
3. Round a number the page computes before it is checked by `multipleOf`, and
   look at each `format: "url"`, which is checked now.
4. Delete `engine`, `strictSchema`, `logger`, `source` and any key the list
   above does not name.
5. If the code passes `patternFallback`, register its piece.
6. Submit the form once in a browser. Anything left is an `ata2:` error in
   the console that names what is missing.
