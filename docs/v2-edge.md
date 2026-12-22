# The verdict core entry

> The rows of this page were measured when the `browser`, `workerd` and
> `edge-light` conditions resolved to the small engine with every
> schema-decided group wired in (26,838 B). That Validator is
> `index.v2.full.mjs` in the package now, and "the browser entry" below means
> it. The conditions resolve to the table core since (6,003 B, see
> docs/migration-2.0.md), which these tables have not been measured against.

`ata-validator/v2/verdict-core` (`index.v2.edge.mjs`, `index.v2.edge.js` for
`require`) is the 2.0 Validator with two engines:

- the verdict core (`lib/core/verdict.js`), which answers `isValidObject` and
  a `validate` call whose value passes;
- the small engine (`lib/engine-small.js`), which gives the error list of a
  value that fails.

No condition of `import { Validator } from 'ata-validator'` resolves to it.
Until 2.0 it was what the `workerd` and `edge-light` conditions
named, and the measurements further down call it "the edge entry" for that
reason. From 2.0 those conditions resolve to the browser entry
(`index.v2.browser.mjs`), which carries the small engine alone, and a Worker
that wants the second engine imports this entry by name. Both take the same
options, register features the same way and refuse the same schemas; what
changes for code written for 1.x is in [migration-2.0.md](migration-2.0.md).

## One engine under the worker conditions

Why the default changed, and what a Worker gives up with it. Measured on
Node 25.2.1 on an Apple M4 Pro, on the packed tarball, bundles built with
esbuild 0.28.2 and minified, sizes gzip level 9.

### Bytes

| `import { Validator } from ...` | how it is built | before | earlier 2.0 build |
|---|---|---:|---:|
| `'ata-validator'`, `workerd` or `edge-light` | wrangler's defaults (esbuild, platform unset) | 43,951 | 26,838 |
| `'ata-validator'`, `workerd` or `edge-light` | esbuild, neutral platform | 51,307 | 26,838 |
| `'ata-validator'`, `browser` | esbuild, browser platform | 26,668 | 26,838 |
| `'ata-validator/v2/verdict-core'` | any of the three | | 44,160 |
| the `@ata-project/mcp` 0.1.8 provider on Workers, bytes only (it is written for 1.x and was not run) | wrangler's defaults | 45,216 | 27,891 |
| the same | esbuild, neutral platform | 52,563 | 27,891 |

"Before" is the same tree with the worker conditions on the two-engine
entry. The two builds of it differed by nine files that only the `browser`
field of `package.json` kept out, IDNA2008 among them, so the same Worker
source checked `idn-hostname` in one build and not in the other. No file the
entry reaches is one that field maps now: the files of the native engine are
handed over by the Node entries alone, and the 2.0 files name the IDNA2008
stand-in exactly. The three bundles are byte for byte the same. The 170 B the
browser entry gained are the refusal of `idn-hostname` and `idn-email` where
IDNA2008 is absent, less the stand-in for the native engine's code table.

### A fresh process

pi-schema's nine benchmark schemas, the validators built at top level, then
one valid and one invalid document for each. One fresh process per sample
with `--disallow-code-generation-from-strings`, 41 rounds, arms rotated,
medians, µs, load average 4.4 to 4.8. The same bundle run twice read 1.002
and 1.007.

| | browser entry | worker conditions, earlier 2.0 build | worker conditions before, wrangler's defaults | before, neutral platform | verdict-core entry |
|---|---:|---:|---:|---:|---:|
| `isValidObject` | 4,275 | 4,289 (1.003) | 6,232 (1.458) | 7,556 (1.768) | 6,228 (1.457) |
| `validate` | 4,785 | 4,810 (1.005) | 8,361 (1.747) | 9,690 (2.025) | 8,378 (1.751) |

A Worker isolate's first answers now cost what a page's do. The table was
measured on an earlier, unpublished 2.0 build, when the bundle was 26,848 B. On the 26,838 B bundle
the three builds are one file, and 60 rounds of the same method (load average
4.8 to 5.1) read 4,586 and 4,536 µs for two runs of it against 4,527 for the
earlier bundle, whose own second run read 4,536; the verdict-core entry read
6,715 against 6,682.

### Warm checks and memory, what the default gives up

