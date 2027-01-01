# Supported Keywords

| Category | Keywords |
|----------|----------|
| Type | `type` |
| Numeric | `minimum`, `maximum`, `exclusiveMinimum`, `exclusiveMaximum`, `multipleOf` |
| String | `minLength`, `maxLength`, `pattern`, `format` |
| Array | `items`, `prefixItems`, `minItems`, `maxItems`, `uniqueItems`, `contains`, `minContains`, `maxContains`, `unevaluatedItems` |
| Object | `properties`, `required`, `additionalProperties`, `patternProperties`, `minProperties`, `maxProperties`, `propertyNames`, `dependentRequired`, `dependentSchemas`, `unevaluatedProperties` |
| Enum/Const | `enum`, `const` |
| Composition | `allOf`, `anyOf`, `oneOf`, `not` |
| Conditional | `if`, `then`, `else` |
| References | `$ref`, `$defs`, `definitions`, `$id`, `$anchor`, `$dynamicRef`, `$dynamicAnchor` |
| Boolean | `true`, `false` |
| v1 | `propertyDependencies` |

## Dialects

`$schema` selects the dialect. Draft 2020-12 is the default; draft-07, draft-06, draft-04 and Draft 2019-09 are rewritten to the 2020-12 spelling on the way in (draft-06 as draft-07 without `if`/`then`/`else`, draft-04 as draft-06 with `id` for `$id` and without `const`, `contains` and `propertyNames`, 2019-09's tuple `items` and `$recursiveRef` as `prefixItems` and `$dynamicRef`); and `https://json-schema.org/v1` (or the dated `https://json-schema.org/v1/2026`) selects JSON Schema v1. The official suite passes in full on all six: 1402 of 1402 on 2020-12, 1372 of 1372 on 2019-09, 1036 of 1036 on draft-07, 942 of 942 on draft-06, 723 of 723 on draft-04 and 1369 of 1369 on v1, with code generation allowed and blocked. Draft-03 and earlier are not supported; draft-04's boolean `exclusiveMinimum`/`exclusiveMaximum` is read wherever it appears.

Two things differ under v1. `propertyDependencies` selects a subschema by the value of a property rather than by its presence, which is what `dependentSchemas` does. And `$dynamicRef` no longer requires bookending: the reference resolves through the dynamic scope whether or not the schema it first lands on carries a matching `$dynamicAnchor`, so the outermost matching anchor still in scope wins. Everything else ata implements is identical under both dialects, so a schema that declares no `$schema` behaves exactly as before.

Both are implemented in the interpreted engine, so a v1 schema that uses `$dynamicRef` validates there rather than through the compiler or the native addon, which resolve the 2020-12 way. Schemas that use neither keyword take the same compiled path they always did.

## Format Validators (hand-written, no regex)

`email`, `date`, `date-time`, `time`, `uri`, `uri-reference`, `ipv4`, `ipv6`, `uuid`, `hostname`

## Known limitations

Running the whole Draft 2020-12 suite with nothing excluded, `format` and `default` under specification semantics (`assertFormat: false`, `useDefaults: false`), gives 1402 of 1402 cases. Draft 2019-09 gives 1372 of 1372, draft 7 1036 of 1036, draft-06 942 of 942, draft-04 723 of 723. The v1 dialect gives 1369 of 1369. `npm run test:suite` reproduces all six. With `assertFormat: true`, all format cases pass (815, 803, 735, 358, 247 and 787 respectively). These figures use suite [`5010d02`](https://github.com/json-schema-org/JSON-Schema-Test-Suite/commit/5010d02), which tests published leap seconds in v1 and rejects RFC 9557 suffixes. The figures are the Node entry's. The 2.0 Validator (`ata-validator/v2`, and the root import in a browser or worker bundle) refuses a schema that declares a meta-schema with `$vocabulary`, so with every piece registered it answers 1,395 of 1,402 on 2020-12 and 1,365 of 1,372 on 2019-09 and refuses the other 7 of each by name, and answers the other four dialects in full, with no answer that differs from the Node entry's ([docs/server-bundles.md](server-bundles.md)).

Areas that remain deliberate scope decisions for 1.x:

- **Remote `$ref` over the network** is not fetched. Register cross-schema refs explicitly with `schemas: [...]` or `addSchema()`.
- **`$vocabulary`** is honoured for the document which names the meta-schema: a keyword whose vocabulary that meta-schema does not declare is not part of the dialect, so it is treated as unknown and does not apply. Two things it does not do. It does not refuse a schema whose meta-schema requires a vocabulary ata does not recognise, which the specification says an implementation must do; that schema is evaluated with every keyword applied, as before. And a separate document reached through `$ref` keeps its own keywords rather than inheriting the referring dialect, so register it with its own `$schema` if it should follow one.
- **A `$ref` fragment that is a JSON Pointer** is percent-decoded whole, once, then split at `/`, then `~1` and `~0` are read (RFC 6901, section 6). So `#/$defs/a%25` names the definition `a%`, not one named `a%25`, and `#/$defs/a%2Fb` names `b` inside the definition `a`. A fragment that does not decode, such as `#/$defs/a%zz` or `#/$defs/100%`, is read as written and names the definition `a%zz` or `100%`; with no such definition it is a reference to nothing, and a document that reaches it fails with a `$ref` error.
- **`contentEncoding` / `contentMediaType` / `contentSchema`** are annotation-only, as the spec permits, and are not validated.
- **`minLength`/`maxLength`** count Unicode code points, not grapheme clusters.
- **Infinite-loop detection** relies on a recursion depth guard that cuts off circular `$ref` chains.
- **`format`** is asserted by default rather than treated as an annotation. Pass `assertFormat: false` for the specification behavior.

If one of these blocks you, open an issue; scope decisions get revisited with real use cases.
