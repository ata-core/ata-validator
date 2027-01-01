# ata-validator API

## Validator

```javascript
const { Validator } = require('ata-validator');
```

This page describes the Validator of the Node entries. From 2.0 a browser bundle
(the `browser` export condition) and a Workers or Vercel Edge bundle (`workerd`,
`edge-light`) resolve `ata-validator` to the 2.0 entries, which export
`Validator` and `defineSchema`, the Validator with `validate`, `isValidObject`, `validateJSON`,
`isValidJSON`, `addSchema`, `~standard` and `Validator.use()`. What they take
and what they refuse is in [migration-2.0.md](migration-2.0.md). Everything on this
page is also `ata-validator/v1`, under every condition, and the 2.0 Validator
is `ata-validator/v2` under every condition ([server-bundles.md](server-bundles.md)).

### Validator.use(...features)

On `ata-validator/v2`, registers features (`ata-validator/features/<name>`) for
every Validator of the bundle: `richErrors`, `verbose`, `coerceTypes`,
`removeAdditional`, `errorMessages`, `metaschemas`. The root import
carries all of them on every platform, so there the call changes nothing, with one
exception in a browser or worker bundle: `patternFallback`.

### new Validator(schema, options?)

Creates a validator instance. Does not compile anything until first use (lazy compilation).

```javascript
const v = new Validator({
  type: 'object',
  properties: {
    name: { type: 'string' },
    age: { type: 'integer', minimum: 0 }
  },
  required: ['name']
});
```

Treat the schema object as read-only once a validator has been built from it. A
`Validator` built with no options is cached by its schema object, so a second
`new Validator(sameObject)` takes the compiled code of the first, compiled from
what the object held then. It is still a validator of its own: `addSchema()` on
it works before its first check, and then it compiles against its own registry.
Parts of the schema are also compiled on later calls, not all
at once, so changing the object after the first call can leave one instance
answering partly by the old schema and partly by the new one. To validate
against a changed schema, build the validator from a new object, for example
`new Validator(structuredClone(schema))`.

The schema can also be a boolean, which JSON Schema allows anywhere a schema is
allowed: `true` accepts every instance, `false` rejects every instance.

```javascript
new Validator(true).isValidObject(anything);  // true
new Validator(false).isValidObject(anything); // false
```

**Options:**