The same nine schemas after 20,000 calls each, ns per call, medians of five
processes per arm (load average 4.0 to 4.2; the same bundle run as two arms
read 0.994 to 1.006 by geometric mean, single rows 0.97 to 1.08, so these
rows are not a counted table, and the size of the gap does not depend on
that):

| schema | `isValidObject`, valid | `isValidObject`, invalid | `validate`, valid | `validate`, invalid |
|---|---:|---:|---:|---:|
| small closed object | 55 / 18 | 53 / 14 | 71 / 14 | 136 / 141 |
| nested object with tagged unions | 1,446 / 248 | 1,330 / 214 | 1,699 / 244 | 2,597 / 2,579 |
| message union of 5 | 394 / 39 | 466 / 40 | 402 / 42 | 2,352 / 2,296 |
| tool: read | 104 / 26 | 26 / 21 | 141 / 29 | 147 / 152 |
| tool: edit | 266 / 54 | 117 / 40 | 371 / 59 | 289 / 295 |
| tool: bash | 81 / 25 | 57 / 16 | 110 / 24 | 147 / 148 |
| MCP create_issue (pattern, anyOf, enum) | 404 / 96 | 112 / 36 | 497 / 99 | 331 / 322 |
| MCP edit_file ($ref, anyOf) | 727 / 122 | 455 / 84 | 797 / 125 | 1,282 / 1,276 |
| MCP create_page (recursive $ref, oneOf) | 3,328 / 521 | 2,083 / 351 | 3,912 / 523 | 4,029 / 4,003 |

Each cell is the worker conditions on the earlier 2.0 build these rows were
measured on (its browser entry, see the note at the top), then the
verdict-core entry. A passing value costs 3.2 to 10.1 times more on the
default than on the verdict core, and a failing value whose errors are read
costs the same on both.

Retained heap for 3,200 distinct schemas, each checked three times
(`isValidObject`, `--expose-gc`, two runs, the same figures both times):
36.18 MiB on the default, 5.90 MiB on the verdict-core entry. Before a first
check both hold 1.14 MiB.

So the verdict-core entry is for a process that keeps thousands of
validators or checks millions of passing values. On the earlier
2.0 build of these tables it paid 17,306 B and about 2 to 3.6 ms of a fresh
process for it on these nine schemas. The entry is 45,529 B now, and
the root import 6,003 B before any piece is registered.

## What a validator does on its first calls

`isValidObject` compiles the core on its first call and answers with it from
then on.

`validate` answers its first call with the small engine, whose one walk gives
the verdict and the errors together. What happens next depends on that first
value:

- If it failed, the validator uses the small engine for every later
  `validate` call, as the browser entry does.
- If it passed, later calls ask the core first and the small engine only for
  a value the core fails. Once more than a quarter of at least 8 calls have
  failed, the validator switches to the small engine for good, because each
  failing value would otherwise be checked twice.

When a validator switches, it lets go of the core's compiled tree; an
`isValidObject` call after that compiles it again. A validator that switches
on a stream that later turns valid stays with the small engine: it misses
the core's speed but is not slower than the browser entry.

Before either, the Validator asks five questions of the schema (does it use
`errorMessage`, `default`, `format`, a json-schema.org meta-schema reference,
`$id` or an anchor). Where the validator built before this one was first
asked for a verdict, this entry answers them with the core's own scan of
the schema, which the core's first compile then takes, so the schema is
walked once. Where it was first asked to `validate`, this entry reads
the schema's JSON text, as the browser entry does, and the core walks the
schema itself if it compiles later.

## Measurements against the browser entry

These tables were measured when this entry was what the worker conditions
resolved to and are not rerun for 2.0.0-rc.0; "edge entry" in them is the
verdict-core entry.

All figures below were measured on Node 25.2.1 on an Apple M4 Pro with no
other heavy jobs running (load average 3 to 4.5), in fresh processes with
the order of the entries rotated between runs, against the browser entry.
Medians, ranges in brackets.

### `validate` on streams of values

Warm validators, every validator of a corpus asked in turn, µs per call:

