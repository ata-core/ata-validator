# Composing one validator from many schemas

A form or a request body is often built from parts: a product made of an
identity block, pricing, dimensions and so on, each kept as its own schema
file and owned by its own module. This page is about putting such parts
together into one validator: which shapes ata compiles to generated code,
what `$id` and `$schema` on the parts do, what the errors look like, how to
avoid paying for the composition on every request, and what a build step
gives you instead.

Every figure here was measured on an Apple silicon laptop with Node 25.2.1,
with the native addon off (`ATA_NO_NATIVE=1`), against ata 2.0.0-rc.1 and
1.66.1. The commands are given beside each table; the schemas are six parts
of four fields each, two of them required, `additionalProperties: false` on
each part and on the root.

## Two ways to write the composed schema

Inline each part under the root's `properties`:

```js
const product = {
  $schema: 'https://json-schema.org/draft/2020-12/schema',
  type: 'object',
  properties: { identity, pricing, dimensions, seo, media, stock },
  required: ['identity', 'pricing', 'dimensions', 'seo', 'media', 'stock'],
  additionalProperties: false,
}
const v = new Validator(product)
```

or keep the parts under `$defs` and point at them:

```js
const product = {
  $schema: 'https://json-schema.org/draft/2020-12/schema',
  type: 'object',
  $defs: { identity, pricing, dimensions, seo, media, stock },
  properties: {
    identity: { $ref: '#/$defs/identity' },
    pricing: { $ref: '#/$defs/pricing' },
    // ...
  },
  additionalProperties: false,
}
```

Both compile to generated code, and the code checks the same things. Use
`$defs` when a part appears in more than one place, or when it refers to
itself; inline when each part is used once.

A third way registers each part as a document of its own and refers to it by
its `$id`:

```js
const v = new Validator({
  type: 'object',
  properties: { identity: { $ref: 'https://example.com/identity' } /* ... */ },
}, { schemas: [identity, pricing /* each with its own $id */] })
```

That also compiles to generated code, and is the natural shape when the parts
are published files that refer to each other by URL.

## `$id` and `$schema` on the parts

A part that keeps its own `$schema` and `$id` when it is inlined is fine.
`$schema` on a part names the dialect it is read in; when it is the same as
the root's, it changes nothing. An `$id` on a part makes it a resource of its
own, which matters only to references resolved inside it.

Which engine answers, as `v.engine()` reports it, and whether
`compileToJSCodegen` returns code (`node benchmark/bench_composition_shapes.js`,
with the path of a 1.66.1 checkout as an argument for the other column):

| shape | 2.0.0-rc.1 | 1.66.1 |
| --- | --- | --- |
| inline, no `$id` or `$schema` on the parts | generated code | generated code |
| inline, `$schema` on each part | generated code | generated code |
| inline, absolute `$id` on each part | generated code | generated code |
| inline, `$id` and `$schema` on each part | generated code | generated code |
| inline, relative `$id` on each part | generated code | generated code |
| `$defs` + `$ref` by pointer | generated code | generated code |
| `$defs` with an `$id` on each, `$ref` by pointer | interpreted engine | interpreted engine |
| `$defs` with an `$id` on each, `$ref` by that `$id` | generated code | generated code |
| registered with `schemas`, `$ref` by `$id` | generated code | generated code |

One shape still leaves generated code: a definition with an `$id` of its own,
reached by a JSON pointer through the root (`#/$defs/identity`). A pointer
into a resource that has its own base URI is resolved against that base by
the interpreted engine, which the generators do not track, so they decline
the schema. Either refer to such a definition by its `$id`, or drop the `$id`
from the copy you put under `$defs`. Answers are the same either way; only
the speed differs.

Time per `validate()` of a valid document, median of nine batches of 200,000
after 50,000 warm-up calls (`node benchmark/bench_composition_shapes.js time`):

| shape | 2.0.0-rc.1, ns | 1.66.1, ns |
| --- | --- | --- |
| inline, no `$id` or `$schema` on the parts | 40.5, 41.7 | 40.5, 42.2 |
| inline, `$schema` on each part | 41.2, 41.2 | 41.3, 42.0 |
| inline, absolute `$id` on each part | 42.2, 42.5 | 40.7, 42.5 |
| inline, `$id` and `$schema` on each part | 41.5, 42.0 | 41.8, 41.4 |
| inline, relative `$id` on each part | 42.1, 41.6 | 43.7, 43.1 |
| `$defs` + `$ref` by pointer | 40.1, 42.2 | 40.7, 43.3 |
| `$defs` with an `$id` on each, `$ref` by pointer | 220.3, 219.8 | 226.2, 223.5 |
| `$defs` with an `$id` on each, `$ref` by that `$id` | 40.1, 41.4 | 41.8, 41.9 |
| registered with `schemas`, `$ref` by `$id` | 40.4, 41.4 | 45.3, 43.0 |

