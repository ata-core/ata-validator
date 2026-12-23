# Compiled or runtime

## Which path, and where

There are two ways to run ata and they suit different places. Measuring the wrong one
is the most common way to get a misleading number out of this library.

| | compiled with `ata build` | runtime `new Validator(schema)` |
|---|---|---|
| In a bundle, gzipped | **2.2 KB** | 131.1 KB |
| Time to a served request | **3.5 ms** | 6.9 ms |
| Schema known when | build time | any time |

The bundle row is the ten-field user schema in
`tests/fixtures/error-dx/user.schema.json`, every export of the compiled module against
`new Validator(schema)`, built with `bun build --minify --target=browser` on ata 1.54.0.
The startup row is a Hono route on Bun 1.4, the median of three rounds of best-of-seven, from
`benchmark/bundle`, against 3.4 ms for the same app doing no validation at all, so the
compiled path costs nothing measurable to start. The runtime figure is what it is because
a schema that arrives at run time can use any keyword, so the whole engine has to be
there. The compiled module imports nothing and contains only the checks your schema asks
for.

**On a server, the choice is between start-up and memory on one side and hot speed on the
other.** A process that does not bundle and runs for a long time loses little to the size of
the Node entry, and its compiled code is the fastest hot check. A bundled server, a function
that starts often, or a program with hundreds of schemas starts faster and holds less on
`ata-validator/v2`, and checks more slowly once hot. Written modules are the fastest hot and
grow with the number of schemas. [docs/server-bundles.md](server-bundles.md) has the
figures for each, measured on 200 schemas.

**On Node 22 or later, a process that starts often can keep V8's compiled code between
starts.** Point `NODE_COMPILE_CACHE` at a directory that survives the restart, or call
`module.enableCompileCache()` in your entry. Measured on an Apple M4 Pro, Node 25.2.1:
loading ata goes from 4.9 to 2.7 ms, and a fresh process reaches its first validated
document in 5.3 ms instead of 7.8. This is Node's feature, it covers every module the
process loads, and ata does not turn it on for you.

**In a browser, on an edge runtime, or anywhere cold starts are charged, compile.** This
is where the difference is the whole story, and it is also where `new Function` is often
blocked outright, which the compiled module does not need. With a bundler, adding `@ata-project/unplugin`
is enough: it compiles `new Validator(schema)` calls at build time, and leaves the rest alone.

## When to use the runtime API instead

`ata build` is for schemas you know at build time. If your schemas are user-supplied at runtime (form builders, no-code platforms, dynamic API ingestion), use the runtime API:

```js
import { Validator } from 'ata-validator'

const v = new Validator(schema)
const result = v.validate(data)
```

The runtime API is unchanged from previous releases. Code written against the default validator's class keeps working through `ata-validator/compat`, which covers `compile`, `addSchema`, `addFormat`, `addKeyword`, `errorsText` and the rest of that surface, and reports errors in the same shape and order. `npx ata migrate` reports what the switch would change in a project, and what it cannot translate, before anything is written. See [docs/migration-from-ajv.md](migration-from-ajv.md).

Coming from the default validator, one command reports what the switch touches and a second applies the mechanical part:

```bash
npx ata migrate            # per file: imports to rewrite, addFormats() calls that go, sites to look at by hand
npx ata migrate --write    # rewrites the imports to ata-validator/compat and removes the calls, leaves the rest
```

Coercion, defaults, `allErrors` and the error objects behave as before; the details and the limits are in [docs/migration-from-ajv.md](migration-from-ajv.md).
