# The IR compiler

`ata-validator/ir` compiles a JSON Schema from one definition per keyword.
Each keyword's check, message, params and error enrichment are written once
(`lib/kernels`). A front end turns a schema into a small intermediate
representation and decides everything the schema fixes: messages, paths, the
checks a known type makes redundant, which nodes collect annotations, a
default fill of its own. Two backends read that representation without
knowing any keyword.

It is experimental within 1.x (see [STABILITY.md](STABILITY.md)). No entry of
this package uses it. `@ata-project/unplugin` compiles with it by default.

## Two backends

`specialize(schema, options)` writes a JavaScript module. The module exports
`isValid(data)` and `validate(data)`, which answer as the `Validator` does,
and imports its helpers from `ata-validator/kernels`, one export each, so a
page with several modules carries each helper once.

```js
import { specialize } from 'ata-validator/ir'

const source = specialize(schema, { richErrors: true })
// import {E,isObj,own,...} from "ata-validator/kernels"
// export function isValid(d){...}
// export function validate(d){...}
```

`compileClosures(schema, options)` builds closures in memory, without `eval`
or `new Function`, so it runs under a Content Security Policy that blocks code
generation.

```js
import { compileClosures } from 'ata-validator/ir'

const check = compileClosures(schema, { coerceTypes: true })
check.validate({ age: '42' })
```

Both take `richErrors`, `useDefaults`, `assertFormat`, `schemas` and
`baseURI`. The closures also take `coerceTypes`, `removeAdditional`,
`verbose`, `abortEarly`, schemas with `errorMessage`, and what a module
cannot carry, the caller's functions: `keywords` (including those that read
and change their data's context) and `formats`.

A `default` is filled only under `useDefaults: true`, in every backend, as the
`Validator` of 2.0 fills it; without it a default is an annotation.
`specialize` writes its own default fill. Where it declines one (defaults
under `additionalProperties` or `patternProperties`, or behind a recursive
reference), the module carries the shared interpreted pass, unless the
caller passes `fillSource`, a function of the schema returning the body of
a fill as source or `null`. `defaultsSource` from `ata-validator/build` is
that function: the pass the `Validator` and the previous compiled modules
run, written into the module. On the 22 SchemaStore schemas it changes, a
valid document's check took 0.56 of the time at the geometric mean, faster
on 20 and slower on none (codeclimate 976 to 328 ns). It is not used with
`schemas`, whose documents the pass would not follow.

### Automatic browser builds

Install esbuild as a development dependency alongside ata. The generated
ES module has no imports. It targets modern browsers with ES2022 support.

```sh
npm install -D esbuild
ata build login.json --target browser --only isValid -o login.mjs
ata build order.json --target browser --only validate -o order.mjs
```

Each command takes one schema. Omit `--only` to export both methods.
`isValid(data)` returns a boolean. `validate(data)` returns `valid` and
`errors`, with `data` on success. Errors contain `instancePath` and
`message`. For full error objects use the regular build.

The command bundles and minifies the speed and size variants and, where
the schema permits it, the nodes module. It prints the gzip byte count of
each candidate and writes the smallest one. Ties keep the first variant.
The comparison includes imported helpers and uses gzip level 9. It does
not measure execution time or sharing with other pages. For a hot loop
measure the regular `specialize` output too. An unsupported schema or an
unresolved reference stops the build before it writes the file.

### Choosing a smaller browser module

Use `prefer: 'size'` when generating a module for a form. Bundle the
result with the version of `ata-validator/kernels` that wrote it.

```js
import { specialize } from 'ata-validator/ir'

const source = specialize(schema, {
  prefer: 'size',
  only: 'validate',
  richErrors: false,
  fields: ['instancePath', 'message']
})
```

Use `only: 'isValid'` instead if the page only needs a boolean. If the
compiler needs `schemaPath` to order errors, include it in `fields` or
omit `fields` to keep the full error. The compiler refuses a projection
that would change the order or the choice of errors.

Verdict-only size builds use ES2022 `Object.hasOwn`. The size preference enables `smallFormats` unless explicitly disabled.
Short string bounds can use an anchored Unicode expression that counts
code points, including line breaks. A verdict-only module checks property
ownership directly. These choices can cost time on repeated calls. Omit
`prefer` to keep the usual code generation strategy.