| stream | corpus | browser entry | edge entry | ratio |
|---|---|---:|---:|---:|
| each schema's valid then invalid documents in turn | suite | 0.388 (0.378..0.405) | 0.394 (0.378..0.419) | 1.016 |
| one valid, one invalid | suite | 0.386 (0.373..0.399) | 0.383 (0.366..0.417) | 0.994 |
| nine valid, one invalid | suite | 0.255 (0.244..0.277) | 0.165 (0.158..0.210) | 0.648 |
| valid only | suite | 0.197 (0.189..0.234) | 0.090 (0.083..0.096) | 0.456 |
| each schema's valid then invalid documents in turn | pi | 1.567 (1.544..1.616) | 1.561 (1.545..1.599) | 0.996 |
| one valid, one invalid | pi | 1.561 (1.518..1.580) | 1.564 (1.535..1.766) | 1.002 |
| nine valid, one invalid | pi | 1.238 (1.222..1.259) | 0.427 (0.419..0.439) | 0.345 |
| valid only | pi | 1.094 (1.074..1.248) | 0.184 (0.178..0.191) | 0.168 |

15 runs each. "suite" is the JSON Schema Test Suite in five dialects, "pi"
is pi-schema's benchmark cases.

### Values that keep failing

`validate` on the suite with every value failing (11 or 31 runs) is 1.013 to
1.039 times the browser entry, with overlapping ranges. Most of that is not
the validator's work: loading any additional module into the process, even
a 60 KB file holding only comments, made the browser entry 1.009 to 1.015
times slower on the same row (31 and 45 runs), and the core loaded and never
called made it 1.004 to 1.015 times slower.

### A fresh process

What a new process pays in all, as a Workers isolate does on its first
requests: the entry imported, then a validator built for every schema of a
corpus and asked once about each of its documents, valid and invalid (15
processes each, load average 3.5 to 4.0, ms):

| corpus | schemas | method | browser entry | edge entry | ratio |
|---|---:|---|---:|---:|---:|
| pi-schema's benchmark cases | 9 | `isValidObject` | 7.9 (7.4..8.5) | 8.8 (8.7..9.8) | 1.118 |
| pi-schema's benchmark cases | 9 | `validate` | 9.4 (8.7..10.7) | 12.1 (11.7..13.8) | 1.290 |
| JSON Schema Test Suite, five dialects | 1,327 | `isValidObject` | 34.3 (33.6..37.6) | 35.6 (34.7..37.0) | 1.035 |
| JSON Schema Test Suite, five dialects | 1,327 | `validate` | 40.5 (39.7..61.7) | 58.5 (57.4..61.8) | 1.444 |
| SchemaStore samples | 492 | `isValidObject` | 399.6 (386.6..440.2) | 320.1 (318.0..329.0) | 0.801 |
| SchemaStore samples | 492 | `validate` | 435.2 (425.9..451.6) | 473.0 (469.6..513.2) | 1.087 |

A process that checks each schema only a handful of times pays more with the
edge entry, except for `isValidObject` on large schemas: the import, and for
`validate` the core's compile at a validator's second call, are not won back
in so few calls. The edge entry is for processes that keep their validators.

### One-time cost per process

A process that imports the edge entry pays, once, for loading the core and
for the first compilation of its code by the JavaScript engine (15 fresh
processes each):

| | browser entry | edge entry |
|---|---:|---:|
| import, ms | 3.62 (3.41..3.79) | 4.87 (4.43..5.11) |
| first validator (a small object schema: construct, a valid and an invalid `isValidObject`, an invalid `validate`), ms | 2.53 (2.29..2.74) | 3.46 (3.24..3.81) |
| second, unrelated schema, ms | 0.58 (0.55..1.38) | 0.73 (0.67..1.25) |

### When the one-time cost is paid back

Cumulative time of the import, constructing a validator for every schema of
a corpus, and checking each one N times, cycling through the corpus's valid
and invalid documents, against the same with the browser entry (7 runs):

| corpus | schemas | `isValidObject` | `validate` |
|---|---:|---|---|
| pi-schema's benchmark cases | 9 | from N = 200 (0.664 at 1,000) | not within 1,000 calls (1.119 at 1,000) |
| JSON Schema Test Suite, five dialects | 1,327 | from N = 1 (0.469 at 1,000) | not within 1,000 calls (1.022 at 1,000) |
| SchemaStore samples | 492 | from N = 1 (0.506 at 1,000) | from N = 20 (0.598 at 1,000) |

On pi's cases and the suite, `validate` on a stream that alternates passing
and failing values does not pay back the one-time cost within 1,000 calls:
such a stream costs about what it costs the browser entry per call, so the
import and each validator's core compile (at its second call, after a first
value that passed) are not won back. On SchemaStore, whose schemas are
larger, it pays back from the 20th call.