| Option | Type | Default | Description |
|--------|------|---------|-------------|
| `coerceTypes` | boolean \| `'array'` | false | Convert a value in place to the `type` its schema asks for, where the document would be rejected as it stands: `"42"` becomes `42` for an integer, `true` becomes `1`, `null` becomes `""`. It reaches a `$ref`, `allOf` members, lists of types, and `anyOf` or `oneOf` where the value leaves one branch; `not`, `if` and `contains` are not followed. `'array'` also wraps a lone value for `type: 'array'` and unwraps an array of one for a scalar type. |
| `removeAdditional` | boolean \| `'all'` \| `'failing'` | false | In every object a schema with `additionalProperties: false` applies to, remove the keys it does not declare in `properties` or match with `patternProperties`. It reaches nested `properties`, array `items` and `prefixItems`, a `$ref` into the same document written as `#` or a JSON pointer, `allOf` members, and the values under `patternProperties`, `additionalProperties` and `dependentSchemas`. A `$ref` written as a URI or an anchor is not followed, so nothing is removed behind one. It removes inside `anyOf` and `oneOf` where the value leaves one branch: by its type, or by a `const` or `enum` of the branch or of one of its properties. With several branches left it removes nothing there, and it never goes into `not` or `if`/`then`/`else`, since which one applies is known only after the check. `'all'` does so in every object whose schema has `properties` or `additionalProperties`. `'failing'` does what `true` does and also removes a key whose value the `additionalProperties` schema rejects, after coercion and defaults. |
| `useDefaults` | boolean | false | Fill in `default` values on absent properties, in place, before validating, in every schema applied to the value: `properties`, a `$ref` into the same document (a pointer, a URI or an anchor), `allOf`, `items` and `prefixItems`, `additionalProperties`, `patternProperties` and `dependentSchemas`. `anyOf`, `oneOf`, `not` and `if`/`then`/`else` fill nothing. A default whose own filling would need the same default again, without end (a `child` defaulting to `{}` where every child is that same schema), is left out. The schemas applied to a value run in turn, `properties` before `$ref` and `allOf`: under `{ properties: { a: { properties: { b: { default: 1 } } } }, allOf: [{ properties: { a: { default: {} } } }] }`, `{}` becomes `{ a: {} }`, and `b` is filled when the document is checked again. Left out or `false`, the input is not changed. Before 2.0 this was on unless set to `false`. |
| `engine` | `'auto'` \| `'interpreter'` | `'auto'` | `'interpreter'` keeps the schema off code generation: no `new Function`, no shared compile cache; the eval-free interpreted engine answers `validate()`, `isValidObject()` and `validateJSON()`. For a schema that arrives from outside the trust boundary. Any other value throws. Where the process runs code compiled ahead of time (under `bun build --compile --aot` and `bun run --aot`, Bun resolves the package's `"aot"` export condition to an entry that marks it; `ATA_ENGINE=interpreter` in the environment says the same for any host), a validator built without `engine` takes the interpreter: there the generated code is interpreted and the interpreted engine is compiled, 78 against 487 ns a document on Bun's compiler. `engine: 'auto'` by name keeps the generated code. |
| `baseURI` | string | none | The URI the schema was retrieved from. Relative `$ref`s resolve against it when the schema declares no `$id` of its own, including a draft-07 root whose `$id` sits beside a `$ref` and is therefore ignored. An editor or loader that knows where a schema came from passes it here. |
| `assertFormat` | boolean | true | Assert `format`. Set `false` to treat it as an annotation. |
| `formats` | object | none | Custom format checkers, `{ name: (value) => boolean }`. See Supported Formats below. |
| `keywords` | object | none | Custom keywords, `{ name: definition }`. A schema that uses one runs on the interpreted engine. See [custom-keywords.md](custom-keywords.md). |
| `schemas` | object or array | none | Documents that `$ref` can reach, keyed by URI, or an array of documents with `$id`. |
| `verbose` | boolean | false | Put `parentSchema`, `schema` and `data` on every error: the schema object that owns the failing keyword, that keyword's own value, and the value the error points at. Off by default, and the default error shape does not carry the three keys at all. |
| `patternFallback` | `'platform'` \| `'reject'` \| function | `'platform'` | What a pattern ata cannot show to run in linear time gets, in `pattern`, `patternProperties` and `propertyNames`: one the linear-time engine cannot represent (a backreference, a lookaround, `\B`, `\c`, `\k`, a Unicode property escape, counted repeats past its budget of 65,536 instructions) and that lib/regex-linear.js, the proof the code generator uses, does not show linear on the platform RegExp. `^\p{L}+$` and `^a{70000}$` are proven and unaffected; `^(\p{L}+)+$` is not. `'platform'` runs it on the platform RegExp, which can backtrack. `'reject'` throws at construction and in `addSchema()`, naming the pattern and its location (`#/properties/a/pattern`). A function `(source, flags) => ({ test(input) })` is called once per such pattern at construction, with the flags the RegExp would use (`'u'` where the pattern is valid with it, else `''`); its `test` answers for that pattern on every entry point, the buffer methods and the `removeAdditional` and defaults passes included, and must return a boolean or the call throws a `TypeError`. A validator holding one runs on the interpreted engine. The scan reads every object in every document, `default`, `const` and `enum` values included, because a `$ref` can point anywhere; a pattern a custom keyword's `macro` writes is refused or handed to the function when the schema compiles. Available on Node; a bundle for a page or a Worker needs `import 'ata-validator/pattern-fallback'` once. `ata build` takes `'reject'` (`--pattern-fallback reject`); a function cannot be written into a module, and the bundle methods and `Validator.fromStandalone()` throw for one. Any other value throws. |
| `strictSchema` | boolean \| 'log' | false | Authoring-time checks at construction: an unknown keyword (with a spelling suggestion), a dangling local `$ref`, a keyword the node's own `type` makes inert, and a `required` name nothing can satisfy throw, or warn under `'log'`. `ata compile --strict-schema` runs the same checks at build time. An unknown keyword is the one schema mistake that fails open, so this is the loud version of what silence would hide. `x-` prefixed names and keywords registered through `keywords` pass. |

### Required names and code that runs during a check

Generated code (the default engine, and the modules `ata build` writes) reads a required name and then asks whether Object.prototype holds that name. That refuses a document whose required name is only on Object.prototype, whether it was put there as data before the call or during it, and an accessor there that is still in place after the read. It is not an own-property test. A required name can still pass on a value the document does not own in these cases, each of which needs code of the caller's that runs while the document is read:

- an accessor on Object.prototype that takes itself off, or gives the document its own copy, as it is read, or a getter read earlier that puts such an accessor there
- a getter read earlier that swaps the document's prototype for one that has the name
- a getter of a class instance that deletes a later name the class's prototype also holds
- a `Proxy` that answers for a name it does not own
- a getter that deletes a declared name already read and adds an undeclared one, on an object closed with `additionalProperties: false` over more than eight names, which is counted before it is walked

A walk over an object's names (`additionalProperties`, `patternProperties`) reads the value of an enumerable name before it asks whether the object owns it, so an enumerable getter on the prototype runs. Its value is not counted.

Under `not` and in an `if` the same reading turns the answer around: an object that should fail the subschema passes it, so a valid document can be rejected. The interpreter answers the first calls of a validator and generated code the later ones, and `isValid` and `validate` of a module read in a different order, so for such an object two calls can differ.

Data from `JSON.parse`, `structuredClone` or a plain object literal has no getters and no traps, so it cannot meet any of them. tests/test_prototype_ask_matrix.js lists each case by code generation entry point and position, and fails if one is added.

For such a `Proxy` the default engine's answer can also change with the number of calls. A validator's first calls may run on an engine that asks the document itself, and refuse it, and generated code takes over after them and accepts it. tests/test_one_answer.js counts the rows where that happens. Where a document can be a `Proxy` whose `get` trap makes values up, build the validator with `engine: 'interpreter'`, or check a copy, `{ ...doc }`, which holds the names the document owns at its first level.

`engine: 'interpreter'` tests each required name with an own-property test on the document when it reaches the name, and refuses all of these cases but two, where the document's own names change while it is read (the copy the accessor gives, the name the getter deletes): there it answers from what the document owned when it tested the name, so the answer depends on the order of the reads.

Where Object.prototype is frozen or cannot be extended (`Object.preventExtensions(Object.prototype)`) before the validators are built, the functions compiled in the process leave the question out for the names Object.prototype lacks, since nothing can add them. Modules written by `ata build` and `ata-validator/ir` always ask, because they may load where Object.prototype is open.

### v.validate(data)

Validates data. Applies defaults, coercion, and removal if configured. Returns a result object.

```javascript
const result = v.validate({ name: 'Mert', age: 26 });

// Valid:
// { valid: true, errors: [] }

// Invalid:
// {
//   valid: false,
//   errors: [
//     { code: 'type_mismatch', path: '/age', message: 'expected integer' },
//     { code: 'required_missing', path: '/name', message: 'missing: name' }
//   ]
// }
```

**Error codes:**
- `type_mismatch` - wrong type
- `required_missing` - required property missing
- `minimum_violation` / `maximum_violation` - number out of range
- `min_length_violation` / `max_length_violation` - string length out of range
- `pattern_mismatch` - string doesn't match pattern
- `format_mismatch` - string doesn't match format (email, date, etc.)
- `enum_mismatch` - value not in enum
- `const_mismatch` - value doesn't match const
- `unique_items_violation` - duplicate items in array
- `additional_property` - property not defined in schema
- `min_items_violation` / `max_items_violation` - array length out of range

**Some of the fields of the rich shape (see [Error shape](#error-shape)):**

- `detail` - the observation, for example `expected integer, found string`. `message` keeps its existing wording, so `detail` is opt-in.
- `related` - indices of other errors in the same array that are part of the same mistake. A key typed `nmae` where `name` was required produces two errors that point at each other. Nothing is removed; the array length is unchanged.
- `anchor` - `{ line, col, length }` of the failing value, plus `keyLine`, `keyCol`, `keyLength` when the error names a property. Present only on the text path (`validateJSON`), where positions exist.
- `rank` - ordering hint, lower first: 0 key shape, 1 type, 2 value content, 3 composition.

### Error shape

`richErrors` chooses between two shapes of the same errors. The default depends on the entry, and only there: `ata-validator` gives the rich shape on Node, Deno and Bun. In a browser, Workers or Vercel Edge bundle it gives the five fields and `code`, and `ata-validator/v2` the five fields, until `Validator.use(richErrors)` registers the feature.

With `richErrors: false` each error has five fields, `keyword`, `instancePath`, `schemaPath`, `params` and `message`. The list holds the same errors in the same order as the rich list, and those five fields have the same values. Left out, beside the four fields above:

- `code`, `docUrl`, `expected`, `received`, `suggestion`, `path` and `dataPath`
- `parentSchema`, which the rich shape carries as a key even when its value is undefined
- `schemaSource`, given when the `source` option is set
- `dataFrame`, beside `anchor`, on the text path

One kind of error keeps three more fields under both settings, as on 1.x: an `anyOf` or `oneOf` error reported as one error for the whole keyword has `code` and `path`, and `branchErrors` where the branches are reported, each branch error following the same rule.

`verbose: true` adds `parentSchema`, `schema` and `data` under either setting. The `~standard` issues are the same under both.

Most of the cost of reading a rejection's errors is the rich fields. On the product schema of schemabenchmarks.dev, reading the 16 errors of the rejected document took 4,979 to 5,004 ns with rich errors and 963 ns with `richErrors: false` on Node 24.19.0, and 4,377 to 4,473 ns against 802 ns on Bun 1.4.6 (Apple M4 Pro, 2.0.0-rc.1 at 196004b1, medians of interleaved processes). Keep the rich shape where the codes, the hints and the positions are read; choose the five fields where many rejections are read for a message and a path.

### Rendering errors

`renderPretty(errors, opts)` and `renderCompact(errors, opts)` turn an error array into text for a person. Both go through the same diagnostic layer: every diagnostic names its location, states what was found rather than only the rule, and a key typed `nmae` where `name` was required renders as one diagnostic instead of two. The array is not changed by rendering; the footer says `8 schema violations, shown as 7 diagnostics` when a pair was collapsed, so the count never drifts from `errors.length`.

```javascript
const { Validator, renderPretty } = require('ata-validator');
const v = new Validator(schema);

// Text input: frames come from the text you passed, with real line numbers.
const r = v.validateJSON(jsonText);
if (!r.valid) console.error(renderPretty(r.errors));

// Object input: pass the object to get frames. They are reconstructed by
// re-serializing the value, and the output says so, because the line
// numbers refer to that reconstruction and not to any file of yours.
const r2 = v.validate(obj);
if (!r2.valid) console.error(renderPretty(r2.errors, { data: obj }));
```

`validate(data)` attaches nothing to the array for the renderer, on purpose: it is the library hot path and a consumer that never renders should not pay for it. Without `data`, object-input diagnostics still carry the path and the value, just no frame.

No frame is reconstructed when `coerceTypes`, `removeAdditional`, or a schema with `default` values is in play: those change the object before validation, so a frame built from it would show a value you did not send. The output says which option is responsible.

`opts`: `color` (`'auto'` | `'always'` | `'never'`), `context` (a label for the footer), `maxErrors` (pretty only, default 20, `0` for all), `cwd` (trims schema file paths), `data` (as above).

### v.isValidObject(data)

Boolean-only check: the answer `validate()` would give, without building the
error list. Configured preprocessing still runs, so a validator with
`coerceTypes`, `removeAdditional` or a schema `default` rewrites the input here
exactly as it does in `validate()`, and the two never disagree. Without those
options nothing is touched and this is the fastest call in the API.

```javascript
v.isValidObject({ name: 'Mert', age: 26 }); // true
v.isValidObject({ name: 123 }); // false
```

### v.parse(data)

Validate, throw on failure, and return a copy holding only the properties
the schema declares, with declared `default` values filled in for absent
optional properties. The input is never modified. This is the runtime form
of the `parse()` an ahead-of-time module exports with `parse: true` (see
below), built by the same code and admitting the same schemas.

```javascript
const v = new Validator({
  type: 'object',
  properties: { name: { type: 'string' }, role: { type: 'string', default: 'user' } },
  required: ['name'],
});
v.parse({ name: 'Mert', extra: 1 }); // { name: 'Mert', role: 'user' }
v.parse({ name: 5 }); // throws AtaValidationError, with the errors on e.errors
```

The copy is built from the schema's own key list, so unknown keys are
dropped without being enumerated, which makes this faster than
`removeAdditional`, which deletes them from the input. It throws a
`TypeError` on its first call instead of answering when the keys to keep
cannot be proven from the schema (a recursive or non-local `$ref`,
`patternProperties`, or an applicator that names an undeclared property), when `coerceTypes`,
`removeAdditional: 'all'` or `'failing'`, or custom keywords are in use, or when code
generation is blocked. Use `validate()` with `removeAdditional` there.

Checks added to the validator, such as `withKeywords` from
`@ata-project/keywords`, work with `parse()`: they only narrow what passes,
the verdict runs them, and their errors come with a rejection. A property
checked with `instanceof` holds an instance of a class, such as a `Date`, so
it is carried over into the copy as it is rather than copied key by key.

### v.engine()

Which engine answers `validate()` for this schema: `'codegen'` (generated JS,
the common case) or `'interpreter'` (schemas the generator cannot represent,
and every schema where `new Function` is blocked). The type also lists
`'native'`, which is reserved, and `'closure'`, a fallback that 1.x had and 2.0
does not; neither is returned. The verdict is
the same on every engine; the cost is not. A diagnostic for startup logs and
benchmarks; the `engine` constructor option is the setting
(`new Validator(schema, { engine: 'interpreter' })` answers `'interpreter'`).

```javascript
new Validator({ type: 'object', properties: { id: { type: 'integer' } } }).engine(); // 'codegen'
new Validator({ patternProperties: { '^x-': {} }, additionalProperties: false }).engine(); // 'interpreter'
```

### v.validateJSON(jsonString)

Validates a JSON string. Uses simdjson for large documents (>8KB).

```javascript
const result = v.validateJSON('{"name": "Mert", "age": 26}');
// { valid: true, errors: [] }
```

### v.isValidJSON(jsonString)

Boolean-only check on JSON string.

```javascript
v.isValidJSON('{"name": "Mert"}'); // true
```

### v.isValid(buffer)

Raw NAPI path for Buffer/Uint8Array input. No JS parsing, goes straight to C++.

```javascript
v.isValid(Buffer.from('{"name": "Mert"}')); // true
```

### v.isValidParallel(ndjsonBuffer)

Multi-core parallel validation of NDJSON (newline-delimited JSON). Returns array of booleans.

```javascript
const ndjson = Buffer.from('{"name":"a"}\n{"name":"b"}\n{"bad":1}');
v.isValidParallel(ndjson); // [true, true, false]
```

### v.countValid(ndjsonBuffer)

Counts valid documents in NDJSON buffer. Single number return, fastest batch path.

```javascript
v.countValid(ndjson); // 2
```

### v.isValidNDJSON(ndjsonBuffer)

Single-thread NDJSON batch validation. Returns array of booleans.

### v.isValidPrepadded(paddedBuffer, jsonLength)

Zero-copy path for pre-padded buffers (simdjson requires 64 bytes padding).

`paddedBuffer` is a Buffer or a Uint8Array and `jsonLength` a whole number from 0 to its length; any other length answers `false`. A string or another view over bytes (a DataView) answers `false`, and a value that is not bytes at all throws a `TypeError`.

### v.stream(options), ata-validator/stream

Validation as the body arrives. `v.stream(opts)` (the Node entry; the lite, edge and browser entries do not carry the method) or `streamValidator(v, opts)` from `ata-validator/stream` returns a record stream: `push(chunk)` takes a
string, Buffer or Uint8Array and returns `null` while every record so far is valid, or the first
failure `{ valid: false, record, errors }` the moment its record is complete; `end()` returns
`{ valid, records, errors }`. Options: `format` (`'ndjson'`, `'array'` or `'auto'`, the default,
decided from the first non-blank character), `stopOnFirst` (default true), `onRecord(doc, index)`
for each record that passed, parsed. A record that is not JSON fails with keyword `__parse__`, as
`validateJSON()` reports it. `validateStream(v, source, opts)` from `ata-validator/stream` reads a
Node Readable, a Web ReadableStream or any iterable of chunks and stops reading at the first
failure: a Readable is destroyed, a Web stream's reader cancelled, an iterator returned. A Node
http request is the exception: it is left open and the rest of its body is read and dropped, so
the response the handler writes next reaches the client instead of a closed socket (which Node's
`fetch` reports as `write EPIPE` and Chrome as "Failed to fetch"). Memory does not grow with the
body; see [streaming.md](streaming.md) for the measured figures.

## Plans: ata-validator/ir and ata-validator/plan

Both subpaths are ESM, new in 1.63.0, and experimental within 1.x (see
[STABILITY.md](STABILITY.md)); [ir.md](ir.md) describes the compiler behind them. A plan is
a schema written as JSON steps for the table interpreter: a server writes it once with
`tablePlan`, a page reads it with `fromPlan` and gets the server's verdicts, errors and filled
defaults for that schema without carrying the compiler. A plan is as trusted as a schema, so
serve it from your own server.

### tablePlan(schema, options?), ata-validator/ir

Returns a `Plan` object, or `null` where the table backend does not cover the schema. Options:
`richErrors` (default `true`), `useDefaults` (default `true`), `assertFormat` (default `true`),
and `strictRefs`, which returns `null` for a `$ref` that resolves to nothing; any other option
makes it return `null`, and so does a format given as a function. On 1.63.1 a plan takes types, properties, required,
additionalProperties, enum, const, the string, number and array bounds, format, pattern, nested
objects and arrays, allOf, `$ref` within the document, not, if, dependentRequired and defaults;
a `$ref` to another document, the unevaluated keywords, dynamic references, `anyOf`, `oneOf`,
`patternProperties`, `propertyNames`, `contains`, `dependentSchemas` and `propertyDependencies`
return `null` on 1.63.1, and the caller keeps `new Validator(schema)` for that schema. The plan
records its format (`v: 1`, also exported as `PLAN_VERSION`), the ata-validator version that
wrote it (`ata`), whether its errors are rich (`rich`) and the kernels it names (`uses`).

```javascript
import { tablePlan } from 'ata-validator/ir'

app.get('/forms/signup', () => tablePlan(signupSchema, { richErrors: false }))
```

### fromPlan(plan), ata-validator/plan

Async. Resolves to a validator once the kernels the plan names are loaded (the format checks
and the error order load only when a plan names them): `validate(data)` returns
`{ valid: true, data, errors: [] }` or `{ valid: false, errors }`, and `isValid(data)` the
boolean, with `isValidObject` as the same function under the name the build plugin reads.
Before it runs, `fromPlan` refuses a plan that is not of version 1, lists no kernels, names a
kernel this ata-validator does not have, or is otherwise not well formed; it warns once when
the plan was written by another ata-validator version, since a page and a server agree on every
document only on the same version. A plan written with rich errors is read by `fromPlan` from
`ata-validator/plan-rich`, the same function carrying the rich error shape; `ata-validator/plan`
refuses it and says so. First load on 1.63.1: 6.2 KB gzipped plain, 9.0 KB rich.

```javascript
import { fromPlan } from 'ata-validator/plan'

const v = await fromPlan(await (await fetch('/forms/signup')).json())
v.validate(data)
```

### tableModule(schema, options?), ata-validator/ir

The same plan as JavaScript module source (a string), or `null` where `tablePlan` would return
`null`, for a build that writes the module to disk; it imports the interpreter and the handlers
it names from `ata-validator/kernels`. Takes the same options as `tablePlan`, and `formats`
with `holes: true`, which takes a format given as a function, as `specialize` does: the module exports
`formatHoles` (the names) and `setFormats(formats)`, which takes each function by name from the
object's own properties, throws for a name with no function, and builds the plan. Until
`setFormats()` has run, `isValid` and `validate` throw on every document. Without `holes` a
function format returns `null`, and `tablePlan` returns `null` for one in every case, since a
plan sent as data cannot carry a function. The table backend does not take `schemas`.

### closureModule(schema, options), ata-validator/ir

The schema as calls that build one closure per node, for a browser bundle of
several forms: smaller than their plans and faster to check. Plain errors only
(`richErrors: false`), and the keywords forms are made of; `null` for anything
else. See [docs/ir.md](ir.md).

### nodeModule(schema, options?), ata-validator/ir

The nodes form: the schema as a line of calls to one kernel, `ata-validator/nodes`,
that a page loads once. Returns `{ source, flags, uses, formats }`, or
`{ source: null, refused }` with the reason where the form does not cover the schema
or an option. The module's `validate` gives `valid`, `data` and each error's
`instancePath` and `message` as the Validator with plain errors does, and no other
field of an error; `fields` naming another field refuses the schema.
`nodesKernel(flags)` writes the kernel with only the checks `flags` names, and
`nodeChunk(schemas, options)` several schemas in one text. See [docs/ir.md](ir.md).

### pickModules(schemas, options, size), ata-validator/ir

Chooses written modules, plans or closures for a set of schemas by which makes
the smaller browser bundle, and returns each schema's source. `size(text)` is
the gzipped length of a text. See [docs/ir.md](ir.md).

### specialize(schema, options?) and compileClosures(schema, options?), ata-validator/ir

The IR compiler's two other backends. `specialize` returns the source of a module that imports
its helpers from `ata-validator/kernels` by name; those names are a contract only with the
version that wrote the module, so write it again after an upgrade. `compileClosures` builds
`{ isValid, validate }` in memory with no `eval` or `new Function`. Both take `richErrors`,
`useDefaults`, `assertFormat`, `schemas` (other documents a `$ref` may name, by `$id`) and
`baseURI`; `specialize` also takes `fillSource`, `smallFormats`, `prefer` and `patternTables` (see [browser modules](ir.md#choosing-a-smaller-browser-module)). `compileClosures` takes what a module
cannot carry: `coerceTypes`, `removeAdditional`, `verbose`, `abortEarly`, `keywords` and
`formats`.

## Standalone Pre-compilation

Skip compilation at startup by saving compiled validators to disk.

### toStandaloneModule(schema, options?)

From the `ata-validator/build` entry. Returns a self-contained JS module
string with `validate`/`isValid` exports and zero runtime dependency on
ata-validator.

```javascript
const { toStandaloneModule } = require('ata-validator/build');
fs.writeFileSync('./compiled.mjs', toStandaloneModule(schema, { format: 'esm' }));
```

A compiled module and the runtime `Validator` agree on the verdict for
every document, at the same version. This is a stated contract, not an
aspiration: the emitters build from the same compiled program the runtime
executes, `tests/test_aot_differential.js` holds the two to the same answers
in every CI run, and anywhere the emitters cannot prove equivalence they
decline or degrade loudly rather than emit something that might disagree.
Error detail carries the same guarantee wherever the module ships it; a
module that cannot carry error detail says so (below) and still keeps the
verdict contract.

A module returns its errors in the order its collector found them unless it
is written with `toStandaloneModule(schema, { order: true })` (`ata compile
--order`), or `bundleStandalone(schemas, { order: true })` for each validator
of a bundle, which sorts them as the runtime does, by schema declaration order,
and leaves out the ordinal it sorts by. Without a `$ref` the collector writes
each error site's ordinal into the error and the module sorts by it; with one,
the module ranks each error's path with the functions of
`lib/schema-order.js`, embedded as their text, over the schema's key skeleton.
A module of a schema that declares a `default` also exports
`applyDefaults(data)`, the runtime's defaults pass (in a `bundleStandalone`
bundle, a property of each validator). `validate()` calls it before the
check only when the module is written from a validator with
`useDefaults: true`, as the runtime fills defaults only then.
`toStandaloneModule`, `bundleStandalone` and `bundleCompact` take
`coerceTypes`, `removeAdditional` and `useDefaults: true` and run the
runtime's pass for them before each check; where that pass cannot be
written into the module they throw rather than leave the option out. Under
`abortEarly` a module hands out the runtime's stub, and under
`richErrors: false` `toStandaloneModule` writes the plain errors.
`bundleStandalone` and `bundleCompact` refuse `richErrors: false`, and
`toStandaloneModule` and `bundleCompact` refuse `verbose`, by name, since
they do not write those errors; `Validator.fromStandalone` refuses both.

`bundleStandalone` and `bundleCompact` throw for a schema no validator can be
generated for. With `onMissing: 'null'` they leave `null` in its place, for a
caller that bundles schemas it may never call; check the place before calling
it. In a process that blocks code generation from strings they throw with it
too, since every place would be `null`.

A schema with `errorMessage` gets its messages in every module that hands
out errors, as the runtime gives them: the module carries the part of the
schema that holds the messages and the runtime's functions that pick them.
A schema without the keyword gets the module it got before. Where the module
could report only the single ATA9000 error (the error generators declined
the schema), the writer refuses a schema with `errorMessage` rather than
drop its messages.

Error detail comes from one of two generators. The default is the collector
modules have always carried. `toStandaloneModule(schema, { onePass: true })`
(`ata compile --one-pass`) writes the runtime's one-pass function instead,
the program `validate()` runs once a validator's errors have been read: one
walk that checks and collects, with a verdict per subtree, written into the
module with its closure values as declarations. It rejects faster (on a
175 KB schema and a 15 KB document, 39 µs against 89) and its module is 1.3
to 1.7 times the older one, gzipped, which is why it is asked for rather than
assumed. Where the older collector declines a schema (`unevaluated*` next to
a `$ref` is the usual case) the one-pass function is taken without asking,
since the alternative was one stub error. A module built with `source`
frames, or from a validator with a custom format, keeps the older collector.

A production build can also leave error detail out of the modules
altogether. `ata build` with `source` off (`--no-source`, or
`NODE_ENV=production`) writes, where it makes the output smaller, a compact
module per schema: the verdict function and the schema without its
descriptive keywords (`title`, `description`, `examples` and the like). When a
document fails, the module hands it to `ata-errors.mjs` (or `.cjs`), one file
the build writes beside the modules and every one of them imports, which walks
the schema with the interpreted engine. The errors are the ones the runtime
`Validator` reports with `richErrors: false`, in the order it reports them,
with the codes and `docUrl` a module adds, and the schema's `errorMessage`
text where it has one. The build chooses per module, and writes the runtime only when the
modules that use it save more than it weighs, so one small schema keeps its
self-contained module. `--errors inline` keeps every module self-contained,
`--errors shared` uses the runtime wherever a module can. A validator that
depends on something outside its schema (custom keywords or formats, schemas
registered beside it, any option but the defaults) always gets the
self-contained module. `toCompactModule(validator, { errorRuntime })` and
`errorRuntimeSource(format)` in `ata-validator/aot` do the same by hand.

`ata build --target node` writes every module for V8 alone: Node, Deno,
Workers, Chrome. The check that a closed object of up to eight names, all
required, has no other key is written in the order V8 is faster with (14.4 to
12.6 ns for ten names in two objects on Node 24) and JavaScriptCore slower
(12.7 to 14.5 ns on Bun 1.4), so leave it out for modules that Safari or Bun
may load. The answers are the same. `toStandaloneModule` in
`ata-validator/build` and `ata-validator/aot` takes `target: 'node'`. A
`Validator` in Node or Deno takes that form by itself.

`ata build --target bun` writes every module for executables built with
`bun build --compile --aot`, and beside each a `.bun.ts`. The module takes
the form for JavaScriptCore compiled ahead of time: a closed object's keys
are read once with `Object.keys` and compared with the declared list in
order, where a module written on Node for V8 walks them with for...in (up
to eight names; above that it counts the object's own names). The runtime
compiler writes for the engine it runs on, and `setTargetEngine('v8' | 'jsc'
| 'jsc-aot' | null)` from `ata-validator/lib/js-compiler` (also
`bunTarget.setTargetEngine` in `ata-validator/build`) changes that for a
build script; the `jsc-aot` form is 5 to 15 ns a document slower than the
`jsc` form on Bun's JIT, which is why the JIT gets its own. `--target bun`
also takes the one-pass error function (`onePass`) and leaves schema-source
frames out unless `--source` asks for them: in an executable the one-pass
form's size costs nothing and a rejection with its error list costs 3.8x
less. The `.bun.ts` holds the schema as a TypeScript type (`type`,
`properties` and `required`, `items`, a fixed `prefixItems` tuple, `enum`
and `const` of primitives, `anyOf` as a union, `allOf` as an intersection,
a local `$ref` as a named type; in draft-07 and before, keywords beside
`$ref` are ignored, as the dialect says), `isValid` as a type guard and
`validate` with the type on them, and `parse(text)`, which declares the type
where it parses (`const d: T = JSON.parse(text)`, the form the compiler's
documentation gives for a parse that makes objects with the type's layout)
and has the module check the content. Every check is the module's, and the
file is a type for the program, not a faster path: on a ten-item order under
the pull request build of 2026-10-25, `parse` 564 to 574 ns against 570 to
578 for a plain parse and the module, and reading the object after the typed
parse 593 to 595 against 587 to 591. A
schema no type can be written for declines with a warning naming the reason
and its pointer, an error with `--strict`, and the plain module stands alone:
a remote `$ref`, `$dynamicRef` or `$dynamicAnchor`, a root the type says
nothing about (`{ "format": "email" }` alone). A project points the compiler
at the file with an `"aot"` condition in its `package.json` `imports`
(`{ "imports": { "#schemas/*": { "aot": "./schemas/*.bun.ts", "default":
"./schemas/*.js" } } }`), which `bun compile`, `bun run --aot` and `bun check
--aot` read and nothing else does. The compiler's pull request carried its own
typed validator, `validate<T>` from `bun:bundle`, until 2026-10-25;
`bunTarget.schemaToBunType(schema, { tags: true })` makes the split written
for it, a type with Bun's `Schema` tags and a residual schema of every rule
the tags do not carry, and `benchmark/proof/aot/suite-differential.mjs` is
its check against the official suite on the pull request build of 2026-10-24.
Nothing in ata writes that form until the validator returns.

`ata verify <glob>` holds each schema's module against the runtime: it loads
the module `ata build` wrote (`--out-dir`, `--suffix` and `--format` as given
to the build), makes documents from the schema (`--generate <n>`, 200 by
default, half of them with one rule broken, then a document on either side of
each bound the schema states, `--seed <n>` to repeat a run),
reads the project's samples (`--samples <path>`, a JSON file, a JSON Lines
file or a directory of them, repeatable), and has both the module and a
`Validator` built from the schema now answer every document. The verdict and
the error list (keyword and instance path of each error) have to agree. A
module whose `schemaHash` differs from the schema's is reported stale, a
missing module says to run `ata build`. The exit code is 1 on any
disagreement, stale or missing module; `--json` writes the report as JSON. The
`.bun.ts` target is not run, since it needs Bun's compiler.

`ata diff <old> <new>` reports what a change to a schema does to documents:
the ones the old schema accepts and the new one rejects, and the reverse,
grouped by the rule that decides them (the first error's keyword and instance
path) with one example each. The documents are made from both schemas as
`ata verify` makes them (`--generate <n>`, `--seed <n>`), plus the project's
samples (`--samples <path>`, repeatable), which are preferred as examples. The
exit code is 1 when the new schema rejects a document the old one accepts, 2
on a schema that cannot be read; `--json` writes the report as JSON. The same
is `diffSchemas(oldSchema, newSchema, { generate, seed, samples })` and
`renderDiff(report, { json })` from `ata-validator/lib/schema-diff`.

`ata build --mode schema` goes one step further, for pages where the bytes
shipped matter more than the time per check: every module that can be is
its schema and a few lines, and the verdict comes from the same runtime as
the errors, the interpreted engine walking the schema (with its closure tree
for a schema used more than 1000 times). On forty SchemaStore schemas in one
app, minified, on ata 1.50.0, that is 101.6 KB gzipped against 212.6 for compact modules and
513.8 for self-contained ones, and loading them and checking each once takes
23.0 ms against 35.5 for compact modules; a check once warm costs about five
times what generated code costs (3289 against 590 ns a document on
SchemaStore samples). The answers are the same.
`toSchemaModule(validator, { runtime })` does it by hand.

Schemas that reference each other by `$id` are built against each other: a
schema whose references leave it gets the other inputs registered beside it,
as the `schemas` option would, and one that resolves within itself is built as
it would be alone. In schema mode such a module names its schema by `$id`, and
the schemas are written once to `ata-registry.mjs` beside the runtime. On 64
schemas that reference each other 1124 times, the 19 one application builds
browser validators for come to 63.6 KB gzipped, minified, with the registry and
the runtime (ata 1.51.0), against 273.6 KB for self-contained modules, each of which
carries what it references. Most of those self-contained modules have no error
detail, because the error generator declines their shape; `ata build` says so
for each and points to `--mode schema`.

A shared file without an `$id`, such as the `_definitions.json` that
Kubernetes schemas reference by URL, needs a name to be found by. `--base-uri
<uri>` gives every input without an `$id` the name `<uri>` plus its file name,
and a schema's references then resolve against those. A reference that no
input resolves is named in the build output, with what would resolve it. The
registry keeps only the definitions the modules reach, and checks that every
reference still resolves before it drops one: for eight Kubernetes kinds whose
schemas share one 1.1 MB definitions file, the registry is 68.5 KB rather than
242.3 KB, and the eight modules, the registry and the runtime come to 32.6 KB
gzipped, minified, against 68.6 KB for self-contained modules (ata 1.51.0). On the 275
manifests of those kinds in the Kubernetes documentation, each with six broken
copies, both answer as another validator does.

A build rebuilds these modules every
time rather than taking them from its cache, since they depend on the other
inputs too. `toSchemaModule(validator, { runtime, registry })` and
`registrySource(schemas)` do it by hand.

When error detail is requested (the default) but neither generator takes the
schema, the module still
ships with an exact verdict, reports every failure as the single ATA9000
abort-early error, says so in its header comment, and reports the degradation
through `onWarning: (message) => ...` if you pass one. `ata compile` prints
that warning, and refuses the build under `--strict`. For detailed errors on
such schemas, validate failing documents with the runtime `Validator`, which
falls back to the interpreted engine.

Custom formats (`formats: { name: fn }`) reach the output in one of two ways,
chosen with `formatMode`:

- `'embed'` (default) writes each function's source into the module through
  `Function#toString`. The function has to be plain: no closed-over variables,
  not bound, not rewritten by a coverage or transpile step. The build throws a
  named error when it is not, rather than emitting a module that fails on first
  use.
- `'inject'` writes no function source. The module exports `setFormats(map)`
  and looks each format up from that registry when a value is checked, so the
  functions are supplied at load time. Validating before `setFormats` throws
  with the format's name. `bundleStandalone` and `bundleCompact` accept the
  same option and export one `setFormats` for the whole bundle.

```javascript
const src = toStandaloneModule(schema, { formats, format: 'cjs', formatMode: 'inject' });
// later, in the process that loads it:
const compiled = require('./compiled.js');
compiled.setFormats({ 'zip-tr': (s) => /^[0-9]{5}$/.test(s) });
```

With `parse: true` the module also exports `parse(data)`: validate, throw
on failure, and return a copy of the input holding only the properties the
schema declares, with declared `default` values filled in for absent
optional properties. An object or array default is a fresh value on every
call. It is emitted only where the rebuild is provably exact. A local
`$ref` to a definition is inlined; a recursive or non-local `$ref`, and
`patternProperties`, decline. In-place applicators (`allOf`, `anyOf`,
`oneOf`, `if`/`then`/`else`, `unevaluatedProperties: false`) are admitted
when every property name they mention is already declared in the node's own
`properties`, so the common config shape, a conditional over declared fields
with a closed root, gets a `parse` that enforces the conditional, rejects
undeclared keys, and hands back the ready object. Two default shapes decline
because they are where `parse` and the runtime would disagree: a required
property with a default (the runtime fills it before checking `required`),
and a default the property's own schema rejects (the runtime catches it at
validation).

An artifact goes stale two ways, and an emitted module carries a fact for
each. `schemaHash` is a 16 character content hash of the schema it was
compiled from, over a canonical JSON form so key order does not matter;
`schemaHash(schema)` from `ata-validator/build` computes the same value, so
a build can tell the schema has changed without embedding its own
fingerprint. `ataVersion` is the version of ata that wrote the module, so a
build can tell that ata has changed. Check both. A module keeps validating
its own schema correctly after an ata upgrade, which is why the schema hash
alone will not tell you the file is old: upgrade ata, skip the build step,
and a module compiled by the previous version goes on being used with
nothing out of place. Anything that improves inside the emitted code, and
the position walker for `validateJSON` is embedded there, arrives only when
the file is rebuilt. Neither field is a security boundary.

```javascript
const { schemaHash } = require('ata-validator/build');
const { version } = require('ata-validator/package.json');
const mod = await import('./compiled.mjs');
if (mod.schemaHash !== schemaHash(currentSchema) || mod.ataVersion !== version) rebuild();
```

A generated file also names the version on its first line, so the same
question can be answered by reading it.

With `positions: true` the module also exports `validateJSON(text)`: it
parses the JSON text, validates, and on failure attaches a `dataFrame`
(`byteOffset`, `length`, `line`, `col`, `text`, the same fields the
runtime's `validateJSON` attaches; on a line longer than 200 characters
`text` is an excerpt around the value and `textCol`, counted as `col` is, is where the value
starts in it) to every error by walking the original
text once. The mapping goes through the error's `instancePath`, so when the
same key appears in several sections each error points at its own
occurrence, which a string search for the first occurrence does not. A
syntax error comes back as the single ATA9001 error with a frame on the
document. Off by default because the embedded walker makes
the module larger: 7,095 B on the ten-field user schema in
`tests/fixtures/error-dx/user.schema.json`, 2,114 B gzipped.

```javascript
const src = toStandaloneModule(schema, { positions: true, abortEarly: false });
// in the process that loads it:
const { validateJSON } = await import('./compiled.mjs');
const text = fs.readFileSync('config.json', 'utf8');
const r = validateJSON(text);
if (!r.valid) console.error(r.errors[0].dataFrame.line, r.errors[0].message);
```

### Validator.fromStandalone(module, schema, options?)

Low-level loader for artifacts produced by `Validator.bundleStandalone()` and
ata's internal AOT pipeline. Not the right tool for modules generated by
`toStandaloneModule`: those export `validate`/`isValid` directly and are loaded
with a plain `import` or `require`.

```javascript
// Correct flow for toStandaloneModule output:
const { toStandaloneModule } = require('ata-validator/build');
const fs = require('fs');
fs.writeFileSync('./compiled.mjs', toStandaloneModule(schema, { format: 'esm' }));

// Then in your application (ESM):
import { validate, isValid } from './compiled.mjs';
```

### Validator.bundle(schemas, options?)

Bundles multiple schemas into a single JS file.

```javascript
const bundle = Validator.bundle([schema1, schema2, schema3]);
fs.writeFileSync('./validators.js', bundle);
```

### Validator.bundleCompact(schemas, options?)

Deduplicated bundle. Identical function bodies are shared.

```javascript
const bundle = Validator.bundleCompact(schemas);
// a function body several schemas share is written once
```

### Validator.loadBundle(modules, schemas, options?)

Loads a bundle.

```javascript
const validators = Validator.loadBundle(require('./validators.js'), schemas);
validators[0].validate(data);
```

### Compiling `new Validator(schema)` away

For a bundler plugin that replaces `new Validator(schema)` with a module
compiled at build time, so the runtime compiler stays out of the bundle
while the code keeps the `Validator` API. Three functions from
`ata-validator/build` decide and build; `fromCompiled` from
`ata-validator/compiled` is what the bundle imports instead.

```javascript
// At build time
const { compiledModuleFor, compiledSchemaFor } = require('ata-validator/build');
const source = compiledModuleFor(schema, { format: 'esm' }); // string, or null
const normalized = compiledSchemaFor(schema);

// In the bundle, where `new Validator(schema)` was
import { fromCompiled } from 'ata-validator/compiled';
import * as mod from './schema.compiled.mjs';
const v = fromCompiled(mod, normalized);
v.validate(data); v.isValidObject(data); v.validateJSON(text); v.isValidJSON(text);
```

- `compiledModuleFor(schema, { format })` returns the module source, or
  `null` where the replacement would not answer as `new Validator(schema)`
  does: a schema with custom `errorMessage`s, one the emitter cannot
  compile, and one whose detailed errors the generator cannot produce.
  Leave those calls to the runtime.
- `compiledModuleFor(schema, { plainErrors: true })` writes the module for
  `fromCompiledPlain()` of `ata-validator/compiled-plain`: errors in the
  `richErrors: false` shape. Add `order: true` and a module whose program
  cannot put every list it reports in schema order imports the sort from
  `ata-validator/order` (`ordered(schema, errors)`), which
  `fromCompiledPlain()` hands the schema. Without it such a module imports
  nothing and reports those lists as it found them.
- `compiledEligible(schema)` is the first of those checks alone, without
  building anything.
- `compiledSchemaFor(schema)` is the schema a default `Validator` reads
  after normalization. `fromCompiled` needs it, not the original, so that
  defaults, error order and diagnostics follow the same document.

`fromCompiled` answers the four methods as a `Validator` with default
options does, errors included, and leaves the input as it is. It also takes
`{ useDefaults: true }` as a third argument, for
`new Validator(schema, { useDefaults: true })`: each missing `default` is
then filled in before the check, with the module's own `applyDefaults`. Any other option throws, so a call that uses one stays on the runtime.
`compiledOptions` from `ata-validator/build` lists the options it takes; it is
absent before 1.37.0, where only calls without options can be replaced. Two tests hold the
equivalence: `tests/test_compiled_parity.js` over the official suite and
seeded schemas with defaults (15180 checks over 814 schemas), and
`npm run test:schemastore` over SchemaStore's sample documents, where 725
of the 977 schemas can be compiled away. The wrapper is 13,369 B
gzipped in a browser bundle (esbuild, minified, gzip level 9).

## Standard Schema V1

ata-validator implements the [Standard Schema](https://github.com/standard-schema/standard-schema) interface.

```javascript
const v = new Validator(schema);
const result = v['~standard'].validate(data);

// Valid:   { value: data }
// Invalid: { issues: [{ message: 'expected string', path: [{ key: 'name' }] }] }
```

Works with Fastify v5, tRPC, TanStack Form, Drizzle ORM.

In TypeScript the validated type travels with the interface. A validator built
from a schema literal carries its inferred type on `~standard.types.output`,
which is where Standard Schema consumers read it from, so a handler typed by the
schema needs no cast:

```typescript
const v = new Validator({
  type: 'object',
  properties: { id: { type: 'number' } },
  required: ['id'],
});

const result = v['~standard'].validate(input);
if ('value' in result) {
  result.value.id; // number
}
```

`types` exists only in the type system. The spec defines it as type-only, and
nothing reads it at runtime.


### Standard JSON Schema

`v['~standard'].jsonSchema.input({ target })` (and `.output()`, the same
document, since ata does not transform values) returns a copy of the schema
the validator checks, for consumers that publish schemas. The MCP TypeScript
SDK takes a `Validator` this way as a tool's `inputSchema` or `outputSchema`:

```javascript
server.registerTool('greet', {
  inputSchema: new Validator({ type: 'object', properties: { name: { type: 'string' } }, required: ['name'] }),
}, async ({ name }) => ({ content: [{ type: 'text', text: `Hello, ${name}` }] }))
```

`target` must be the dialect the schema declares, `'draft-2020-12'` or
`'draft-07'`; a schema without `$schema` is 2020-12. Any other target throws a
`TypeError`; ata does not convert between dialects.

#### OpenAPI documents from the same schema, with hono-openapi

[hono-openapi](https://www.npmjs.com/package/hono-openapi) builds a Hono
app's OpenAPI document from the validators on its routes. It finds a
validator's JSON Schema through `@standard-community/standard-json`, which
knows a fixed list of libraries by vendor name; ata is not on it yet, so
register the Standard JSON Schema ata already carries, once, before the
routes:

```javascript
import { describeRoute, generateSpecs, resolver, validator } from 'hono-openapi'
import { loadVendor } from '@standard-community/standard-json'
import { Validator } from 'ata-validator'

loadVendor('ata-validator', (v) => v['~standard'].jsonSchema.input({ target: 'draft-2020-12' }))

const user = new Validator({
  type: 'object',
  required: ['name', 'age'],
  properties: { name: { type: 'string', minLength: 1, description: 'Display name' }, age: { type: 'integer', minimum: 13 } },
})
app.post('/users', describeRoute({ description: 'Create a user' }), validator('json', user), (c) => c.json({ ok: true }, 201))
const spec = await generateSpecs(app, { documentation: { info: { title: 'users', version: '1' } } })
```

The request body in `spec` is the schema as written, `description`, `format`
and `minLength` included, since JSON Schema is what OpenAPI 3.1 takes; nothing
is converted. `validator('json', user)` validates the request as the ata
middleware does. Measured with hono-openapi 1.3.5 and standard-json 0.3.6.

On Fastify nothing is registered: `@fastify/swagger` reads the JSON Schema on
each route and writes it into the document as it is, and
[fastify-ata](https://www.npmjs.com/package/fastify-ata) validates with the
same schema (checked with fastify 5.12 and @fastify/swagger 9.9).

## Utility Functions

### validate(schema, data)

One-shot validation. Returns the same result as `new Validator(schema).validate(data)`:
`data` on success, errors with a code, keyword and path on failure. A schema passed
again comes from the compile cache, so calling it in a loop does not recompile.
Takes a schema object, a schema as a JSON string, or an existing `Validator`.

```javascript
const { validate, defineSchema } = require('ata-validator');
const result = validate({ type: 'string' }, 'hello'); // { valid: true, data: 'hello', errors: [] }

// In TypeScript, a schema written with defineSchema types `data`:
const user = defineSchema({ type: 'object', properties: { name: { type: 'string' } }, required: ['name'] });
const r = validate(user, input);
if (r.valid) r.data.name; // string
```

### createPaddedBuffer(jsonString)

Creates a simdjson-compatible padded buffer from a string or from bytes. A string with a surrogate outside a pair has no UTF-8 form, and the call throws a `TypeError` for it; `validateJSON()` and `isValidJSON()` take such a string.

```javascript
const { createPaddedBuffer, SIMDJSON_PADDING } = require('ata-validator');
const { buffer, length } = createPaddedBuffer('{"name": "Mert"}');
v.isValidPrepadded(buffer, length);
```

## Lazy Compilation

ata uses three-tier lazy compilation:

1. **Constructor** - stores schema only, no compilation (~0.5us)
2. **First validate()** - compiles codegen + combined validator
3. **First isValidObject()** - compiles only boolean codegen (faster)

Same schema string reuses compiled functions from cache. Second `new Validator(sameSchema)` skips compilation entirely.

### A script that checks once

A server's first request does not pay for loading the code generator: once
the event loop is free after `require`, the package loads it and runs one
small check, so the first request finds it ready. A script that requires the
package and validates in the same tick, a CLI or a build step, loads it on
that first check instead, which on an M4 Pro was 6.8 ms for a first
`validate()` of a small schema. Most of that is V8 reading source, and Node's
module compile cache, which a tool turns on for its own process, keeps that
across runs:

```bash
NODE_COMPILE_CACHE=~/.cache/my-tool node my-tool.js
```

or, from the tool's entry, before it loads the package:

```javascript
require('node:module').enableCompileCache?.()
```

Measured on the same machine, seven runs each, from the second run on: the
first `validate()` went from 6.8 to 4.6 ms with either form, and `require`
from 1.9 to 1.2 or 1.3 ms. A validator built with `engine: 'interpreter'` does
not load the code generator at all; its first `validate()` was 3.7 ms.

## Supported Formats

Hand-written parsers, no regex:

| Format | Example |
|--------|---------|
| `email` | `user@example.com` |
| `idn-email` | `ä@öffentlich.de` |
| `date` | `2026-03-28` |
| `date-time` | `2026-03-28T12:00:00Z` |
| `time` | `12:00:00Z` |
| `duration` | `P4DT12H30M5S` |
| `uri` | `https://example.com` |
| `url` | `https://example.com/münchen` |
| `uri-reference` | `/path/to/resource` |
| `uri-template` | `https://example.com/{id}` |
| `iri` | `https://example.com/ünïcode` |
| `iri-reference` | `/ünïcode` |
| `ipv4` | `192.168.1.1` |
| `ipv6` | `::1` |
| `uuid` | `550e8400-e29b-41d4-a716-446655440000` |
| `hostname` | `example.com`, `xn--mnchen-3ya.de` |
| `idn-hostname` | `münchen.de` |
| `json-pointer` | `/foo/bar` |
| `relative-json-pointer` | `1/foo` |
| `regex` | `^[a-z]+$` |

`time` and `date-time` require the offset RFC 3339 asks for, so `12:00:00`
without one is not a time, and they accept second 60 only where it is the leap
second, 23:59:60 in UTC.

**`url` and `uri`.** `url` is not a JSON Schema format. It takes a string the
platform's `URL` parses with no base, so `https://example.com/münchen`,
`mailto:user@example.com` and an address with a space around it pass, and
`www.example.com` does not. `uri` is RFC 3986: ASCII, with every other character
escaped. Neither looks at what the scheme does: `javascript:alert(1)` is valid
under both, so add a `pattern` such as `^https?:` where the address is linked to.

**Internationalised names.** `idn-hostname` and the `xn--` labels of a
`hostname` are held to IDNA2008: an A-label must decode as Punycode, encode
back to itself and give a valid U-label (RFC 5890, 5891), every character must
be one RFC 5892 allows, the contextual rules for the middle dot, Greek keraia,
Hebrew geresh and gershayim, katakana middle dot, Arabic-Indic digits and the
zero width joiners apply, and a name with a right-to-left label keeps the Bidi
rule of RFC 5893 in every label. An `idn-hostname` is read through the UTS 46
mapping first, so fullwidth forms, upper case and the ideographic full stops
are accepted the way a browser reads them.

There are no tables. The checks are worked out from the Unicode data the
JavaScript engine already has: general categories, binary properties, NFKC and
NFD. When this was written they were checked code point by code point against
IANA's IDNA2008 table (all 277,575 code points assigned in Unicode 12) and
Unicode 16's Bidi, joining and combining class data, and against Python's
`idna` package on 9,008 names. The one difference from that package is
deliberate: it applies the Bidi rule to a label on its own, where RFC 5893 and
the JSON Schema test suite apply it to every label of a name that has a
right-to-left one, so `1a.xn--4dbc5h` is refused here. Two limits: a character
newer than the engine's Unicode data is refused as unassigned, and a zero width
non-joiner that does not follow a virama is allowed between letters of a
joining script without reading their exact joining types.

`ata-validator` checks these names with no setup, in a browser or worker bundle
as on Node, Bun and Deno. A bundle of `ata-validator/v2` or of
`ata-validator/v1` for a browser leaves the checks out, 2,850 B gzipped beside
the `formats` piece, and adds them with one import:

```javascript
import 'ata-validator/idna';
```

Without it such a bundle never answers for a name it cannot check.
`ata-validator/v2` refuses a schema that asserts `idn-hostname` or `idn-email`, with
`ata2: format idn-hostname needs 'ata-validator/idna'`, on the validator's
first call; `assertFormat: false` and a function of the caller's for the
name in `formats` are not refused. A `hostname` is checked for letters,
digits and hyphens, and one with an `xn--` label is rejected, valid or not.
`ata-validator/v1` in a browser bundle rejects every `idn-hostname` value
and the same hostnames. Before 2.0 a browser bundle accepted all of these
unchecked. The 1.x edge entry (`ata-validator/v1` in a Workers bundle)
carries IDNA2008 and checks with no setup.

The `patternFallback` option is left out of browser and Workers bundles too. Node
has it with no setup. The 2.0 entry that such a bundle gets refuses the option
with `ata2: option patternFallback` until the application registers its piece
once:

```javascript
import { Validator } from 'ata-validator';
import { patternFallback } from 'ata-validator/features/patternFallback';
Validator.use(patternFallback);
```

Or `load(schema, { patternFallback })` of `ata-validator/load` registers them
for a schema that arrives at run time. On that entry the option means what the
options table says, with two differences. The schema and its documents are
scanned at the validator's first use and not in the constructor, so
`'reject'` throws from the first `validate()`, `isValidObject()`,
`validateJSON()`, `isValidJSON()` or `addSchema()`, and at every call after
it, and a function is asked then. And on `ata-validator/v2` without the `patterns` piece a pattern
only the linear engine can judge is refused with `ata2: pattern <source> needs
'ata-validator/features/patterns'`: it is not handed to the function, and it
does not reach the RegExp.
[migration-2.0.md](migration-2.0.md#features) has the sizes.

`ata-validator/v1` in such a bundle takes the option after
`import 'ata-validator/pattern-fallback'`.
