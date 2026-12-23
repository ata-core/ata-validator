# ata-validator

JSON Schema validation where the TypeScript type comes from the schema, or the schema from the type. Write the schema once and `validate` narrows to it; write the type once and the bundler plugin writes its schema in at build time. The compiled and interpreted engines answer identically, at 100% of the official suite in both modes, across Draft 2020-12, 2019-09, drafts 7, 6 and 4 and the [JSON Schema v1 dialect](https://github.com/ata-core/ata-validator/blob/master/docs/supported-keywords.md#dialects), and `ata build` emits a standalone module that imports nothing, with its `.d.mts` beside it.

[![npm](https://img.shields.io/npm/v/ata-validator)](https://www.npmjs.com/package/ata-validator)
[![License](https://img.shields.io/npm/l/ata-validator)](https://github.com/ata-core/ata-validator/blob/master/LICENSE)
[![OpenSSF Scorecard](https://api.scorecard.dev/projects/github.com/ata-core/ata-validator/badge)](https://scorecard.dev/viewer/?uri=github.com/ata-core/ata-validator)
[![OpenSSF Best Practices](https://www.bestpractices.dev/projects/15196/badge)](https://www.bestpractices.dev/projects/15196)
[![Socket Badge](https://badge.socket.dev/npm/package/ata-validator)](https://socket.dev/npm/package/ata-validator)

1.0 is a stability commitment: see [docs/STABILITY.md](https://github.com/ata-core/ata-validator/blob/master/docs/STABILITY.md) for the semver, deprecation, and error-code guarantees.

## The type and the schema

One source of truth, in either direction. A schema written with `defineSchema` carries its
type: `validate` narrows `data` to it, and `Infer` pulls the type out for a signature.

```ts
import { defineSchema, Validator, type Infer } from 'ata-validator'

const User = defineSchema({
  type: 'object',
  properties: {
    id: { type: 'integer', minimum: 1 },
    email: { type: 'string', format: 'email' },
    role: { enum: ['admin', 'user'] },
  },
  required: ['id', 'email'],
})

const users = new Validator(User)
const r = users.validate(JSON.parse(body))
if (r.valid) {
  r.data.id    // number
  r.data.role  // 'admin' | 'user' | undefined
  r.data.name  // a type error: the schema has no name
}

type User = Infer<typeof User>
```

Or start from the type. `schemaOf<T>()` has no run-time form; the bundler plugin reads `T`
with the TypeScript checker and writes its JSON Schema in place of the call, with the JSDoc
tags carrying what a type cannot say, and the `new Validator(...)` then compiles away like any
static schema.

```ts
import { Validator, schemaOf } from 'ata-validator'

interface Account {
  /** @minimum 1 */
  id: number
  /** @format email */
  email: string
  role?: 'admin' | 'user'
}

const accounts = new Validator(schemaOf<Account>())
```

`ata build` writes a `.d.mts` next to every compiled module, with the inferred type and an
`isValid` predicate on it, so a module that imports nothing still narrows. The chainable
builder in `ata-validator/t`, `Infer` on `anyOf`, `allOf`, tuples and recursive `$ref`, and
the async `t.refine` are in [Type-safe schemas](https://github.com/ata-core/ata-validator/blob/master/docs/type-safe-schemas.md); the plugin's type reading
is in [its README](https://github.com/ata-core/unplugin-ata#a-schema-from-a-typescript-type-schemaofuser).

## Quick start

```bash
npm install --save-dev ata-validator
npx ata build 'schemas/*.json' --out-dir src/generated
```

In your code:

```ts
import { validate, isValid, type User } from './generated/user.compiled.mjs'

if (isValid(req.body)) {
  const user: User = req.body
  // ...
}
```

The `.compiled.mjs` modules are self-contained: zero runtime dependency on ata-validator, fully tree-shakeable, with TypeScript types emitted alongside.

Code already written with `new Validator(schema)` gets the same result from the bundler plugin, without changes: see [In the browser](#in-the-browser).

`ata build` is for schemas you know at build time. If your schemas are user-supplied at runtime (form builders, no-code platforms, dynamic API ingestion), use the runtime API:

```js
import { Validator } from 'ata-validator'

const v = new Validator(schema)
const result = v.validate(data)
```

### What the package installs

- The `ata-validator` package is pure JavaScript and from 2.0 installs no binary. The native engine is an opt-in, the package `@ata-validator/native` of the same version: it reads JSON bytes with simdjson for the buffer and batch APIs and for `validateJSON()` and `isValidJSON()` on text of 8 KB or more, and `validate()` never needs it.
- On Node, `ata-validator` stays the 1.x Validator, which compiles each schema to JavaScript. The 2.0 Validator is `ata-validator/v2` on every platform, Node included.
- In a browser, Workers or Vercel Edge bundle, `ata-validator` is the 2.0 Validator, which generates no code. It checks what Node checks and gives the errors Node gives, with nothing to register ([two exceptions](https://github.com/ata-core/ata-validator/blob/master/docs/migration-2.0.md#why)), in 43,581 B gzipped (58,843 B on 1.66.0). `ata-validator/v2` is the same Validator with nothing registered, 6,002 B: what only some schemas need is a piece added with `Validator.use()`, and a schema that needs one that is missing is refused by name on its first call.
- Where `new Function` is refused altogether, on Cloudflare Workers, Deno Deploy or under a strict Content-Security-Policy, ata drops to the interpreted engine and scores the same on the official suite. No flags, and on Workers no `nodejs_compat` either.
- On Deno the same package is `npm:ata-validator` or `jsr:@ata/validator`.

The details of each are in [installs, entries and engines](https://github.com/ata-core/ata-validator/blob/master/docs/installs-and-entries.md). What changes for code written for 1.x is in [the 2.0 migration guide](https://github.com/ata-core/ata-validator/blob/master/docs/migration-2.0.md).

## In the browser

Add the bundler plugin. [`@ata-project/unplugin`](https://github.com/ata-core/unplugin-ata) compiles each `new Validator(schema)` whose schema it can read at build time, so the page carries that schema's checks and not the compiler. Your code does not change, and the answers, the errors and, under `useDefaults: true`, the filled defaults are the same.

```js
// vite.config.js
import ata from '@ata-project/unplugin/vite'

export default { plugins: [ata()] }
```

```js
// next.config.mjs, for Turbopack (the default since Next.js 16) and webpack
import withAta from '@ata-project/unplugin/next'

export default withAta({ /* your config */ })
```

Webpack, Rspack, Rollup, Rolldown, esbuild and Bun take the same plugin; see its [setup](https://github.com/ata-core/unplugin-ata#setup).

An order form with six fields, an email format, a pattern and a default, its errors read on submit:

| | gzipped | ready, phone profile | first submit |
|---|---|---|---|
| without the plugin (code split) | 55.3 KB | 779 ms | 13.9 ms |
| with the plugin | 4.5 KB | 372 ms | 1.6 ms |

Both rows were measured on ata-validator 1.63.0, whose browser entry was the 1.x one. The sizes are an esbuild build, minified, gzip level 9. The times are Chrome with Lighthouse's mobile throttling (CPU 4x slower, 1.6 Mbps, 150 ms round trip), the files served gzipped, medians of 11 runs; the submit is made as soon as the page has loaded, before the runtime warms itself up in idle time, so a later submit on the runtime takes less than that.

Pages that write their schemas in zod, valibot or TypeBox, OpenAPI documents, and schemas that arrive at run time as a plan are in [the browser guide](https://github.com/ata-core/ata-validator/blob/master/docs/browser.md), with what a page's validators add to its first load.

## Security

- The default turns a schema into JavaScript source, which is the right trade for a schema you wrote. For a schema that arrives at runtime from a plugin or a tenant, `engine: 'interpreter'` validates without ever executing anything derived from it.
- A `pattern` that ata cannot show to run in linear time runs on the platform RegExp by default, which can backtrack. `patternFallback: 'reject'` refuses it instead. Both options are described under [Options](https://github.com/ata-core/ata-validator/blob/master/docs/usage.md#options).
- [SECURITY.md](https://github.com/ata-core/ata-validator/blob/master/SECURITY.md) is where vulnerabilities go. Not the issue tracker.

## Limitations

- Remote `$ref` over the network is not fetched. Register cross-schema refs with `schemas: [...]` or `addSchema()`.
- `contentEncoding`, `contentMediaType` and `contentSchema` are annotation-only, as the spec permits, and are not validated.
- `format` is asserted by default rather than treated as an annotation. Pass `assertFormat: false` for the specification behavior.
- A `default` is filled in only under `useDefaults: true`.
- The 1.x Validator does not refuse a schema whose meta-schema requires a vocabulary ata does not recognise, which the specification says an implementation must do.
- Draft-03 and earlier are not supported.

The whole list, and the official suite's results per dialect, are under [Known limitations](https://github.com/ata-core/ata-validator/blob/master/docs/supported-keywords.md#known-limitations).

## Documentation

| Guide | What is in it |
|---|---|
| [Installs, entries and engines](https://github.com/ata-core/ata-validator/blob/master/docs/installs-and-entries.md) | the native engine, the browser and Workers entry, `ata-validator/v2`, Deno, running without code generation |
| [Usage](https://github.com/ata-core/ata-validator/blob/master/docs/usage.md) | the runtime API on Node, cross-schema `$ref`, options, Standard Schema, Fastify, C++, custom keywords |
| [Type-safe schemas](https://github.com/ata-core/ata-validator/blob/master/docs/type-safe-schemas.md) | `Infer`, the `ata-validator/t` builder, async refinement |
| [The ata CLI](https://github.com/ata-core/ata-validator/blob/master/docs/build-cli.md) | `ata compile`, `ata build`, `ata verify`, `ata diff` |
| [Compiled or runtime](https://github.com/ata-core/ata-validator/blob/master/docs/choosing-a-path.md) | which path fits where, moving from the default validator |
| [In the browser](https://github.com/ata-core/ata-validator/blob/master/docs/browser.md) | the bundler plugin, page sizes, plans |
| [Error messages](https://github.com/ata-core/ata-validator/blob/master/docs/error-messages.md) | renderers, `errorMessage`, error shape; the codes are in the [registry](https://github.com/ata-core/ata-validator/blob/master/docs/error-codes.md) |
| [Streaming](https://github.com/ata-core/ata-validator/blob/master/docs/streaming.md) | validation as the body arrives |
| [Framework integrations](https://github.com/ata-core/ata-validator/blob/master/docs/framework-integrations.md) | plugins and recipes |
| [Supported keywords](https://github.com/ata-core/ata-validator/blob/master/docs/supported-keywords.md) | keywords, dialects, formats, known limitations |
| [Schemas and models](https://github.com/ata-core/ata-validator/blob/master/docs/schemas-and-models.md) | structured output and retry messages |
| [Bun, compiled ahead of time](https://github.com/ata-core/ata-validator/blob/master/docs/bun-aot.md) | `--target bun` |
| [Measurements](https://github.com/ata-core/ata-validator/blob/master/docs/measurements.md) | public harnesses, side by side, why AOT |
| [Who uses ata](https://github.com/ata-core/ata-validator/blob/master/docs/users.md) | projects whose code depends on ata |
| [Building from source](https://github.com/ata-core/ata-validator/blob/master/docs/building-from-source.md) | for contributors |
| [API reference](https://github.com/ata-core/ata-validator/blob/master/docs/API.md) | the methods and options, one by one |

## Project

- [CHANGELOG.md](https://github.com/ata-core/ata-validator/blob/master/CHANGELOG.md) records every release. It is kept in the
  repository and not shipped in the npm package, where its history had grown to
  about 13% of the install.
- [CONTRIBUTING.md](https://github.com/ata-core/ata-validator/blob/master/CONTRIBUTING.md) explains how to build the project and what a
  pull request needs before it can be merged.
- [GOVERNANCE.md](https://github.com/ata-core/ata-validator/blob/master/GOVERNANCE.md) says who decides what, which changes the project
  will not accept and why, how releases are cut, and how someone becomes a
  maintainer. It states the bus factor plainly rather than leaving you to find
  it out.
- [SECURITY.md](https://github.com/ata-core/ata-validator/blob/master/SECURITY.md) is where vulnerabilities go. Not the issue tracker.
- [CODE_OF_CONDUCT.md](https://github.com/ata-core/ata-validator/blob/master/CODE_OF_CONDUCT.md) applies everywhere the project is
  discussed.

## License

MIT

## Contributors

[@mertcanaltin](https://github.com/mertcanaltin) &middot;
[@SukeshP1995](https://github.com/SukeshP1995) &middot;
[@lemire](https://github.com/lemire) &middot;
[@armagandalkiran](https://github.com/armagandalkiran) &middot;
[@pnodet](https://github.com/pnodet)

Missing from this list after landing a patch? Send a pull request.
