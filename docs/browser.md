# In the browser

Add the bundler plugin. [`@ata-project/unplugin`](https://github.com/ata-core/unplugin-ata) compiles each `new Validator(schema)` whose schema it can read at build time, so the page carries that schema's checks and not the compiler. Your code does not change, and the answers, the errors and, under `useDefaults: true`, the filled defaults are the same. `ata-validator/ir`, which writes those modules, fills a `default` under the same rule as the runtime: only with `useDefaults: true`.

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
| without the plugin | 43,626 B | 563 ms | 7.8 ms |
| with the plugin | 1,545 B | 344 ms | 0.6 ms |

Both rows were measured on 2.0.0-rc.8, the second with `@ata-project/unplugin` 0.21.0-rc.4. The sizes are an esbuild build, minified, gzip level 9. The times are Chrome with Lighthouse's mobile throttling (CPU 4x slower, 1.6 Mbps, 150 ms round trip), the files served gzipped, medians of 11 runs, each figure the middle one of three such rounds (the submit with the plugin was 0.3, 0.6 and 0.9 ms); the submit is made as soon as the page has loaded, before the runtime warms itself up in idle time, so a later submit on the runtime takes less than that.

Where the plugin cannot run, a page can take the engine alone, `ata-validator/v2`, and register the pieces its schemas name:

```js
import { Validator } from 'ata-validator/v2'
import { formatEmail } from 'ata-validator/features/formatEmail'
import { pattern } from 'ata-validator/features/pattern'

Validator.use(formatEmail, pattern)

const form = new Validator(schema)
```

For a form of five fields with an email format and a pattern that is 8,208 B gzipped, against 43,589 B for the same form on `ata-validator`, which carries every piece (2.0.0-rc.7, an esbuild build, minified, gzip level 9). The verdicts and the error messages of that form are the same. A schema that names a piece the page has not registered is refused when it is first used, with the name of the import that covers it; the pieces are listed in [the migration guide](migration-2.0.md#pieces).

What a page's validators add to its first load, gzipped, in applications built the usual way (Vite + React, Next.js 16), forms of six fields reading their errors on submit:

| | ata 1.62.1, plugin 0.11.3 | ata 1.63.0, plugin 0.12.0 |
|---|---|---|
| Vite, one form | 2.33 KB | 1.41 KB |
| Vite, ten forms | 8.02 KB | 2.02 KB |
| Vite, ten forms with email and uri fields | 12.07 KB | 2.70 KB |
| Next.js with webpack, one form with rich errors | 10.71 KB | 4.63 KB |
| Next.js with Turbopack, one form with rich errors | 67.52 KB (the plugin could not run) | 4.23 KB |

Many forms go out as data for one shared interpreter instead of code, where that makes the bundle smaller; the plugin decides for the whole application, and keeps written code for a single form. Needs ata-validator 1.63.0 and the plugin's 0.12.0.

A page that writes its schemas in zod, valibot or TypeBox gets the same build-time compile from the plugin's 0.13.0 (2026-11-06). `ata({ zod: 'src/events/*.ts' })` takes modules that export zod 4 schemas, `ata({ from: 'src/schemas/*.ts' })` takes zod, valibot or TypeBox modules; the build loads each module, converts every exported schema with the library's own converter and writes `<module>.validators.mjs` and `.d.mts` beside it, one `{ validate, isValidObject }` per export, typed with the library's own types. The page keeps the library it writes schemas in and carries neither it nor a validator runtime. A `.refine(fn)`, `.transform(fn)`, valibot `check` or `transform` that reads nothing but its own parameter is carried and runs on the page in the library's order; what cannot be carried (a function closing over an outside name, `superRefine`, `preprocess`, a refine inside a union, a TypeBox kind outside the standard set, among others) stops the build by export and path, and `dropRefinements: true` takes them out knowingly. Measured with esbuild, minified, gzip level 9, on ata-validator 1.63.1: three event schemas on zod 4.6.7, the page carries 3.9 KB with the compiled validators and 93.0 KB with zod; one schema alone 1.1 KB; three carried refines on a signup schema add 0.5 KB. TypeBox 0.34.52: 1.1 KB compiled against 25.5 KB with `Value.Check` on the page. valibot 1.5.0: 1.1 KB against 1.7 KB. Not covered: zod 3, arktype, effect, and the stripping of unknown keys, which the page leaves in place where `z.object` would drop them (`strictObject` stays closed).

With an OpenAPI document the plugin writes the validators from it (`ata({ openapi: 'openapi.json' })`, request bodies by operation, see [its README](https://github.com/ata-core/unplugin-ata#one-openapi-document-for-the-server-and-the-page)); a server reads the same document through `operationSchemas` in `ata-validator/openapi`.

The form and the server decide alike. A validator the plugin compiles answers exactly as `new Validator(schema)` does on the server, the same schema read the same way, when the page is built with the same ata-validator version the server runs: on a nine-field signup schema (email, uri, a pattern, lengths counted in characters, a fixed set of fields) the compiled form and the server's validator disagreed on 0 of 50,000 generated documents, so a submit the page accepts is one the server accepts.

A schema that arrives at run time (a form builder, a CMS, a schema served by the backend) can arrive as a plan instead. The server writes it with `tablePlan` from `ata-validator/ir`, which does the heavy work (references, dialects, normalization); the page reads it with `fromPlan` from `ata-validator/plan`, which carries the table interpreter and loads the format checks a plan names when it names them. Verdicts, errors and filled defaults are the server's for the same schema; `tablePlan`, like the Validator, fills defaults only under `useDefaults: true`.

```js
// server
import { tablePlan } from 'ata-validator/ir'
app.get('/forms/signup', () => tablePlan(signupSchema, { richErrors: false }))

// page
import { fromPlan } from 'ata-validator/plan'
const v = await fromPlan(await (await fetch('/forms/signup')).json())
v.validate(data)
```

On ata-validator 1.63.0, for the nine-field signup schema above, a Vite page that received its schema at run time loaded 53.0 KB of JavaScript gzipped with `new Validator(schema)` and 6.2 KB with `fromPlan`, the errors on the page the same. `ata-validator/plan-rich` reads plans with ata's rich errors as well. On ata-validator 1.63.1 a plan takes the keywords forms use: types, properties, required, additionalProperties, enum, const, the string, number and array bounds, format, pattern, nested objects and arrays, allOf, `$ref` within the document, not, if, dependentRequired, and defaults; `tablePlan` returns `null` for anything else (a `$ref` to another document, the unevaluated keywords, dynamic references, the keywords below), and such a schema keeps `new Validator` on the page. A name the engine ignores, such as a vendor's own keyword, means nothing to a plan either. The next release carries `patternProperties`, `propertyNames`, `contains`, `anyOf`, `oneOf`, `dependentSchemas` and `propertyDependencies` as well, which on the current SchemaStore covers 844 of 990 schemas and all 144 of its flat object schemas of twelve properties or fewer; that is not in 1.63.1. A plan is as trusted as a schema, so serve it from your own server: `fromPlan` refuses one that is not well formed before it runs, and says so once when a plan was written by another ata-validator version, whose answers may differ.