For patterns that use the linear engine, `patternTables: 'auto'` tries
to compile the patterns into tables at build time. It estimates the
minified cost of the module and its helpers. If a pattern cannot be
represented, the writer keeps the engine. `'always'` requests tables
where possible and `'never'` disables them. The equivalent CLI flag is
`ata build --pattern-tables auto`. Measure the whole page when several
modules share helpers. The estimate applies to one module at a time.

### A page that calls one method

A page that only asks whether a document is valid, or only lists its
errors, can pass `only` and get a module of that one export:

- `only: 'isValid'` writes the verdict procedure alone. Where it reads
  nothing but its value it is the export itself
  (`export{v10 as isValid}`), its temporaries declared once (with `var` where it walks a closed
  object's names).
  The object's prototype is read once, and `Object.prototype` is asked about
  each name after that name's value is read. On an ordinary object that takes
  the place of `hasOwnProperty`. For a seven-property object with a nested one
  this verdict is 666 bytes of bytecode, over the 460 that V8 inlines at a
  call on Node 24 and 25, and a check takes 5.9 ns on Node 24, where
  `hasOwnProperty` for each name is shorter and takes 62.8
  (`tests/test_ir_verdict_inline.mjs` holds the sizes). `prefer: 'size'`
  writes the `hasOwnProperty` form. `verdict: true` keeps both exports
  and none of these forms, and `only: 'validate'` is written without them.
- `only: 'validate'` writes `validate` alone. Where the module is one
  procedure with plain errors and paths known when it is written, that
  procedure gathers the errors in one pass and makes the list at the first
  error, so an invalid document is walked once instead of twice. The errors
  procedure is also written smaller: the object test is written in rather
  than imported, the keywords a failed single type guards go in its `else`,
  and a required property reads the presence its property's block tested.
  The errors, every field and their order, are the `Validator`'s.
- `only: 'validate'` counts a string's code points for `minLength` and
  `maxLength` only as far as the bound needs (`cpAtLeast` in
  `ata-validator/kernels`): a string with no surrogate stops at the unit that
  settles it, so a 13-character password under `minLength: 8` reads 3 units
  where the full count reads 13. On the login form's valid document, email
  format and `smallFormats` included, the `validate` page with `only` read
  47.5 ns against 58.2 without it (Node 25.2.1, medians of 15 processes); that
  row holds the whole procedure, not the count alone. A string that starts with a
  surrogate pays the full count after one more test, so `only: 'isValid'`
  keeps the full count.
- `fields`, with plain errors, keeps only the listed fields of each error
  (`['message']` for a page that shows the messages and reads nothing else).
  `'missingProperty'` can be listed too: a `required` error then has the
  name of the missing property as a field of its own, and a caller that read
  `params` only for that name can leave `params` out.
- `schemaPaths`, with `schemaPath` in `fields`, is a list of paths. Each
  error then has the number of its path in the list, and -1 where it is not
  listed, so a page with a table by path writes no path twice. A schema whose
  errors are ordered by path, or reached through a `$ref`, is refused.

Without `only` and `fields` the module exports both `isValid` and
`validate`, as earlier versions wrote it. On a login form (two required
strings, an email format and two `minLength`), plain errors, `smallFormats`,
no defaults, a page that imports the one export it calls, bundled and minified
with esbuild 0.28.2 and gzipped at level 9 (`node scripts/ir-doc-sizes.mjs`
writes these and the other sizes and times below):

| page | without `only` | `only` |
|---|---:|---:|
| `validate`, email format | 1,013 B | 995 B |
| `validate`, no format | 685 B | 670 B |
| `isValid` (without `only`: `verdict: true`), email format | 665 B | 704 B |
| `isValid` (without `only`: `verdict: true`), no format | 374 B | 318 B |

With the email format the `isValid` page is larger with `only` than without.
The module bundled on its own is at most 3 B smaller than the page in the
`only` column: 993, 667, 704 and 317 B.

A schema with `errorMessage` is written too: the message an error takes is
chosen when the module is written, from the error's schemaPath, as
`lib/error-messages.js` chooses it for the `Validator`, so the module carries
the message and not the schema. That needs every schemaPath known then: an
error of a procedure reached through a `$ref`, or of a branch of `anyOf` or
`oneOf`, refuses the schema with an `ir:` error. The login form with four
messages as `errorMessage` (two for `required`, one each for `format` and a
`minLength`) is 1,022 B as a `validate` page, 878 B with
`fields: ['message']`.

### parse

`parse: true` writes a module whose one export, `parse(data)`, is the
compiled modules' `parse` of 1.x: a document the schema refuses throws an
Error named `AtaValidationError`, and an accepted one comes back as a new
object holding only the properties the schema declares, the input left as
it was. The copy is the caller's, as the fill is with `fillSource`:
`cloneSource` is a function of the schema returning it as an expression over
`data` or `null`, and `cloneExprFor` of `lib/clone-emit.js` is one. A schema
whose kept properties are not provable, a default to fill, other documents
in `schemas`, or `only` and `fields` beside it refuse the schema with an
`ir:` error.

The verdict procedure and the copy decide every document. Where the schema
is an object of required properties of the simple types with their bounds,
or such objects nested, `parse` first reads a plain object's values once,
tests them with the verdict's own expressions and returns them as the copy;
anything it does not take goes to the verdict and the copy. An array
re-prototyped to `Object.prototype` is refused there by an `Array.isArray`
test at each object. What the path saves is not settled: on one loop over a
single document of seven properties and a nested object (3 million calls,
median of 21 processes, Node 25.2.1) the module read 7.4 ns a call with it and
3.8 ns with it taken out.

### The table backend

`tableModule(schema, options)` writes the schema as data instead of code: a
plan of steps that name the keyword descriptors and step handlers they use,
run by one interpreter in `ata-validator/kernels`. The module exports the
same `isValid` and `validate`, with the same verdicts and errors, every
field in order, rich or plain, and the same default fill. A bundle carries
the interpreter once and only the handlers its plans name, so a page with
many forms pays for each form about what its schema weighs: on six-field
order forms (a patterned SKU, a bounded quantity, an email, a note, a
two-value shipping enum and a boolean, plain errors, the forms differing only
in the name of the SKU key) about 19 bytes gzipped a form, where a written
module costs about 127. It is slower per call than
written code (471 against 38 ns on a valid order form, Node 24.19.0), which a
form submission does not notice and a server would.

```js
import { tableModule } from 'ata-validator/ir'

const source = tableModule(schema, { richErrors: false })
// import {maxLengthP,tClosed,tLeaf,tProps,tReq,tType,tablePlain} from "ata-validator/kernels"
// const P=[[[tType,"object"],[tProps,["name",1]],...]]
// export const{isValid,validate}=tablePlain(P)
```

`tablePlan(schema, options)` writes the same plan as JSON, for a page that
receives its schemas at run time: `fromPlan(plan)` from `ata-validator/plan`
reads it (plain errors) and `ata-validator/plan-rich` reads rich ones too.
A plan names kernels only in fixed places (a step's handler, a leaf's
descriptor, check and hint), resolved against a table with no prototype, so
a plan from the network cannot reach anything else; the schema's own values
stay data. Every step is checked when the plan is read, and one the writer
does not make is refused there. A plan is as trusted as a schema: it can
carry any pattern a schema can. It records the ata-validator that wrote it,
and reading one from another version warns once, since the page and the
server agree on every document only on the same version. The format checks and the error order load when a plan names
them. On 1298 suite groups and 3140 SchemaStore runs a plan over JSON
answers as the module writer does (`tests/test_ir_table.mjs`).

The table and closure backends, and `specialize` with `smallFormats`, check
`uri`, `uri-reference` and `email` with regular expressions
(`ata-validator/kernels`: `fmt_uri_s`, `fmt_uri_reference_s`, `fmt_email_s`),
which are smaller than the scanners the Validator uses. They have a limit the
scanners do not: V8 runs out of stack on a URI of about 8.4 million characters
or more, and the check throws `RangeError: Maximum call stack size exceeded`
instead of answering. On Node 25.2.1, `fmt_uri_s('a:' + 'a'.repeat(n))` answers
up to n = 8,312,500 and throws from n = 8,388,671. A value that long needs the
Validator.

A module (not a plan sent as data) also takes `strictRefs` and, with
`holes: true`, `formats` given as functions: each is the check of its step,
the module exports `setFormats(formats)`, which builds the plan from the
caller's functions, and no check answers before it has run.

It takes `richErrors`, `useDefaults` and `assertFormat`, and the keywords
forms use: types, properties, required, additionalProperties, the leaf
checks and formats, patternProperties, propertyNames, items, prefixItems,
contains, allOf, anyOf, oneOf, `$ref`, not, if, dependentRequired,
dependentSchemas and propertyDependencies. Anything else (a `$ref` to another document, unevaluated
keywords, dynamic references, another option) returns `null`, and the
caller writes the module instead.
A default the specialized fill declines (under additionalProperties or a
pattern schema, or in a cycle) is filled by the shared pass, which the
module imports and a plan names, loaded only then. `@ata-project/unplugin` chooses
between the two for a whole application by which bundle is smaller.

### The closure backend

`closureModule(schema, { richErrors: false })` writes the schema as calls that
build one closure per schema node when the module loads. A page carries the
closures' kernels once and each form as a line of calls. It is for a bundle of
several forms: on twenty signup-like forms (a name of two to 40 characters,
an email, an age of at least 13, a plan from three values, a two-letter
country and an accepted terms flag, each form with its own name key, plain
errors), minified and gzipped on one page, 2,800 B against 2,548 B for table
modules, 252 B more, and 4,435 B for written modules, and a valid form is
checked in 257 ns against 473 ns for a table module (45 ns for a written module, which
stays the fastest and, for a single form, the smallest; Node 24.19.0).

```js
import { closureModule } from 'ata-validator/ir'

const source = closureModule(schema, { richErrors: false })
// import {cObj,cRun,cVal,fmt_email_s} from "ata-validator/kernels"
// export const{isValid,validate}=cRun(cObj("tpr",["email",cVal([0,1,4,[fmt_email_s,"email"]])],1))
```

It takes plain errors only, and what forms are made of: objects (`type`,
`properties`, `required`, `additionalProperties: false`), arrays (`items`,
`minItems`, `maxItems`, `uniqueItems`) and values (`type`, `enum` and `const`
of primitives, the string and number keywords, formats). The errors are the
`Validator`'s with `richErrors: false`, every field, in the same order.
Anything else (a reference, `anyOf`, a default to fill, rich errors) returns
`null`, and the caller writes the plan or the module instead.
`tests/test_ir_closures.mjs` holds every module it writes to the module
writer's answers on the official suite and on generated forms.

### The nodes form

`nodeModule(schema, options)` writes the schema as data: a line of calls to
one kernel (`lib/kernels/nodes.mjs`, the export `ata-validator/nodes`) that
build one closure per schema node when the module loads. A page carries the
kernel once and each schema as about what its schema weighs, so a bundle of
many schemas stays small. `nodesKernel(flags)` writes the kernel with only
the checks the page's schemas use; `nodeModule` returns those flags.

```js
import { nodeModule, nodesKernel } from 'ata-validator/ir'

const { source, flags } = nodeModule(schema, { useDefaults: true, kernel: './ata-nodes.mjs' })
// import {O,R,V} from "./ata-nodes.mjs"
// import {fmt_email_s} from "ata-validator/kernels"
// const S0=R(O({email:V([0,1,4,[fmt_email_s,"email"]]),password:V([0,1,1,8])},3))
// export const validate=S0.validate,isValid=(d)=>validate(d).valid
const kernel = nodesKernel(flags) // the text of ./ata-nodes.mjs
```

What a nodes module gives is less than a written module, and it is said
here rather than left to be found: `validate(data)` returns `valid`, `data`
on a valid document, and `errors`, where each error has the `instancePath`
and the `message` the `Validator` with `richErrors: false` gives, in the same
order. It has no `keyword`, `schemaPath`, `params`, `code` or other rich
field, and an `anyOf` error has no `branchErrors`. An error also carries
`k`, its place in the schema, which the module sorts by. `isValid(data)` is
`validate(data).valid`. A default is filled before the checks under
`useDefaults: true`, in the places and cases the `Validator` fills it. A
caller that reads another error field passes `fields` with it, and the
schema is refused at build time, so it gets a written module and never a
poorer error.

It covers type, the string, number and array bounds (exclusive ones
included), pattern, format, enum and const of any JSON value, items, not,
allOf, anyOf, oneOf, if, then and else, uniqueItems, properties, required,
additionalProperties (false or a schema), patternProperties,
propertyNames, minProperties, maxProperties, `$ref` to a JSON pointer
within the schema (recursion included) or, in `nodeChunk` and `ata build
--mode nodes`, to another schema of the set by its `$id`, a `default` that is a primitive and
`errorMessage` on a node without object keywords. `email`, `uri`, `uuid`,
`date` and `date-time` have checks of their own in the kernel, one
expression each, held to the scanners' answers (`tests/test_ir_nodes.mjs`,
`tests/test_nodes_formats.js`); the IPv6 literal is written the same way in
the email and uri expressions, so a page with both carries it about once
after compression. Each error message sits behind its check's flag, so a
kernel carries only the messages of the checks it has. Anything else returns
`{ source: null, refused }` with the reason, for example
`keyword unevaluatedProperties`, `a $ref that is not a pointer into the
document`, `a $id inside the schema`, `a pattern that needs the linear
engine`, `a default under allOf` (where the Validator fills a default this
form does not follow yet) or `error field params: a nodes module gives each
error's instancePath and message only`. A schema with nothing to check is
written as a node that accepts, never as an empty module. On the official
suite the form takes 1,279 of 1,945 schemas in six dialects and on
SchemaStore 237 of 492 (334 without defaults); the reasons are listed by
`node scripts/gate.js`.

