# Usage

## Node.js

```javascript
const { Validator } = require('ata-validator');

const v = new Validator({
  type: 'object',
  properties: {
    name: { type: 'string', minLength: 1 },
    email: { type: 'string', format: 'email' },
    age: { type: 'integer', minimum: 0 },
    role: { type: 'string', default: 'user' }
  },
  required: ['name', 'email']
}, { useDefaults: true });

// Fast boolean check, compiled to JS
v.isValidObject({ name: 'Mert', email: 'mert@example.com', age: 26 }); // true

// Full validation with error details + defaults applied (useDefaults: true;
// without it the input is left as it came)
const result = v.validate({ name: 'Mert', email: 'mert@example.com' });
// result.valid === true, data.role === 'user' (default applied)

// JSON string validation (simdjson fast path)
v.validateJSON('{"name": "Mert", "email": "mert@example.com"}');
v.isValidJSON('{"name": "Mert", "email": "mert@example.com"}'); // true

// Buffer input (zero-copy, raw NAPI)
v.isValid(Buffer.from('{"name": "Mert", "email": "mert@example.com"}'));

// Which engine answers this schema: 'codegen' or 'interpreter'
v.engine(); // 'codegen'

// Parallel batch, multi-core, NDJSON
const ndjson = Buffer.from(lines.join('\n'));
v.isValidParallel(ndjson);  // bool[]
v.countValid(ndjson);        // number
```

## Cross-Schema `$ref`

Composing one validator from many module schemas (inline or `$defs`, `$id` on the parts, error paths, caching, building ahead of time) is covered in [docs/COMPOSITION.md](COMPOSITION.md).

```javascript
const addressSchema = {
  $id: 'https://example.com/address',
  type: 'object',
  properties: { street: { type: 'string' }, city: { type: 'string' } },
  required: ['street', 'city']
};

const v = new Validator({
  type: 'object',
  properties: {
    name: { type: 'string' },
    address: { $ref: 'https://example.com/address' }
  }
}, { schemas: [addressSchema] });

// Or use addSchema(), before the first check
const v2 = new Validator(mainSchema);
v2.addSchema(addressSchema);
```

Every `new Validator(schema)` is a validator of its own, with its own registry. Built without options over a schema object another validator has already compiled, it takes that compiled code on its first call instead of compiling again, as long as neither has registered schemas. `addSchema()` works on it until its own first check, and a validator that registers schemas compiles against its own.

## Options

```javascript
const v = new Validator(schema, {
  coerceTypes: true,       // "42" → 42 for integer fields
  removeAdditional: true,  // strip properties not in schema
  schemas: [otherSchema],  // cross-schema $ref registry
  abortEarly: true,        // skip detailed error collection on failure (~4x faster on invalid data)
  engine: 'interpreter',   // eval-free interpreted engine only: for a schema from outside the trust boundary
  patternFallback: 'reject', // refuse a pattern the linear-time engine cannot run, instead of a RegExp that can backtrack
});
```

`abortEarly` returns a shared `{ valid: false, errors: [{ message: 'validation failed' }] }` on failure instead of running the detailed error collector. Useful when the caller only needs a pass/fail decision (Fastify route guards, high-throughput gatekeepers, request rejection at the edge).

`engine: 'interpreter'` keeps one validator off code generation: no `new Function`, no shared compile cache, the interpreted engine answers every call. The default turns a schema into JavaScript source, which is the right trade for a schema you wrote; a schema that arrives at runtime from a plugin or a tenant is input, and this option validates against it without ever executing anything derived from it. Same verdict, higher per-call cost; `ATA_FORCE_NAPI=1` does the same for a whole process.

