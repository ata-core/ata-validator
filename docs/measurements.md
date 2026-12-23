# Measurements

## Measured by others

Public harnesses run ata without ata's involvement. Quote these before anything in this
file.

- The [runtime type benchmark](https://moltar.github.io/typescript-runtime-type-benchmarks/)
  maintained by moltar, 44 to 56 libraries per test. In its official run on Node 24, with ata
  1.32.0, ata is first of 45 on assertStrict at 37.2M operations a second, and its
  ahead-of-time entry is first of 44 on parseStrict at 36.3M, with the runtime entry second.
  On assertLoose ata is fifth of 56 and on parseSafe sixth of 45. Some of the entries ahead
  of it on those two rows skip checks JSON Schema requires there, such as rejecting an array
  where an object is declared or NaN where a number is. On Deno the same run puts ata between
  12th and 23rd; 1.32.1 makes it about 2.5 times faster there, locally, and had not been
  through the harness yet at the time of writing.
- [schemabenchmarks.dev](https://schemabenchmarks.dev), a benchmark of runtime validation
  libraries. Its published run of 2026-09-25 still uses ata 1.29.0 and puts it sixth of 30 on
  valid data at 870 ns and tenth on invalid data at 67 ns. Most of that time was the `uri`
  format check and a wrapper in the keywords package, both rewritten since. Run locally on an
  Apple M4 Pro, the same harness takes ata from 365 ns on 1.29.0 to 240 ns on 1.32.1 for valid
  data, with invalid data at 21 ns on both; those are local figures, not the site's.
- [Bowtie](https://bowtie.report/), the cross-implementation JSON Schema test harness. ata's
  harness runs Draft 2020-12 and draft 7 there; on the harness at ata 1.16.1 the official suite
  passes with nothing failed, errored or skipped under Bowtie's own runner. The v1 dialect is
  declared in a pending harness change that waits for a Bowtie release.

### Side by side

[validator-benchmarks](https://github.com/ata-core/validator-benchmarks) is ata's own
comparison, so it comes after the ones above: eleven validators on three realistic bodies
and four scenes, each library in its own process, 27 samples per cell, every schema and
document in the repository. On an order body with formats and a pattern, 900 valid
documents, Node 24:

[![Documents a second on one order body, eleven validators](https://raw.githubusercontent.com/ata-core/validator-benchmarks/main/media/race-order-verdict-valid.gif)](https://github.com/ata-core/validator-benchmarks/blob/main/media/race-order-verdict-valid.mp4)

| | documents a second, the verdict | same, `new Function` refused |
|---|---:|---:|
| ata | 3,274,803 | 1,109,881 |
| ata, compiled module | 3,270,947 | 3,353,351 |
| typia | 1,957,392 | 1,931,134 |
| typebox | 1,615,239 | EvalError |
| ajv | 1,245,508 | EvalError |
| zod | 436,632 | 230,808 |

Run of 2026-10-30 with typia 15.2.2, which reuses a pattern's RegExp and shortcuts length
checks after a report from this benchmark; its order figure doubled.

The same repository runs every SchemaStore schema that ships sample documents, 446 of them,
against the default validator on those samples: ata ahead on 430, median 1.83x, 2.82x on
schemas of 50 to 200 KB, and never below 0.74x on the 16 where it is behind
([RESULTS-schemastore.md](https://github.com/ata-core/validator-benchmarks/blob/main/RESULTS-schemastore.md),
Node 24, ata 1.61.3). Where ata is behind is
in the same tables: on a four-field body that fails, ajv answers the verdict faster (15.5M
against 10.4M), and with every error read it does 7.1M a second against ata's 3.6M with rich
errors, 5.2M with `richErrors: false`.

## Why AOT

| Measure | Schema | `ata build` | runtime validator |
|---|---|---|---|
| Size, gzipped | simple | 726 B | 41,377 B |
| Size, gzipped | complex | 1,773 B | 41,422 B |
| Size, gzipped | nested | 2,648 B | 41,519 B |
| Size, gzipped | ten schemas | 4,578 B | 41,848 B |
| Cold start | simple | 21.7 ms | 37.9 ms |
| Valid document | simple | 2.7 ns | 12.9 ns |
| Valid document | complex | 32.5 ns | 83.9 ns |
| Valid document | nested | 45.9 ns | 259.8 ns |
| Rejected document | simple | 10.9 ns | 18.7 ns |
| Rejected document | complex | 39.5 ns | 90.4 ns |
| Rejected document | nested | 60.2 ns | 282.0 ns |
| Write or compile | simple | 358 µs | 1,342 µs |

The runtime column is the default validator most frameworks ship, compiling the schema when the
application starts, with every error reported. Both sides go through esbuild (bundled, minified),
and that file is weighed, started and timed. One run on Apple M4 Pro, Node 25.2.1, 2026-12-24,
on the tree after ata-validator 2.0.0-rc.3. An empty Node process took 21.5 to 21.8 ms in the same
run, so a compiled module adds no cold start this measures.

The ten schemas are the simple and the nested one in turn, each with two fields of its own. Their
size depends on gzip finding one module in the next, which it does within 32 KB: on 2.0.0-rc.3
the same kind of page was 20 KB. Where a small and a large module together pass 32 KB minified,
the page still loses that.

A module is smaller and starts sooner because the compiler stays at build time. Its `validate()`
decides and reports in one walk, so a rejected document is not read twice. A schema with a
keyword that walk does not write (`unevaluatedProperties`, a reference that leads back to itself)
or with more than 24,000 characters of it keeps a verdict function and an error function, and
pays for both on a rejection.

A rejection costs more than a verdict: ata builds an error carrying a code, the
offending value, a documentation link and a suggestion. On a five-field object schema a
passing payload costs about 17 ns and a rejected one about 155 ns. `abortEarly: true` or
`isValidObject()` skips that work when only the verdict matters. Schemas ata declines to
compile, mostly cross-document `$ref`, `$dynamicRef` and the harder `unevaluated*` shapes,
run on the interpreted engine. That engine compiles each schema into a tree of closures, so
on a six-field object schema a passing payload costs about 136 ns against 8 ns for the same
shape on the compiled path, both measured warm in one run on the same machine.