Two runs each, interleaved. An `$id` or `$schema` on an inlined part costs
nothing measurable. The one shape on the interpreted engine is 5.3 to 5.4
times slower than the inline parts. The forms that reach the parts through `$ref`
compile to the same checks as the inline ones and take the same time.


## `additionalProperties: false` at each level, and the errors

Closing each part and the root reports an unknown key where it is. For

```js
{ identity: { a: 'x', b: '1' }, pricing: { a: 'x', b: 1, zz: 1 }, extra: 1 }
```

`validate()` returns three errors, in this order:

| `instancePath` | `keyword` | `schemaPath` | `params` |
| --- | --- | --- | --- |
| `/identity/b` | `type` | `#/properties/identity/properties/b/type` | `{ type: 'integer' }` |
| `/pricing` | `additionalProperties` | `#/properties/pricing/additionalProperties` | `{ additionalProperty: 'zz' }` |
| (empty) | `additionalProperties` | `#/additionalProperties` | `{ additionalProperty: 'extra' }` |

The `instancePath` of an `additionalProperties` error is the object that has
the key, not the key: the key's name is in `params.additionalProperty`. With
the parts under `$defs`, the `schemaPath` names the place of the reference
(`#/properties/pricing/additionalProperties`), not the definition, so the two
ways of writing the schema give the same errors.

To show a message beside the field a form renders for a part, group errors
by the first segment of `instancePath`: `/pricing` and everything below it
belongs to the pricing part.

## Standard Schema paths

Through `v['~standard'].validate(value)`, each issue carries `path`, an array
of `{ key }` segments, where `validate()` gives the JSON pointer string. The
document above gives:

| `instancePath` | Standard Schema `path` |
| --- | --- |
| `/identity/b` | `[{ key: 'identity' }, { key: 'b' }]` |
| `/pricing` | `[{ key: 'pricing' }]` |
| (empty) | `[]` |

An `additionalProperties` issue points at the object here as well.

## Building the composed validator once

ata keeps the compiled validator for each schema object built without
options, so a second `new Validator(sameObject)` does not compile again. The
cache is keyed by the object, not by its contents: composing a fresh root
object for every request compiles every time.

Keep the composed root, or the validator itself, in a map keyed by the set of
parts:

```js
const validators = new Map()
function validatorFor(names) {
  const key = names.slice().sort().join('|')
  let v = validators.get(key)
  if (!v) validators.set(key, v = new Validator(compose(names)))
  return v
}
```

Per request, three sets of parts in turn, median of seven batches
(`node benchmark/bench_composition_cache.js compose`, then `root` and
`validator`):

| what is kept | 2.0.0-rc.1, ns per request | 1.66.1, ns per request |
| --- | --- | --- |
| nothing, the root composed for each request | 10,258.2, 10,293.4 | 9,689.1, 10,140.9 |
| the composed root, `new Validator(root)` per request | 351.2, 352.3 | 219.8, 224.3 |
| the validator | 198.6, 200.9 | 197.3, 201.5 |

Each request picks one of three sets of parts and validates a valid document;
two runs each. Keeping the validator is the cheapest, and it is the form to
use: it does not depend on how a later `new Validator()` treats an object it
has seen. From 2.0, `new Validator(root)` over a root compiled before is a
validator of its own that answers through the compiled one (issue #122), so
the middle row costs more than on 1.66.1, where it returned the same
instance.

## Compiling the parts ahead of time

`ata build` writes one module per schema file. For six parts there are two
choices: a module per part, validated one by one, or one module for the
composed root. Measured with `ata build --no-source` on the files above (the
`.d.mts` type files left out):

| output | files | bytes | gzip level 9, each file, summed |
| --- | --- | --- | --- |
| one module per part | 6 | 35,370 | 10,248 |
| one module per part, `--errors shared` | 7 | 108,999 | 26,931 |
| one module for the root | 1 | 33,941 | 4,152 |

(2.0.0-rc.1; `ata build 'parts/*.json' --out-dir out --no-source`, and the
same for the root file; each file gzipped alone with Node's zlib at level 9,
so no file name is counted.)

The root's module is smaller than the six together and gzips far better,
because the six repeat the same runtime helpers. Build per part when pages
load parts separately; build the root when one page validates the whole
thing. `--errors shared`, which moves the error detail into one runtime file
the modules import, is larger for parts this small: the runtime file outweighs
what it saves, and the default (`--errors auto`) does not choose it here.