A property is present as the `Validator` sees it: an own property, enumerable
or not, whose value is not `undefined`. The value is read first and a defined
one is asked `Object.hasOwn`, so an inherited value counts as absent and an
inherited getter runs, as it does in the `Validator`. A defined value that is
not own counts only where the object's prototype is `Object.prototype` and
that lacks the name, which is a proxy that answers reads for names it does not
own, and the `Validator` takes it there too. `tests/test_object_kinds_modules.mjs`
holds the form to the `Validator` on 24 kinds of object and a polluted
`Object.prototype`, as every other module form.

A bundle carries the kernel once, written for the flags its schemas use, and
each schema as a line of calls. It is slower per call than a written module, which is why the build plugin
writes it only for a browser target and only where it makes what a page
loads smaller (`@ata-project/unplugin`, option `prefer`).

With `fast: true` (`ata build --mode nodes --fast`) a closed object's verdict
is one walk of its own keys, each checked as it is met, in place of a read
of each property, then the required names, then the keys. Where the walk
cannot tell (an inherited name, a required one missing, a property that is
own but not enumerable) the three checks decide, so the answers are the
same. On 258 schemas of a server set, an accepted document went from 425
to 330 ns a call on Node 24.19.0 and from 421 to 315 on Node 26.12.1; a
rejected one with its errors read did not move. The bundle grows by about
150 B gzipped (13,323 to 13,485 on those 258), which is why it is an option.