`patternFallback` decides what happens to a `pattern`, `patternProperties` key or `propertyNames` pattern that ata cannot show to run in linear time: one its linear-time regex engine cannot represent (a backreference, a lookaround, `\B`, `\c`, `\k`, a Unicode property escape, counted repeats past the engine's budget) and that is not proven linear on the platform RegExp either, the proof the code generator uses. `^\p{L}+$` is proven and runs as before; `^(\p{L}+)+$` is not. By default (`'platform'`) such a pattern runs on the platform RegExp, which can backtrack. `'reject'` makes the constructor throw, with the pattern and where it sits in the schema:

```javascript
new Validator({ properties: { a: { pattern: '^(a+)+\\1$' } } }, { patternFallback: 'reject' })
// Error: patternFallback: the pattern "^(a+)+\\1$" at #/properties/a/pattern is outside
// the linear-time engine and would run on a RegExp that can backtrack
```

A function hands those patterns to a matcher of your own, such as a binding to RE2. It is called once per pattern when the validator is built, with the pattern and the flags the RegExp would use, and returns an object whose `test(input)` returns a boolean; anything else throws. That validator then answers on the interpreted engine on every entry point, the buffer methods included:

```javascript
const RE2 = require('re2');
const v = new Validator(toolSchema, { patternFallback: (source, flags) => new RE2(source, flags) });
```

Patterns the linear engine runs are not affected, and with no such pattern in the schema a validator compiles as it would without the option. The schema is scanned when the validator is built, every object in it, `default`, `const` and `enum` values included, since a `$ref` can point anywhere. The Node entry carries the option. A browser or Workers bundle, which gets the 2.0 entry, refuses it with `ata2: option patternFallback` until the application registers its piece once, `Validator.use(pattern, patterns, patternFallback)`, each imported from `ata-validator/features/<name>`; `pattern` and `patterns` are the pieces a schema with patterns needs there anyway, and `patternFallback` adds 4,224 B to them. There a schema is scanned, refused under `'reject'` or put to the function at the validator's first use, not in the constructor. `ata-validator/v1` in such a bundle takes the option after `import 'ata-validator/pattern-fallback'`. `ata build --pattern-fallback reject` and `build({ patternFallback: 'reject' })` fail an input with such a pattern. A function cannot be written into a compiled module, so `ata build`, the bundle methods and `Validator.fromStandalone()` throw for one.

## Standard Schema V1

```javascript
const v = new Validator(schema);

// Works with Fastify, tRPC, TanStack, etc.
const result = v['~standard'].validate(data);
// { value: data } on success
// { issues: [{ message, path }] } on failure
```

## Fastify Plugin

Measured against Fastify's own schema and validation test files with ata swapped in as the default validator: 178 of 184 tests pass, and the remaining six assert the default validator's own extension API rather than validation behavior. Validation errors follow the schema's keyword declaration order, so error-message plugins and `transformErrors` hooks written against the default validator see the same order.

```bash
npm install fastify-ata
```

```javascript
const fastify = require('fastify')();
fastify.register(require('fastify-ata'), {
  coerceTypes: true,
  removeAdditional: true,
});

// All existing JSON Schema route definitions work as-is
```

`fastify-ata/stream` (since fastify-ata 0.11.0) is a content-type parser that validates a JSON array body record by record as it arrives and ends the request at the first invalid record, so a bad import does not have to be read whole. Measured on a 100 MB body invalid at record 50: 564 ms and +569 MB of memory before, 11 ms and +2 MB after.

`fastify-ata/plans` (since 0.12.0, needs ata-validator ^1.63.1) serves plans to pages. `app.register(require('fastify-ata/plans'), { plans: { signup: signupSchema } })` writes each plan once at startup with `tablePlan` and serves it at `GET /plans/<name>` with an ETag, `max-age=300`, 304 on a matching `If-None-Match` and 404 for an unknown name; `fastify.ataPlan(name)` is for handlers that embed it. The page reads it with `fromPlan` from `ata-validator/plan`, 6.2 KB gzipped on 1.63.1, and gets the same verdicts, errors and filled defaults as `new Validator(schema, { useDefaults: true })` on the same ata version. A schema a plan cannot carry fails registration by name; on 1.63.1 that includes `anyOf`, `oneOf`, `patternProperties`, `propertyNames`, `contains`, `dependentSchemas` and `propertyDependencies`, which the next ata release carries.

## C++

```cpp
#include "ata.h"

auto schema = ata::compile(R"({
  "type": "object",
  "properties": { "name": {"type": "string"} },
  "required": ["name"]
})");

auto result = ata::validate(schema, R"({"name": "Mert"})");
// result.valid == true
```

## Custom keywords

Register keywords the schema vocabulary does not have with the `keywords` option. A definition is a `validate` function, a `compile` factory, or a `macro` that returns a schema, with an optional `type` that limits which values it sees.

```javascript
const v = new Validator(
  { properties: { title: { type: 'string', maxWords: 5 } } },
  {
    keywords: {
      maxWords: {
        type: 'string',
        compile: (n) => (s) => s.split(/\s+/).length <= n,
      },
    },
  },
)

v.validate({ title: 'one two three four five six' })
// { valid: false, errors: [{ keyword: 'maxWords', instancePath: '/title', ... }] }
```

A schema that uses a custom keyword runs on the interpreted engine, where `anyOf`, `not` and `$ref` keep their meaning around the custom check, and it cannot be compiled ahead of time, since a standalone module imports nothing and cannot carry the function. `bundleStandalone` refuses such schemas rather than emitting a module that would ignore the keyword. See [docs/custom-keywords.md](custom-keywords.md).
