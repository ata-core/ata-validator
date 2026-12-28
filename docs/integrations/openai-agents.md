# OpenAI Agents SDK

`@openai/agents` takes a tool's `parameters` as a zod object, a Standard Schema or a plain JSON Schema. A plain JSON Schema is sent to the model and the arguments that come back are parsed as JSON and not checked against it. A `Validator` is a Standard Schema, so passing one in place of the plain object adds the check.

## Install

```bash
npm install ata-validator @openai/agents
```

## Tool input

```ts
import { Agent, tool } from '@openai/agents'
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

const weather = tool({
  name: 'weather',
  description: 'forecast for a city',
  parameters: weatherInput,
  execute: async (input) => forecast(input),
})

export const agent = new Agent({ name: 'travel', instructions: '...', tools: [weather] })
```

The input of `execute` is typed from the schema, `{ city: string; days: number }` here, with no type written by hand.

When the model calls the tool with `{ "city": "Oslo", "days": 0 }`:

| `parameters` | `execute` |
|---|---|
| the plain JSON Schema | runs with `days: 0` |
| the `Validator` | does not run |

The schema the model receives is the one you wrote. The SDK sends it in strict mode, where every property is required, so it rewrites an optional property as one that may be `null` and takes the `null` out again before the check. A schema whose `days` is optional accepts `{ "city": "Oslo", "days": null }` from the model and `execute` gets `{ city: 'Oslo' }`.

## Structured output

```ts
const agent = new Agent({ name: 'travel', instructions: '...', outputType: weatherInput })
```

A final answer of `{ "city": "Oslo", "days": 0 }` throws `ModelBehaviorError`. With the same schema given as a plain `json_schema` output type it is returned as `finalOutput`.

## Limitations

- `strict: false` is refused by the SDK for a Standard Schema (`Strict mode is required for Standard Schema parameters`), so a tool with a `Validator` is always strict.
- The model is not told which field was wrong. The SDK answers a rejected call with `An error occurred while running the tool.`, and an `errorFunction` receives `Invalid JSON input for tool`, not ata's message.
- With `run(agent, input, { stream: true })` the results are the same: a call that breaks the schema does not reach `execute`, and a final output that breaks it throws `ModelBehaviorError`. The text deltas of that output are delivered before the error, so a consumer that shows them has shown the whole unchecked text.
- Handoffs and guardrails were not checked.

Checked with `@openai/agents` 0.25.0 and ata-validator 2.0.0-rc.7, also under `node --disallow-code-generation-from-strings`, on a model object written for the test, streaming included. No provider was called.