`nodeChunk(schemas, { hoist })` writes several schemas in one text: a schema
of the set inside another is its variable, never a copy, and with `hoist` a
node written that many times is written once and named. With `table: true`
every node of the set is one entry of a single table, written once however
often it occurs, and an operand names a node by its index. With `names: true`
each property name is written once, in one list, and an object names its
properties by their index in it; on a set of 1,000 generated schemas that
was 301 B smaller gzipped and on 258 it was 234 B larger, so `ata build
--mode nodes` writes the module both ways and keeps the smaller.

### A set of schemas on a server: `ata build --mode nodes`

```
ata build 'schemas/*.json' --mode nodes -o validators.mjs
```

writes one ES module for every input, the kernel inside it for the checks
those schemas use, and exports one validator a file, named by the file's
name without its extension:

```js
import { Product } from './validators.mjs'

const r = Product.validate(body) // { valid, data, errors }, each error's instancePath and message
Product.isValid(body)            // true or false
```

A schema the nodes form does not take is written as `new Validator(schema)`
with the same two methods, and the command names it on stderr with the
reason. `--use-defaults` fills defaults as `useDefaults: true`. The module
imports its format checks from `ata-validator/kernels` and nothing else, so
it needs no bundler and no plugin.

### Choosing a backend

`pickModules(schemas, options, size)` chooses for a whole application: it
writes every schema each way and takes plans or closures only where their
sources are smaller than the written modules by more than the backend's
runtime costs a bundle. `size` is the gzipped length of a text, which the
caller supplies (`(s) => zlib.gzipSync(s).length` in Node), so the function
loads where there is no zlib. It returns the backend and, for each schema,
the source and the backend that wrote it; a schema the chosen backend does
not take is written as a module beside the others.

