# Installs, entries and engines

## Quick start

```bash
npm install --save-dev ata-validator
npx ata build 'schemas/*.json' --out-dir src/generated
```

The `ata-validator` package is pure JavaScript and from 2.0 installs no binary. The native engine is an opt-in: it reads JSON bytes with simdjson for the buffer and batch APIs listed below and for `validateJSON()` and `isValidJSON()` on text of 8 KB or more, and `validate()` never needs it. To add it, install the package of the same version as `ata-validator` beside it:

```bash
npm install @ata-validator/native
```

It pulls in the prebuilt engine for the platform it is installed on. Seven targets are built: macOS on arm64 and x64, Linux on x64 and arm64 against both glibc (2.17 or later, below the 2.28 Node itself needs) and musl, and Windows on x64. A platform without a prebuild still installs and validates, on the pure-JS engine. An installed engine is turned off at runtime with `ATA_NO_NATIVE=1`. Typical schemas compile to specialized JS; shapes the compiler cannot represent (some `$dynamicRef`, cyclic `$ref`, unusual keyword interactions) fall back to an interpreted engine, so every schema validates in every environment. The pure-JS setup scores the same on the official suite as the native one, 1402 of 1402 Draft 2020-12 cases. The buffer and parallel APIs (`isValid` on raw buffers, `isValidPrepadded`, `isValidNDJSON`, `isValidParallel`, `countValid`, `batchIsValid`, `validateAndParse`) work without the addon too, answering through the same checks as `isValidJSON()`, slower than the addon: 177 ns against 92 for a small document on Node 25. In a browser, which has no `Buffer`, they throw and name the methods to use instead.

From 2.0, a browser bundle and a Workers or Vercel Edge bundle get another Validator than Node
does. The `browser`, `workerd` and `edge-light` export conditions all resolve to the 2.0 browser
entry, which exports `Validator` and `defineSchema` and generates no code. For a page or a Worker whose only
import is `import { Validator } from 'ata-validator'` (esbuild, minified, gzip level 9) the
bundle is 28,467 B, the same bytes with esbuild's browser platform, with wrangler's defaults and
with esbuild's neutral platform. On 1.66.0 the browser first load was 58,843 B and a Workers
bundle 68,579 B. It answers every keyword, `useDefaults` and the thirteen formats schemas
name most, and its errors have six fields (`keyword`, `instancePath`, `schemaPath`, `params`,
`message`, `code`). The rich error fields, `verbose`, `coerceTypes`, `removeAdditional`, the
`errorMessage` keyword, meta-schema references and the rarer formats are pieces the page registers
([what each adds](migration-2.0.md#why)); with them registered `validate()` gives the errors Node
gives, field for field. A schema that declares a meta-schema with `$vocabulary` is refused by name. A `default` is an annotation, there and on Node: it is filled in only under
`useDefaults: true`.

`ata-validator/v2` is the same Validator with nothing registered: 6,170 B for the same page. What
only some schemas need is a piece the page registers, `formats`, `uri`, `pattern`, `patterns`,
`uniqueItems`, `defaults`, `draft7`, `metaschemas`, `richErrors` and others, or that
`load(schema)` of `ata-validator/v2/load` fetches for a schema that arrives at run time:

```js
import { Validator } from 'ata-validator/v2'
import { formats } from 'ata-validator/features/formats'
Validator.use(formats)
```

The [build plugin](browser.md#in-the-browser) does this for the files it can read whole, so a page
built with it keeps the smaller size with `import { Validator } from 'ata-validator'` in the
source. On `ata-validator/v2` an error has five fields (`keyword`, `instancePath`, `schemaPath`,
`params`, `message`) until `richErrors` is registered.

Something a validator needs that is not registered is refused by name, with an error that
starts with `ata2:`, never answered without it. The 1.x Validator, with `validate()`,
`compile()`, custom keywords and every other name, is `ata-validator/v1` under every condition.
What changes for code written for 1.x is in [docs/migration-2.0.md](migration-2.0.md).

On Node, `ata-validator` stays the 1.x Validator, which compiles each schema to JavaScript. The
2.0 Validator is `ata-validator/v2` on every platform, Node included. With 200 generated schemas
a server bundle is 209.8 kB with `ata-validator` and 20.6 kB with `ata-validator/v2` and the
pieces those schemas need (esbuild, gzip level 9), and building the 200 validators takes less
than half the time, or an eighth once each has rejected a document. A hot check on the 2.0 Validator
is slower: about four times across many validators called in turn, more for one validator in a
loop. The table, with start, hot and heap for each entry, is in
[docs/server-bundles.md](server-bundles.md).

In a browser, compile with the bundler plugin: see [In the browser](browser.md#in-the-browser).

On Deno the same package is `npm:ata-validator` or `jsr:@ata/validator`; the JSR package
re-exports the npm one at the same version, and CI runs the official suite under Deno. The
details, and what Deno Deploy's refusal of dynamic code means for it, are in
[docs/edge-runtimes.md](edge-runtimes.md).

Those four agree with `validate()` on all 3807 cases of the Draft 2020-12, draft-07 and v1 suites, the three dialects the buffer-path differential runs. The native walker behind them does not handle every shape (`contains`, `unevaluatedProperties`, `patternProperties`, tuple `items`, cross-document `$ref`, a few formats), so for schemas using one of those the buffer APIs parse the bytes and answer through `validate()`; the list is in `lib/buffer-gate.js`. Typical request schemas stay on the zero-copy path. `npm test` holds the disagreement count at zero.

Where `new Function` is refused altogether, on Cloudflare Workers, Deno Deploy or under a strict Content-Security-Policy, ata drops to the interpreted engine and scores the same 1402 of 1402 with code generation blocked. No flags, and on Workers no `nodejs_compat` either. See [docs/edge-runtimes.md](edge-runtimes.md). Where generated code runs but slowly, as in an ahead-of-time compiled Bun executable, a module from `ata build` is plain JavaScript that imports nothing and calls no `new Function`: on Bun 1.4.0, import plus a first validation takes 0.66 ms with such a module against 10.70 ms with the runtime compiler (medians of 21 runs). [docs/proof-no-code-generation.md](proof-no-code-generation.md) runs one schema in five of these places, Workers and a CSP page included, and shows the same answers from each.

Node has a switch for exactly that environment, so this takes thirty seconds to check for yourself, on ata or on whatever you use today:

```bash
node --disallow-code-generation-from-strings -e "
  const { Validator } = require('ata-validator')
  const v = new Validator({ type: 'object', properties: { id: { type: 'integer' } }, required: ['id'] })
  console.log(v.validate({ id: 1 }).valid, v.validate({ id: 'x' }).valid)
"
```

A validator that reaches its speed by generating source and calling `new Function` cannot run under that flag at all, which is the same reason it cannot run on a Worker. That is a deliberate trade rather than an oversight, and it is worth knowing which side of it your validator is on before you deploy to an edge runtime.

In your code:

```ts
import { validate, isValid, type User } from './generated/user.compiled.mjs'

if (isValid(req.body)) {
  const user: User = req.body
  // ...
}
```

The `.compiled.mjs` modules are self-contained: zero runtime dependency on ata-validator, fully tree-shakeable, with TypeScript types emitted alongside.

Code already written with `new Validator(schema)` gets the same result from the bundler plugin, without changes: [`@ata-project/unplugin`](https://github.com/ata-core/unplugin-ata) replaces each call whose schema is known at build time with a compiled validator that answers the same, and the runtime leaves the bundle. The sizes are in [In the browser](browser.md#in-the-browser). Schemas that arrive at runtime keep the runtime, which is the right tool for them.
