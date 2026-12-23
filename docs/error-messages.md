# Error messages

ata's error output is compiler-grade: each error carries a stable code, an inline source frame pointing at the schema file, and another pointing at the offending bytes in the request payload. Renderers ship in three styles:

```ts
import { Validator, renderPretty, renderCompact, renderJSON } from 'ata-validator'

const v = new Validator(schema, { source: { path: 'schemas/user.json', content: schemaText } })
const r = v.validateJSON(input)
if (!r.valid) {
  console.error(renderPretty(r.errors))
  // error[ATA3001]: not a valid email: "not-an-email"
  //   --> schemas/user.json:5:44
  //    |
  //  5 |     "email": { "type": "string", "format": "email" },
  //    |                                            ^  expected format 'email'
  //    |
  //   --> input:1:24  (body.email)
  //    |
  //  1 | {"name":"Mert","email":"not-an-email","age":26}
  //    |                        ^^^^^^^^^^^^^^  found "not-an-email"
  //    |
  //    = help: missing '@' and domain part
  //    = note: see https://ata-validator.com/e/ATA3001
}
```

The `ata` CLI ships `ata validate <schema> <data>` for one-off checks. TTY auto-renders pretty; pipes default to compact; `--format=json` produces structured output for tooling.

Errors carry a stable `code` field (`ATA####`), see the [error code registry](error-codes.md). Each code has a permalink at `https://ata-validator.com/e/<CODE>`.

## Custom messages

A subschema can override the human-facing message with an `errorMessage` keyword. A string replaces the message for any failing keyword on that subschema; an object overrides per keyword, with `required` keyed by the missing property name (or a single string) and `_` as a fallback. The `code`, `keyword`, and `path` fields are untouched, so dashboards and renderers keep working.

```js
const v = new Validator({
  type: 'object',
  properties: {
    age: { type: 'integer', minimum: 18, errorMessage: { minimum: 'must be 18 or older', type: 'age has to be a number' } },
    email: { type: 'string', format: 'email', errorMessage: 'enter a valid email address' },
  },
  required: ['email'],
  errorMessage: { required: { email: 'email is required' } },
})

v.validate({ age: 5 }).errors[0].message      // 'must be 18 or older'
v.validate({}).errors[0].message              // 'email is required'
```

Schemas without an `errorMessage` keyword pay nothing: the override pass is only installed when one is present.

## Error shape

`new Validator(schema, { richErrors: false })` gives each error five fields, `keyword`, `instancePath`, `schemaPath`, `params` and `message`, with the same errors in the same order (an `anyOf` or `oneOf` error keeps three more). Most of the cost of reading a rejection's errors is the rich fields, so a caller that reads many rejections and needs a message and a path can choose this shape. The fields it leaves out and the figures are in [API.md](API.md#error-shape). `abortEarly: true` stops at the first failure; the returned error carries `code: 'ATA9000'` and no enrichment.