```js
import zlib from 'node:zlib'
import { pickModules } from 'ata-validator/ir'

const { backend, sources } = pickModules(schemas, { richErrors: false }, (s) => zlib.gzipSync(s).length)
```

One form stays a written module. The costs are set from 142 sets of 1 to 7
generated forms bundled each way: above them the chosen backend was the
smaller bundle every time; below them some sets would have been smaller too
and stay written modules. `tests/test_ir_pick.mjs` bundles a few sets and
holds the choice to never being the larger bundle.

## What it refuses

A schema or option outside what a backend covers throws an error whose
message starts with `ir:`. A caller falls back on that; the plugin keeps its
previous compiled module. The module writer refuses custom keywords, custom
formats, an `errorMessage` whose error's schemaPath is not known when the
module is written (behind a `$ref`, in a branch of `anyOf` or `oneOf`),
`coerceTypes`, `removeAdditional`, `verbose`,
`abortEarly`, and a v1 `$dynamicRef` that resolves only on the dynamic
scope. Both refuse `coerceTypes` or `removeAdditional` together with a
reference to a meta-schema, and a schema that comes back to itself on the
same value under `not`, `oneOf`, `if` or `unevaluated*`, such as
`{"not": {"$ref": "#"}}`. The table and `nodeModule` refuse any schema that
comes back to itself on the same value.

