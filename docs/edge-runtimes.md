# Edge runtimes and strict CSP

Most JSON Schema validators compile a schema by generating JavaScript source and
handing it to `new Function`. Several runtimes refuse that:

- Cloudflare Workers, and `workerd` wherever it is run (Cloudflare has made
  self-hosting it a supported way to run Workers, and the Deno team joined
  Cloudflare in October 2026 to take that further)
- Deno Deploy, until it closes: Cloudflare is moving its customers to Workers
  over the six months from that announcement
- Browser pages served under a Content-Security-Policy without `unsafe-eval`
- Various embedded and mobile JavaScript runtimes

ata detects that code generation is unavailable and validates by walking the
schema directly instead. Nothing to configure and no separate build for it.

Every figure on this page was measured on `wrangler dev`, which runs the same
`workerd` that Cloudflare runs in production, using ata 1.5.0. Checked again
on 2026-10-09 with ata 1.48.0 and wrangler 4.149: the
[Hono starter](https://github.com/ata-core/hono-ata-starter), a compiled
schema behind a route, answers a valid body with 201 and an invalid one with
400 and the error list through `workerd` at 0.85 ms a request on a laptop,
with no compatibility flag.

An MCP server is the same shape with a different caller: the
[MCP starter](https://github.com/ata-core/mcp-ata-workers-starter) compiles
each tool's `inputSchema` and serves it through `@ata-project/mcp/aot`, so
the Worker carries no validator engine and a wrong tool call comes back to the
model naming the field, what was expected and what arrived. Through `workerd`
a validated `tools/call` answers in 1.34 ms at the median.

## Cloudflare Workers

No compatibility flags. `nodejs_compat` is **not** required.

```jsonc
// wrangler.jsonc
{
  "name": "my-worker",
  "main": "src/index.js",
  "compatibility_date": "2026-08-01"
}
```

```js
// src/index.js
import { Validator } from 'ata-validator'
import { formats } from 'ata-validator/features/formats'

// The email format is a check of the formats piece, which a Worker registers.
Validator.use(formats)

const v = new Validator({
  type: 'object',
  properties: {
    id: { type: 'integer', minimum: 1 },
    email: { type: 'string', format: 'email' },
  },
  required: ['id', 'email'],
})

export default {
  async fetch(request) {
    let body
    try {
      body = await request.json()
    } catch {
      return Response.json({ error: 'invalid json' }, { status: 400 })
    }

    const result = v.validate(body)
    return Response.json(result, { status: result.valid ? 200 : 400 })
  },
}
```

An invalid payload comes back with the same errors you get anywhere else:

```json
{
  "valid": false,
  "errors": [
    {
      "code": "ATA2003",
      "keyword": "minimum",
      "instancePath": "/id",
      "message": "must be >= 1",
      "docUrl": "https://ata-validator.com/e/ATA2003"
    }
  ]
}
```

A Worker that validates against schemas it receives at runtime, such as an MCP
host checking tool arguments against a remote server's schemas, can keep
patterns the linear-time regex engine cannot run off the platform RegExp with
the `patternFallback` option (see docs/API.md). The 2.0 entry a Worker gets
leaves the option out of the bundle, and refuses it with
`ata2: option patternFallback`, until the Worker registers its piece once,
with the two that run patterns:

```js
import { Validator } from 'ata-validator'
import { pattern } from 'ata-validator/features/pattern'
import { patterns } from 'ata-validator/features/patterns'
import { patternFallback } from 'ata-validator/features/patternFallback'
Validator.use(pattern, patterns, patternFallback)

const v = new Validator(remoteSchema, { patternFallback: 'reject' })
```

The schema is scanned at the validator's first call or `addSchema()`, which
throws for a pattern that could backtrack, naming it and its place; the
constructor does not. The three pieces add 8,387 B to the bundle, 4,224 B of
it for `patternFallback`. Without `patterns`, a pattern that is not plainly
linear is refused by that piece's name, and is never run on the RegExp. A
remote schema can need other pieces as well: `load(remoteSchema, {
patternFallback: 'reject' })` of `ata-validator/load` registers those a schema
names.

## Compile schemas ahead of time

The example above ships the whole library so it can compile the schema when the
Worker starts. If the schemas are known at build time, compile them then instead.
The output is a module that imports nothing at all, so none of the library
reaches the bundle.

```
npx ata build 'schemas/*.json' --out-dir src/schemas --format esm
```

```
schemas/user.json -> src/schemas/user.compiled.mjs (8,186 bytes)
```

```js
// src/index.js
import { validate } from './schemas/user.compiled.mjs'

export default {
  async fetch(request) {
    const result = validate(await request.json())
    return Response.json(result, { status: result.valid ? 200 : 400 })
  },
}
```

A compiled module exports `validate` and `isValid` as named exports. Its default
export is an object holding both, not a function, so `import validate from` will
not work.

What that costs, same schema, same Worker, measured with
`wrangler deploy --dry-run` (wrangler 4.69.0, which does not minify by default):

| | upload | gzip |
|---|---|---|
| runtime API | 34.71 KiB | 10.99 KiB |
| compiled ahead of time | 9.24 KiB | 2.37 KiB |

Add `--abort-early` if you only need a valid/invalid answer; it drops the error
detail and shrinks the module further.

Worth doing when the schemas are static. The runtime API is the better choice
when schemas arrive at runtime, for instance from a database or a tenant
configuration.

## Without the code generator

Cloudflare Workers and Vercel Edge refuse `new Function`. When a bundler
builds for one of them it says so through an export condition (`workerd`,
`edge-light`), and from 2.0 `ata-validator` then resolves to the same entry a
browser bundle gets: a Validator with one engine that generates no code. A
Workers bundle whose only import is `import { Validator } from 'ata-validator'`
(minified, gzip level 9) is 6,003 B on 2.0.0-rc.2, the same bytes built with
wrangler's defaults (esbuild with the platform unset) and with esbuild's
neutral platform. On 1.66.0 the neutral build was 68,579 B.

That bundle is the engine alone. A Worker registers the pieces its schemas
need, each from `ata-validator/features/<name>` with `Validator.use()`:
`formats`, `uri`, `pattern`, `patterns`, `uniqueItems`, `metaschemas`, and
`defaults` with `draft7` for `useDefaults: true`. A schema that needs one that is not
registered is refused on its first call, and the refusal names the import
line to add. A `default` in a schema is an annotation there: it is filled in
only under `useDefaults: true`, as on Node. With all of them but the meta-schemas the bundle is
22,544 B. `load()` of `ata-validator/load` fetches pieces for a schema where
the bundler splits chunks; a Worker is one file, so there it puts every piece
in the bundle, and registering what the schemas need is the smaller build.

That bundle has no IDNA2008. A schema that asserts `idn-hostname` or
`idn-email` is refused with `ata2: format idn-hostname, import
'ata-validator/idna'` until the Worker imports `ata-validator/idna`
(25,167 B with it), and without the import a `hostname` with an `xn--` label
is rejected. 1.x Workers checked these names with no setup; see
[migration-2.0.md](migration-2.0.md).

A Worker that keeps many validators for a long time can take the Validator
with the verdict core as a second engine instead,
`import { Validator } from 'ata-validator/v2/verdict-core'`: 45,529 B,
several times faster on passing values once warm and about a sixth of the
memory per schema, for a slower start. [v2-edge.md](v2-edge.md) has the
measurements.

The entry exports `Validator` and `defineSchema`. Its errors have five fields until the
Worker registers `richErrors` (11,780 B more), and `verbose`,
`coerceTypes`, `removeAdditional`, the `errorMessage` keyword and
meta-schema references are features registered the same way; anything
missing is refused by name. The list, and what to change in code written for
1.x, is in [migration-2.0.md](migration-2.0.md). Modules from `ata build`
load through `ata-validator/compiled` as before. The 1.x edge entry, with
`Validator.fromStandalone` and the other names, is `ata-validator/v1`.

A page with a Content-Security-Policy that blocks `unsafe-eval`, or a
browser extension under Manifest V3, needs nothing either. The 2.0 browser
entry generates no code unless the page registers the `codegen` feature,
which checks whether generated code can run before it loads the generator.
The same `import { Validator } from 'ata-validator'` works.

## Deno and Deno Deploy

Same code, from npm or from JSR:

```ts
import { Validator } from 'npm:ata-validator'
// or
import { Validator } from 'jsr:@ata/validator'
```

Deno Deploy is closing: the Deno team joined Cloudflare in October 2026 and
its customers move to Workers, where the section above applies as it is. The
Deno runtime itself is maintained for a year more and open source after that;
the package keeps working there, and JSR stays, now on Cloudflare's
infrastructure.

The JSR package re-exports the npm package of the same version, so the two are
the same engine. CI runs the package under Deno on every change: the official
suite in its six dialects (1402, 1372, 1036, 942, 723 and 1369 cases, all passing), the
suite with `eval` and `new Function` blocked, and a smoke test that refuses
dynamic code the way Deno Deploy does and checks that the interpreted engine
answers. On Deno Deploy itself nothing was timed, and with its closing nothing
will be; the guarantee is the eval-free one above, which these tests cover.

Two things a Deno user meets on a release day: Deno's minimum dependency age
refuses an npm version younger than 24 hours unless `--min-dep-age` or
`minimumDependencyAge` in `deno.json` says otherwise, and the JSR version
appears a few minutes after the npm one, since it waits for it.

## Browsers under a strict CSP

A policy without `unsafe-eval` is enough:

```
Content-Security-Policy: default-src 'self'; script-src 'self'
```

Bundlers pick up the browser build through the `exports` field without
configuration. As with Deno, this follows from the eval-free guarantee rather
than from a measurement in a browser under a real CSP header.

## What is guaranteed, and how it is checked

Working eval-free is a tested property rather than something the architecture
happens to allow. `tests/test_no_eval.js` blocks `eval` and `new Function`
before ata is loaded and runs the entire official test suite through it. It runs
as part of `npm test`, and the run fails if the result drops.

With code generation blocked, ata passes **1402 of 1402** cases on Draft 2020-12,
**1372 of 1372** on Draft 2019-09, **1036 of 1036** on Draft 7, **942 of 942** on
draft-06, **723 of 723** on draft-04 and **1369 of 1369** on the v1 dialect, the
same figures the compiled path scores.

## What needs the native addon

The optional native accelerator does not exist on these runtimes. The APIs
built on it take bytes, and from 2.0 they are on the 1.x Validator only
(`ata-validator/v1`); the Validator the root import resolves to in a Worker
has no buffer methods:

- `isValid()` on a raw `Buffer` or `Uint8Array`
- `countValid()` and `batchIsValid()`
- `validateAndParse()`

Where the runtime has `Buffer` (a Worker with `nodejs_compat`), they decode the
bytes and answer through `validate()`, as they do in Node without the addon:
the same answers, without the zero-copy path. Where it has none, `isValid()`,
`countValid()` and `batchIsValid()` throw a clear error rather than failing
quietly. That does not depend on how the Worker is bundled.

`validate()` and `isValidObject()` take already-parsed values and work
everywhere. Everything else, including formats, `$ref`, `$dynamicRef`,
`unevaluatedProperties` and the full error output, behaves the same.

Those four agree with `validate()` on every case of the official suite. The
native walker behind them does not handle every shape, so for schemas using
`contains`, `unevaluatedProperties`, `patternProperties`, tuple `items`,
cross-document `$ref` and a few formats (the list is in `lib/buffer-gate.js`)
they parse the bytes and answer through `validate()`. Typical request schemas
stay on the zero-copy path. `tests/test_buffer_path_parity.js` holds the
disagreement count at zero on every run.
