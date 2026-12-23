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

| Dimension | Schema | ata-AOT | runtime validator | Difference |
|---|---|---|---|---|
| Bundle (gzipped) | simple | 1.4 KB | 52.7 KB | 37.6x smaller |
| Bundle (gzipped) | complex | 2.9 KB | 52.7 KB | 18.2x smaller |
| Bundle (gzipped) | nested | 4.5 KB | 52.7 KB | 11.7x smaller |
| Cold start | simple | 21 ms | 38 ms | 1.8x faster |
| Throughput (1M ops) | simple | 317 Mops/s | 109 Mops/s | 2.9x faster |
| Compile time | simple | 39 µs | 1.57 ms | 40x faster |

The runtime column is the default validator most frameworks ship. Reproduce on your machine
with `npm run bench:aot-vs-ajv`. Numbers from one run on Apple M4 Pro, Node 25.2.1, 2026-11-06,
on ata-validator 1.63.1; the complex and nested schemas in the same run: cold start 21 and 20 ms
against 41 and 40, throughput 26.3 and 18.6 Mops/s against 13.4 and 4.0, compile 66 and 126 µs
against 1.62 and 1.73 ms. On 1.51.0, across five runs, throughput moved between 263 and 325 Mops/s
against 97 to 110, cold start between 20 and 22 ms against 37 to 40, and the compile ratio between
61x and 65x. The compile row is the time to write a module, a build-time cost; it was 18 µs on
1.46.0, and modules have carried the one-pass error function since 1.47.0. The throughput row times a single one-million-call
loop of a few milliseconds, so it moves the most from run to run; treat the last three rows as
an order of magnitude rather than a constant.

The wins are largest on bundle size and compile time because AOT moves work from runtime to
build time. Throughput and cold start are also faster because the compiled validator is a
tight straight-line function with no schema-walk overhead.

What the table does not cover is data that fails. It measures compiled modules on input that
passes, and a rejection costs more than a verdict: ata builds an error carrying a code, the
offending value, a documentation link and a suggestion. On a five-field object schema a
passing payload costs about 17 ns and a rejected one about 155 ns. `abortEarly: true` or
`isValidObject()` skips that work when only the verdict matters. Schemas ata declines to
compile, mostly cross-document `$ref`, `$dynamicRef` and the harder `unevaluated*` shapes,
run on the interpreted engine. That engine compiles each schema into a tree of closures, so
on a six-field object schema a passing payload costs about 136 ns against 8 ns for the same
shape on the compiled path, both measured warm in one run on the same machine.