`nodeModule` does not throw: it returns `{ source: null, refused }`, the
reason a sentence that names the keyword, option or error field.

## How it is checked

Both backends give the same verdicts and the same errors as the `Validator`,
every field in order, rich and plain:

- every group of the official test suite in six dialects (2020-12 384 of 384,
  2019-09 373, draft-07 258, draft-06 233, draft-04 160, v1 348; the module
  writer leaves 4 v1 groups to the closures), `tests/test_ir_suite.mjs`;
- 31,822 SchemaStore documents across all 492 schemas that ship samples;
- generated documents over every option and feature above,
  `tests/test_ir_differential.mjs` and `tests/test_ir_closure_features.mjs`;
- a minified browser bundle of the closures against the unbundled ones,
  `tests/test_ir_minified.mjs`.

The nodes form is held to the `Validator` with plain errors on the fields it
gives (the verdict, the document afterwards, each error's instancePath and
message in order): three paths of `scripts/gate.js` (the kernel with every
check, the kernel written for the schema's flags, and without defaults) at 0
differences on the official suite in six dialects and on SchemaStore;
`tests/test_object_kinds_modules.mjs`; and `tests/test_ir_nodes.mjs`, which
adds generated documents over every keyword it writes in six kinds of
object, the small uuid and date-time checks against the scanners, the
refusals, several schemas in one text, and mutants of the kernel it must
catch.

## Where it differs

- Behind a `$ref` by URI to a resource in the same document, the `Validator`
  cannot place errors in schema order and keeps its own walk order. The IR
  keeps schema order. Two of the SchemaStore documents show it.
- Patterns run on the platform's RegExp. The `Validator` runs the patterns its
  linear-time engine accepts on that engine, so a pattern that backtracks
  badly costs more here on a hostile input.

## Known limitations

- `only: 'isValid'` without `prefer: 'size'` runs the checks of an object's
  scalar properties that are one comparison before those that call a regular
  expression, a format or a loop. The answers are the same. A refused document
  can have more of its properties read than before the refusal in schema order,
  so a getter that throws on one of them throws where the call would have
  returned `false`. Properties are still read in the schema's order.
  tests/test_ir_verdict_order.mjs holds the order. An email of up to 64
  characters is decided by one regular expression, which JavaScriptCore runs
  slowly on an address it refuses.
- The `Validator`, the modules of `ata build` and the modules `specialize`
  writes (without `prefer: 'size'`) accept a document that
  lacks a required name in these cases, all of them caller code: an accessor
  on `Object.prototype` that takes itself off, or gives the document its own
  copy, as it is read; a getter read earlier that puts such an accessor there,
  or swaps the document's prototype for one that has the name; a getter of a
  class instance that deletes a later name the class's prototype also holds;
  and a `Proxy` that answers a name it does not own. None of them can come
  from `JSON.parse` data. With `prefer: 'size'` two of
  them remain: the accessor that gives the document its own copy (`validate`),
  and the class instance (`isValid`). tests/test_prototype_ask_matrix.js lists
  them for each code generation entry point and for these modules, and the API reference says what
  `engine: 'interpreter'` answers for each
  ([API.md](API.md#required-names-and-code-that-runs-during-a-check)).
