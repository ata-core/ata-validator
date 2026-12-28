# Anthropic SDK

`betaTool` and `betaJSONSchemaOutputFormat` from `@anthropic-ai/sdk` take a JSON Schema, send it, and do not check what comes back against it: the tool's `run` gets the model's input as it is, and a structured output is parsed as JSON only. The SDK's Standard Schema helpers do check, and a `Validator` is a Standard Schema.

## Install

```bash
npm install ata-validator @anthropic-ai/sdk
```

## Tool input

```ts
import Anthropic from '@anthropic-ai/sdk'
import { betaStandardSchemaTool } from '@anthropic-ai/sdk/helpers/beta/standard-schema'
import { Validator } from 'ata-validator'

const weatherInput = new Validator({
  type: 'object',
  properties: {
    city: { type: 'string' },
    days: { type: 'integer', minimum: 1 },
  },
  required: ['city', 'days'],
  additionalProperties: false,
})

const weather = betaStandardSchemaTool({
  name: 'weather',
  description: 'forecast for a city',
  inputSchema: weatherInput,
  run: async (input) => forecast(input),
})

const client = new Anthropic()
await client.beta.messages.toolRunner({
  model: 'claude-opus-5-6',
  max_tokens: 1024,
  messages: [{ role: 'user', content: 'Three days in Oslo?' }],
  tools: [weather],
})
```

The input of `run` is typed from the schema, with no type written by hand. The `input_schema` sent is the schema you wrote. When the model calls the tool with `{ "city": "Oslo", "days": 0 }`:

| helper | `run` | what the model gets back |
|---|---|---|
| `betaTool` with the JSON Schema | runs with `days: 0` | the tool's result |
| `betaStandardSchemaTool` with the `Validator` | does not run | a `tool_result` with `is_error: true` and `Schema validation failed with 1 issue(s): - days: must be >= 1` |

## Structured output

```ts
import { betaStandardSchemaOutputFormat } from '@anthropic-ai/sdk/helpers/beta/standard-schema'

const message = await client.beta.messages.parse({
  model: 'claude-opus-5-6',
  max_tokens: 1024,
  messages: [{ role: 'user', content: 'Where and for how long?' }],
  output_config: { format: betaStandardSchemaOutputFormat(weatherInput) },
})
message.parsed_output
```

For an output format the SDK rewrites the schema before it sends it. `minimum: 1` leaves the schema and becomes the text `{minimum: 1}` in the property's `description`, so the API does not enforce it. With `betaJSONSchemaOutputFormat` a reply of `{ "city": "Oslo", "days": 0 }` is returned as `parsed_output`. With the `Validator` the call throws `AnthropicError` with `days: must be >= 1`, because the check runs on the schema as you wrote it.

## Limitations

- The check must be synchronous, which a `Validator` is.
- With `toolRunner({ stream: true })`, with and without `runToolsEagerly`, the results are the same: `run` is not called and the model gets the `tool_result` with `is_error: true`. With `client.beta.messages.stream(...)`, `finalMessage()` throws `AnthropicError` for an output that breaks the schema. The text and input deltas are delivered before that, unchecked.
- The SDK's Zod helpers were not checked.

Checked with `@anthropic-ai/sdk` 1.25.0 and ata-validator 2.0.0-rc.7, also under `node --disallow-code-generation-from-strings`, on a `fetch` that returns fixed messages, and for streaming a fixed event stream. No request left the machine.
