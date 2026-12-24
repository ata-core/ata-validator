# Migrating from ajv to ata-validator

This guide covers the common patterns when moving an existing `ajv` codebase to `ata-validator`. Both libraries validate against the same JSON Schema specification, so the migration is mostly a matter of swapping imports and adjusting the return shapes.

The goal here is a low-friction switch. Pick the sections that apply to your codebase and ignore the rest.

## Who this is for

- You have a Node.js project using `ajv` (or `@fastify/ajv-compiler`) for request / response / message validation.
- Your schemas are JSON Schema Draft 2020-12, 2019-09, Draft 7 or draft-06.
- You want either (a) a runtime-competitive drop-in, (b) a smaller browser bundle, or (c) TypeScript types generated from your schemas.

If your codebase relies on ajv-specific features like custom keywords, custom formats beyond the built-in set, or the plugin ecosystem (`ajv-errors`, `ajv-i18n`, `ajv-keywords`), check the [Differences](#differences) section before committing.

## Install

```bash
npm install ata-validator
```

The native addon is optional. Pure JS codegen works without it, and so do the buffer APIs (`isValid(buffer)`, `countValid(ndjson)`), which answer through the JS engine when no addon is loaded. The native engine makes them faster with simdjson. From 2.0 it is an opt-in, `npm install @ata-validator/native`, which installs the platform package for the machine it runs on; without it, and on platforms with no prebuild, ata uses the JS engine. On 1.x npm installed the platform package automatically as an optional dependency.

## One command first

Before changing anything, ask what the switch would touch:

```bash
npx ata migrate            # report only, nothing is written
npx ata migrate --write    # apply the mechanical part
```

The report lists, per file, the ajv imports that become `ata-validator/compat`, the `addFormats()` calls that go (those formats are built in, and compat refuses the call on purpose), and the sites it cannot translate: `$data` references, a keyword defined only through `code`, and the `ajv-errors`, `ajv-keywords`, `ajv-i18n` and `ajv-merge-patch` plugins, each with the section of this page that explains it. The `ajv/dist/2020` entry is rewritten with a note: compat reads a schema with no `$schema` as draft-07, as the default ajv class does, where that entry read it as Draft 2020-12.

`--write` changes only the import specifier and a standalone `addFormats()` statement, and leaves every flagged site as it is. The command exits with 1 while something is flagged, so it doubles as a readiness check in CI. It does not run your tests; do that next.

## The core switch

### Before (ajv)

```js
const Ajv = require('ajv')
const ajv = new Ajv()

const validate = ajv.compile({
  type: 'object',
  properties: {
    id: { type: 'integer', minimum: 1 },
    name: { type: 'string', minLength: 1 }
  },
  required: ['id', 'name']
})

if (validate(data)) {
  // data is valid
} else {
  console.log(validate.errors)
}
```

### After (ata)

```js
const { Validator } = require('ata-validator')

const v = new Validator({
  type: 'object',
  properties: {
    id: { type: 'integer', minimum: 1 },
    name: { type: 'string', minLength: 1 }
  },
  required: ['id', 'name']
})

const result = v.validate(data)
if (result.valid) {
  // data is valid
} else {
  console.log(result.errors)
}
```

Key differences:

- `ajv.compile(schema)` returns a function; `new Validator(schema)` returns an instance.
- ata's `v.validate(data)` returns `{ valid, errors }` directly. No `validate.errors` side-channel.
- For a raw boolean check (no error allocation on failure), use `v.isValidObject(data)`.

## Drop-in shim

If you need the ajv-style API verbatim (for a gradual migration or a third-party library that expects it), use the compat subpath:

```js
// Was:
const Ajv = require('ajv')

// Now:
const Ajv = require('ata-validator/compat')

// Everything else stays the same:
const ajv = new Ajv()
const validate = ajv.compile(schema)
if (validate(data)) { ... } else { console.log(validate.errors) }
```

The ESM and TypeScript form works the same way, named import included:

```ts
// Was:
import { Ajv, type ErrorObject, type Options } from 'ajv'
// Now:
import { Ajv, type ErrorObject, type Options } from 'ata-validator/compat'
```

`ata-validator/compat` implements the class surface production code calls: `compile`, `compileAsync`, `validate`, `addSchema`, `getSchema`, `removeSchema`, `validateSchema`, `addFormat`, `addKeyword` (the `validate`, `compile` and `macro` forms), `addVocabulary`, `errorsText`, and the constructor options `allErrors`, `coerceTypes`, `useDefaults`, `removeAdditional`, `verbose`, `validateFormats`, `validateSchema`, `formats`, `keywords`, `schemas`, `discriminator` and `defaultMeta`. A schema that names no `$schema` is read as draft-07, as the default class does, or as the dialect `defaultMeta` names.

Some of what the reference does while it validates is done the same way here, on the interpreted engine, for the schemas that need it: `coerceTypes` converts a value where each `type` is checked, so it reaches values behind `anyOf`, `oneOf`, `allOf` and `$ref` and tries `anyOf` branches in order until one passes; `useDefaults` fills defaults behind `allOf` and `$ref`; and the `discriminator` option applies the one `oneOf` branch the tag names, with the reference's errors for a tag that is missing or names no branch. A schema registered under a fragment-only key (`addSchema(s, '#/components/schemas/Pet')`, as OpenAPI tools do) is found by a `$ref` of that string, and a format registered with `type: 'number'` is checked on numbers. express-openapi-validator's own test suite passes on the shim, 470 of 470, the same count as on the reference.

Errors come back in the shape and the order the reference reports them: `keyword`, `instancePath`, `schemaPath`, `params`, `message`, the failing branches before an `anyOf` or `oneOf`, each bad name before its `propertyNames`, and with `allErrors` off, the first failing keyword's group only. `tests/test_ajv_parity.js` runs a corpus of real call shapes through both implementations and compares verdicts, error sets, messages, coerced data and `errorsText()` output.

Two things are refused rather than accepted quietly: `$data: true` throws at construction, and a keyword defined only through `code` throws when a schema that uses it is compiled (registering it is accepted, so a library that defines such keywords for options it may not use can take the shim). `addFormats()` from the formats plugin is accepted: its formats are built in already, and a library that calls the plugin in its own setup can take the shim. Strict-mode options (`strict`, `strictTypes`, ...) are accepted and ignored: an unknown keyword is an annotation.

## Common patterns

### Single schema, many validations

**ajv:**
```js
const validate = ajv.compile(schema)
for (const item of batch) {
  if (!validate(item)) throw new Error('invalid')
}
```

**ata:**
```js
const v = new Validator(schema)
for (const item of batch) {
  if (!v.isValidObject(item)) throw new Error('invalid')
}
```

`isValidObject` is the boolean-only hot path. On the second call tier 0 schemas automatically upgrade to the codegen path.

### Accumulating all errors vs fail-fast

ajv defaults to fail-fast. `new Ajv({ allErrors: true })` collects every error.

ata defaults to collecting every error. `new Validator(schema, { abortEarly: true })` skips detailed error collection on failure and returns a shared stub result. On a 10-property schema the invalid path drops from about 15 ns/op to 3.7 ns/op.

```js
const v = new Validator(schema, { abortEarly: true })
const r = v.validate(badInput)
// r === { valid: false, errors: [{ message: 'validation failed' }] }
```

### Type coercion and default values

ajv: `new Ajv({ coerceTypes: true, useDefaults: true, removeAdditional: true })`

ata:

```js
const v = new Validator(schema, {
  coerceTypes: true,
  useDefaults: true,
  removeAdditional: true,
})
```

With `useDefaults: true`, a `default` declared in the schema is filled in by `validate(data)` where the property is absent. Without it the input is left as it came, as with the reference's own default.

### Multiple schemas and `$ref`

**ajv:**
```js
const ajv = new Ajv()
ajv.addSchema(addressSchema, 'address')
ajv.addSchema({ ...userSchema, $ref: 'address' })
```

**ata:**
```js
const v = new Validator(userSchema, {
  schemas: [addressSchema],  // addressSchema must have $id
})
// or later
v.addSchema(addressSchema)
```

Cross-schema `$ref` resolves at compile time using the `$id` registry. No runtime lookup cost.

### Draft 7

Draft 7 schemas are auto-detected via `$schema` and normalized to Draft 2020-12 equivalents (`definitions` -> `$defs`, array-form `items` -> `prefixItems`, etc). No manual conversion needed.

### JSON string input

**ajv:** `validate(JSON.parse(jsonStr))`

**ata:** either the same, or:

```js
v.validateJSON(jsonStr)    // returns { valid, errors }
v.isValidJSON(jsonStr)     // returns boolean
```

`validateJSON` uses simdjson above 8 KB and V8's `JSON.parse` below.

If you stay on the Ajv-shaped API but read your data from a file, the shim
can put file positions on the errors after the fact. `attachDataFrames`
walks the original text once and maps each error's `instancePath` to a
`dataFrame` (`byteOffset`, `length`, `line`, `col`, `text`), landing on the
right occurrence even when the same key appears in several sections. It is
not an Ajv API; it exists because hand-written line finders based on a
string search get repeated keys wrong.

```js
const Ajv = require('ata-validator/compat');
const ajv = new Ajv({ allErrors: true });
const validate = ajv.compile(schema);
const text = fs.readFileSync('config.json', 'utf8');
if (!validate(JSON.parse(text))) {
  Ajv.attachDataFrames(validate.errors, text);
  for (const e of validate.errors) console.error(`${e.dataFrame.line}:${e.dataFrame.col} ${e.message}`);
}
```

### Buffer input (native addon)

Something ajv cannot do: validate a raw `Buffer` without materializing a JS object tree.

```js
v.isValid(bodyBuffer)        // simdjson SIMD validation, returns boolean
v.validateAndParse(buffer)   // parse + validate in one pass, returns { valid, value, errors }
v.countValid(ndjsonBuffer)   // parallel multi-core, NDJSON
```

Useful for proxies, webhook gatekeepers, NDJSON ingest pipelines.

## Error format

ata errors follow the ajv schema, so error handling code usually needs no changes.

```js
{
  keyword: 'required',
  instancePath: '/user',
  schemaPath: '#/properties/user/required',
  params: { missingProperty: 'email' },
  message: "must have required property 'email'"
}
```

Messages match ajv's wording for the common keywords. If your tests snapshot messages, run them against ata to catch any string-level differences.

`params` carries the same names, so code that branches on them keeps working: `missingProperty` for `required`, `additionalProperty` for `additionalProperties`, `unevaluatedProperty` for `unevaluatedProperties`, `limit` for the bounds and for `unevaluatedItems`.

A list or an object in `params` (`allowedValues`, an object `allowedValue`, a list `type`) is never the schema's own value, and writing to it changes neither the schema nor an answer. It is shared, though: between the errors of one validator, and in generated code between validators with an equal schema, so a write shows in later errors. Copy it (`structuredClone(e.params)`) before changing it.

Under `verbose: true` an error also carries `parentSchema`, `schema` and `data`, the same three the default class attaches: the schema object owning the failing keyword, that keyword's own value, and the value the error points at. Without the option none of the three is present, so a consumer that tests `'data' in err` can tell the two modes apart.

## Error UX

ata's errors are a superset of the ajv shape. Existing shim consumers (`ata-validator/compat`) continue to see `instancePath`, `schemaPath`, `keyword`, `message`, `params` unchanged.

New consumers benefit from:

- `code`, stable `ATA####` for log filtering and doc lookup.
- `schemaSource`, `dataFrame`, code-frame data for rendering.
- `suggestion`, confident nudges (typo against enum, format hint, coercion).
- Renderers: `renderPretty`, `renderCompact`, `renderJSON` exported from the main package.

`oneOf` and `anyOf` failures no longer produce branch-tree explosions. ata picks the closest matching branch and reports its errors as nested context. If you previously parsed the branch-tree shape to surface the real error to users, replace that with `result.errors[0].branchErrors` on a collapsed error.

## Fastify

Replace the default ajv-based validator with `fastify-ata`:

```bash
npm install fastify-ata
```

```js
const fastify = require('fastify')()

fastify.register(require('fastify-ata'), {
  coerceTypes: true,
  removeAdditional: true,
  abortEarly: true,   // optional, for high-throughput public endpoints
})

// Every existing schema-driven route works unchanged.
```

On serverless cold start (10 route schemas, from a cold process to the first validated
request, loading the library included) ata takes about 9.7 ms against 30.3 ms for the
default ajv pipeline, measured on ata 1.59.0 with Node 25. Registration itself is about
0.3 ms; ata compiles lazily, so the rest lands on the first request rather than at boot.
Reproduce with `node benchmark/bench_fastify_boot.mjs`.

## Standard Schema V1

ata implements Standard Schema V1 natively, so it plugs into Fastify v5's Standard Schema support, tRPC, TanStack Form, and Drizzle without an adapter.

```js
const v = new Validator(schema)

const result = v['~standard'].validate(value)
// { value } on success, { issues: [...] } on failure
```

## Build-time compile (new, no ajv equivalent)

If the schema is known at build time (OpenAPI spec, JSON Schema Store, static forms), ata can pre-compile it into a self-contained module so the runtime bundle does not need the full ata-validator codebase.

```bash
npx ata compile schemas/user.json -o src/user.validator.mjs --name User
```

Output:

- `src/user.validator.mjs`, 2,519 B gzipped for the ten-field user schema in `tests/fixtures/error-dx/user.schema.json`
- `src/user.validator.d.mts` - TypeScript declarations, `isValid` is a type predicate

Usage:

```ts
import { isValid, type User } from './user.validator.mjs'

if (isValid(data)) {
  // data is narrowed to User here
}
```

The generated file has zero runtime dependency on `ata-validator`. For browser / edge deployments (Cloudflare Workers, Vercel Edge) this drops validator-related bundle weight from about 91 KB gzipped for the runtime to 1.2 KB for that schema when only `isValid` is imported, measured with `bun build --minify --target=browser` on ata 1.32.1.

## Performance expectations

These numbers are from M4 Pro / Node 25. Run-to-run variance is about +/- 5%. The cold start row was rerun on ata-validator 1.63.1 on 2026-11-06 (Node 25.2.1, the median of 7 fresh processes) and the suite row holds on it; the warm path, `abortEarly` and HTTP rows come from an earlier 1.x release and have not been rerun since.

| Scenario | ajv | ata | Honest delta |
|---|---|---|---|
| Warm path, simple schema (S1) | ~9 ns | ~9 ns | tied |
| Warm path, 10 fields (S2) | ~18 ns | ~19 ns | tied |
| Invalid with `abortEarly` | ~15 ns | ~4 ns | 4x faster |
| Serverless cold start (10 Fastify route schemas, library load to first validated request) | 27.2 ms | 9.0 ms | 3.0x faster |
| Fastify HTTP throughput | ~70k req/s | ~70k req/s | tied |
| JSON Schema Test Suite, full, six dialects | not measured here | 100% | |

Pure warm-path validation is essentially tied with ajv. The measurable wins for most projects are on cold start, bundle size, and the invalid path. Do not migrate expecting a throughput boost on a classic long-running server; the HTTP stack dominates.

## Differences

Things that work slightly differently or are not yet supported:

- **Custom keywords**: `new Validator(schema, { keywords })` on the runtime API, `addKeyword` on the shim. The `validate`, `compile` and `macro` forms are supported; `code` (a code generator hook) is not, and a schema that uses a custom keyword runs on the interpreted engine and cannot be compiled ahead of time. See [custom-keywords.md](custom-keywords.md).
- **Custom formats**: `formats: { name: fn }` on the runtime API, `addFormat` on the shim (a function, a RegExp, a pattern string or `{ validate }`). The formats plugin is not needed, since the formats it carries are built in; its `addFormats()` is accepted and registers them as the reference does.
- **The `url` format**: the formats plugin takes http, https and ftp addresses only and refuses private IPv4 addresses. Here `url` is what the platform's `URL` parses with no base, so `mailto:a@b.co` and `http://10.0.0.1` pass as well. Add a `pattern` to narrow the scheme.
- **Strict mode**: `strict` and `strictSchema` are enforced for the two checks that fail open: an unknown keyword (`maxLenght` would otherwise compile with the constraint simply absent) and a dangling local `$ref`. The unknown-keyword error suggests the intended spelling, a keyword the node's own `type` makes inert is reported (`minimum` on a string), and a `required` name nothing can satisfy is reported. `ata compile --strict-schema` runs the same checks at build time and refuses to emit a module from a schema that fails them, which is where a generated-schema pipeline wants them. `strictTypes`, `strictTuples` and `strictRequired` are accepted for API compatibility and not enforced as separate dials; their two useful checks live under `strict`/`strictSchema`.
- **`$data` references**: not supported. The shim throws at construction.
- **`removeAdditional` inside `anyOf` and `oneOf`**: keys are removed where the value leaves one branch, by its type or by a property with a `const` or an `enum`, and nothing is removed where several are left. The reference removes for each branch it tries, in order, so a branch that fails first can take a declared key of the branch that applies: `{ t: 'b', y: 1 }` loses `y` to the branch of `t: 'a'`, and passes with `y` gone even where its value was wrong. Here `y` stays, and a wrong value is rejected.
- **`coerceTypes: 'array'` with failing branches**: verdicts match the reference, but where a branch unwraps a one-element array and then fails, the reference goes on checking the unwrapped value in the next branches without writing it back, and the shim reads the value where it sits. On generated schemas mixing `anyOf`, `allOf` and arrays, the coerced data differed in 21 of 2400 documents, the verdict in none. With `coerceTypes: true` the same corpus gives no difference.
- **Error order under `allErrors: true`**: after a `type` failure the reference keeps evaluating the node's other keywords and reports those too; ata stops at the type error. The shim does not add the extra errors.
- **`uniqueItems` with objects**: supported, uses `JSON.stringify` for content comparison.
- **`unevaluatedProperties` / `unevaluatedItems`**: supported, with no known spec gaps: all six dialects run clean, Draft 2020-12 1402 of 1402, 2019-09 1372 of 1372, draft 7 1036 of 1036, draft-06 942 of 942, draft-04 723 of 723, the v1 dialect 1369 of 1369. The verdict is generated code; errors for a schema using these keywords come from the interpreted engine, which is the one thing to know if you measure the rejection path on such a schema.

If you rely on any of the unsupported items, file an issue at [github.com/ata-core/ata-validator](https://github.com/ata-core/ata-validator/issues) with a minimal schema.

## FAQ

**Do I need the native addon?**
No. Everything works without native code, the buffer APIs (`isValid(buffer)`, `countValid`) included. The addon makes those buffer APIs faster. From 2.0 it is installed only on request, with `npm install @ata-validator/native`; 1.x installed it automatically as an optional dependency.

**Can I run both validators side by side during migration?**
Yes. `ata-validator/compat` is an ajv-shaped subpath that coexists with the real `ajv` package if you need parallel verification.

**What about Bun / Deno / Workers?**
Pure JS path works on Bun and Deno today. Cloudflare Workers and other edge runtimes are best served by the `ata compile` build-time output, which has no native dependency.

**Why is warm-path performance tied with ajv?**
Both libraries emit JavaScript code that V8's JIT optimizes aggressively. The number of machine instructions for validating a 10-field object is close to the physical floor. ata focuses its wins on scenarios where that floor is not the dominant cost: cold start, bundle size, invalid-path throughput, and buffer input.

**Should I commit the `ata compile` output to git?**
Either way works. If schemas change rarely, commit the generated files and skip the CLI in CI. If schemas change often, run `ata compile` as part of `npm run build` and gitignore the output.
