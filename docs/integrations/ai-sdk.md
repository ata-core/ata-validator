# Vercel AI SDK

`jsonSchema(schema)` from `ai` sends your JSON Schema to the model. It does not check what the model sends back unless you pass a `validate` function. Without one, a tool's `execute` runs with arguments that break the schema, and a structured output that breaks it is returned as if it matched.

This page plugs a `Validator` in as that function.

## Install

```bash
npm install ata-validator ai
```

## The helper

```ts
import { jsonSchema } from 'ai'
import { Validator } from 'ata-validator'

export function ataSchema<T = unknown>(schema: object) {
  const validator = new Validator(schema)
  return jsonSchema<T>(schema, {
    validate(value) {
      const result = validator.validate(value)
      if (result.valid) return { success: true, value: value as T }
      const text = result.errors.map((e) => `${e.instancePath || '/'} ${e.message}`).join('; ')
      return { success: false, error: new Error(text) }
    },
  })
}
```

The schema object goes to the provider unchanged. `T` is the type you say the value has; it is not inferred from the schema here. See [type-safe-schemas.md](../type-safe-schemas.md) for inferring it.

## Tool input

```ts
import { generateText, tool } from 'ai'

type Weather = { city: string; days?: number }

const weatherInput = ataSchema<Weather>({
  type: 'object',
  properties: {
    city: { type: 'string' },
    days: { type: 'integer', minimum: 1 },
  },
  required: ['city'],
  additionalProperties: false,
})

const weather = tool({
  description: 'forecast for a city',
  inputSchema: weatherInput,
  execute: async ({ city, days }) => forecast(city, days ?? 1),
})
```

When the model calls the tool with `{ "days": 0 }`:

| | `jsonSchema(schema)` | `ataSchema(schema)` |
|---|---|---|
| `execute` | runs with `{ days: 0 }` | does not run |
| the step | a tool result | the call is marked invalid and a tool error carries the message |

The message is `/days must be >= 1; / must have required property 'city'`.

## Structured output

```ts
import { generateText, Output } from 'ai'

const { output } = await generateText({
  model,
  prompt: 'Where and for how long?',
  output: Output.object({ schema: weatherInput }),
})
```

With `jsonSchema(schema)` a reply of `{ "days": 0 }` comes back as `output`. With `ataSchema(schema)` the call throws `AI_NoObjectGeneratedError`, and its cause holds the same message. A reply of `{ "city": "Oslo", "days": 3 }` is returned as it is in both.

## Passing a `Validator` directly

The SDK also accepts a Standard Schema, and a `Validator` is one. The SDK then asks it for a draft-07 JSON Schema to send to the model. ata does not convert between dialects, so this works only for a schema that declares draft-07:

```ts
const schema = new Validator({
  $schema: 'http://json-schema.org/draft-07/schema#',
  type: 'object',
  properties: { city: { type: 'string' } },
  required: ['city'],
})
tool({ description: 'forecast for a city', inputSchema: schema, execute })
```

A schema with no `$schema` is read as 2020-12, and the SDK's request for it throws `ata-validator cannot provide a draft-2020-12 schema as draft-07; it does not convert between dialects`. The helper above has no such limit, because it hands the SDK the schema object itself.

## Where code generation is blocked

On Cloudflare Workers, Vercel Edge or a page with a strict CSP the same helper gives the same answers. The examples on this page were also run under `node --disallow-code-generation-from-strings`.

## Limitations

- The value is checked, not changed. Filling defaults or coercing types through this helper was not tried.
- A provider's strict mode accepts a subset of JSON Schema, and the subset differs by provider. The helper does not rewrite the schema for a provider. A keyword outside a provider's subset is still checked here on the way back.
- While streaming, the check runs on the finished value only. With `streamText` a tool call that breaks the schema does not reach `execute`, and with `Output.object` the `output` promise rejects with `AI_NoObjectGeneratedError`. `partialOutputStream` still yields every partial object unchecked, the complete one that breaks the schema included: `{ "city": "Oslo", "days": 0 }` arrives as a partial before `output` rejects. Read `output`, not the last partial, when the value has to match.

Checked with ai 7.1.21 and ata-validator 2.0.0-rc.7, with the SDK's mock model, streaming included. No provider was called.
