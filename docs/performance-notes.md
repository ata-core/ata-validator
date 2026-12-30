# Where ata does work it does not need to

An honest account of measured waste in ata's own code, kept here so it is written
down rather than rediscovered.

Measured on 2026-08-27 against 1.8.0, on one machine (darwin arm64, Node 25.2.1),
pure JS engine unless a row says otherwise. Every number was run. Nothing is
estimated, and where only one shape was measured it says so, because a single shape
is how the buffer claim in item 6 got published.

Ordered by how much is being spent, not by how interesting the fix is.

---

## 1. Half of construction went to proving nothing needed changing (fixed)

`_normalizeCallerSchema` ran on the root schema and on every registered schema,
and did the same three things every time, whatever the schema looked like:

```js
const str = JSON.stringify(s)          // serialize
const copy = _deepCloneWithSymbols(s)  // clone
if (needsDraft7) normalizeDraft7(copy, true)
normalizeNullable(copy)
return JSON.stringify(copy) === str ? s : copy   // serialize again to compare
```

Two full serializations and a deep clone, to decide whether anything changed. For a
modern 2020-12 schema with no `nullable` and no draft-07 keyword the answer is always
no, and all of it was thrown away.

Every question the normalizers ask is of the form "does this key appear anywhere in
the tree", and one traversal answers all of them at once. `lib/schema-scan.js` walks
the schema once and returns a bitmask; `needsNormalization` reads it and the clone
happens only for the schemas that need it.

| shape | before | after | |
|---|---|---|---|
| no registry, 10 fields | 18.5 µs | 4.6 µs | 4.0x |
| no registry, 50 fields | 66.9 µs | 11.9 µs | 5.6x |
| no registry, 200 fields | 236.0 µs | 40.2 µs | 5.9x |
| 10 registered, 10 fields | 122.6 µs | 11.7 µs | 10.5x |
| 10 registered, 50 fields | 551.5 µs | 60.4 µs | 9.1x |
| 50 registered, 50 fields | 2570 µs | 260 µs | 9.9x |

The win is larger with a registry because every registered schema paid the same
price. A server registering fifty schemas starts in a quarter of a millisecond
instead of two and a half.

The answer is also remembered against the schema object, which is what
`_identityCache` already does for whole compiled validators. A server building one
validator per route over a shared registry hands the same registry objects to every
one of them, so without the cache fifty routes over twenty shared schemas scanned
those twenty a thousand times:

The same argument then applies one level up, to the map itself. `buildSchemaMap`
derives entirely from what the caller passed, and was rebuilt per validator:
normalizing and re-reading the `$id` of every registered schema, once per route. A
CPU profile of the boot after the scan landed put it at 22% of the remaining time,
with the garbage collector at another 24%, most of it the discarded maps. It is now
keyed by the registry object too, and the validators share one map, with a private
copy taken by anything that writes to it.

| | boot |
|---|---|
| before | 20.66 ms |
| with the scan | 0.111 ms |
| with the map cached as well | 0.046 ms |

449x in total, median of interleaved runs. The benchmark asserts that all fifty
validators still accept and reject correctly before it times anything, since a boot
that produced nothing would be very fast indeed.

The scan walks every object-valued key rather than the list of subschema keywords the
normalizers recurse through, so it is a superset of what they visit. It can report
work where there is none, which costs one clone, and cannot miss work there is, which
would hand an un-normalized schema to the engines and be silently wrong.
`tests/test_schema_scan.js` asserts that direction over all 2344 schemas in the
suite, and asserts the property has teeth by breaking the scan on purpose and
checking that the broken one is caught.

Across the suite the scan reports work on 335 schemas where normalization changes
334. One unnecessary clone in 2344.

### What the measurement got wrong first

The saving predicted here was about 660 µs, from timing a clone and two
serializations in isolation. The real saving is 2310 µs. The gap is item 2a: the
clone is much dearer than the proxy used to estimate it.

## 2a. The clone itself is 4.7x dearer than it needs to be

`_deepCloneWithSymbols` builds each object with `Object.create(null)`, then
`Object.defineProperty` for every key, then `Object.setPrototypeOf` back. On the same
132 KB registry:

| | |
|---|---|
| `_deepCloneWithSymbols` as written | 1190 µs |
| the same clone with plain assignment | 251 µs |

The null prototype looks deliberate: it is what stops a schema with a `__proto__` key
from reaching a setter during the copy. That is worth keeping. The
`Object.defineProperty` per key on top of it may be redundant, since an object with a
null prototype has no inherited setter for assignment to reach, but this is
prototype-pollution-adjacent code and the reasoning has to be checked rather than
assumed.

Item 1 took this off the path for almost every schema. It is still on the path for
the schemas that genuinely need normalizing, for `assertFormat: false`, and for the
vocabulary pass.

## 2. The registry is serialized again for the cache key

`compileCacheKey` walks the schema map and serializes every entry:

```js
for (const [id, s] of schemaMap) parts.push(id + '=' + JSON.stringify(s))
```

On the same registry that is another 221 µs, on top of the two serializations per
schema in item 1. The content genuinely has to be in the key, since two validators
can share a root schema and an `$id` while pointing that `$id` at different
documents, so this is not wrong. It is just the third and fourth time the same bytes
are produced during one construction.

Whatever caches the normalized form should be able to hand back its serialization
too, so the string is produced once and reused.

## 3. Construction cost, for reference

The figures in item 1 are this table. Before the scan, a validator with fifty
registered schemas cost 2.4 ms to construct before a single document was validated.
Cold start is the thing ata sells on edge runtimes, so that number mattered more than
the attention it had had. It is now 0.26 ms. Item 2 is what is left.

## 3a. The error path is four times slower than ajv's

The largest gap to other implementations is not in deciding whether a document is
valid. It is in saying why it is not.

Same schemas, same instances, all three libraries configured alike: format as an
annotation, no defaults, errors collected, no short circuit. Only the cases all three
compile and agree on. Draft 2020-12, 314 schemas, 1031 instances of which 467 are
invalid:

| | verdict only | errors read on every failure |
|---|---|---|
| ata | 0.128 ms | 0.740 ms |
| ajv | 0.191 ms | 0.170 ms |
| @exodus/schemasafe | 0.211 ms | 0.267 ms |

Reading `.errors` turns a 1.5x lead into a 4.3x deficit. Draft 7 is the same shape,
4.9x.

The lead in the first column is not a faster engine so much as a lazier one: ata does
not build error objects until they are read, and roughly half the suite's instances
are invalid, so the other two are doing work in that column that ata defers. Any
comparison which quotes one of these columns should say which.

Broken down over the invalid instances alone, against ajv with `allErrors`:

| | | |
|---|---|---|
| ajv, allErrors | 0.177 ms | 1.00x |
| ata, rich errors, the default | 0.752 ms | 4.24x |
| ata, `richErrors: false` | 0.542 ms | 3.05x |
| ata, `abortEarly: true` | 0.258 ms | 1.45x |
| ata, verdict only | 0.051 ms | 0.29x |

Rich enrichment, the code and documentation link and suggestion, is about a third of
it. The rest is the mechanism: a result object and a closure per failing validation,
then a pass that ranks and sorts, then a pass that maps every raw error into a new
enriched one. ajv writes into an array it already has.

### Remeasured on 2026-09-29, before 1.39.0

The same comparison rebuilt: official suite, Draft 2020-12, the cases all three
compile and agree on, formats as annotations, no defaults, all errors. The corpus
came out a little different, 306 schemas and 1064 instances of which 453 are
invalid. Node 25.2.1, ajv 8.20.0, @exodus/schemasafe 1.3.0, medians of three runs
of eleven interleaved rounds each:

| | verdict only | errors read on every failure |
|---|---|---|
| ata | 0.036 ms | 0.370 ms |
| ata, `richErrors: false` | | 0.266 ms |
| ata, `abortEarly: true` | | 0.083 ms |
| ajv | 0.061 ms | 0.071 ms |
| @exodus/schemasafe | 0.084 ms | 0.072 ms |

On these small schemas the gap is still there, about 5x with errors read, and
1.39.0 did not change it: this table measures the same for 1.38.0 within noise.
What 1.39.0 changed is the cost on large schemas and documents, where the error
function did work nobody read: on Uniswap's token list, rejecting the 1723-token
default list and reading its errors went from 2169 to 1352 us, against 1476 for ajv
with allErrors on the same machine. The structural cause here is unchanged: a
rejected document goes through the verdict function and then the error function,
and its errors are sorted and enriched when read. Enrichment is about 0.1 ms of the
0.37.

### What one round of optimization bought, and what it did not

A CPU profile put `schemaOrderRank` at 8.5% of the error path. It split the schema
path with two regular expressions per segment and then called
`Object.keys(node).indexOf(seg)` at every level, for every error of every failing
document, although the answer depends only on the schema and the path, neither of
which changes. Caching the rank per path, indexing the keys once per node, and
skipping the escape handling when a segment contains no tilde took that function from
8.5% to 1.4%.

The whole error path got 3.5% faster. Median of eleven interleaved runs.

That is the honest shape of this problem. There is no hot spot to remove. The cost is
spread across the garbage collector at 15%, the generated code, the enrichment, and
the per-failure result machinery, and closing a four-fold gap means redesigning that
pipeline rather than finding another `schemaOrderRank`. Worth knowing before anyone
promises it cheaply.

## 4. The serialized schema is scanned seven times

At compile time `this._schemaStr.includes(...)` runs seven times over the whole
serialized schema, at index.js lines 825, 851, 931, 932, 1208, 1209 and 1212, looking
for `json-schema.org/draft`, `$dynamicRef`, `$dynamicAnchor`, `unevaluatedProperties`,
`unevaluatedItems` and `propertyDependencies`.

This one is not measured. It is bounded by schema size and happens once per compile,
so on the numbers in item 3 it is unlikely to be the biggest term. It is listed
because it is obviously redundant, not because it is known to be expensive. One pass
could answer all seven, or the structural walk from item 1 could answer them on its
way past. Worth measuring before touching; it may not be worth the change.

## 5. Dispatch cost appears once there are many validators

The gap between `validate()` and `isValidObject()` is not the result object. In
isolation it is 4 to 5 ns. It grows with the number of distinct compiled validators
in play:

| distinct validators | validate | isValidObject | difference |
|---|---|---|---|
| 1 | 21.2 ns | 15.5 ns | 5.7 ns |
| 16 | 14.8 ns | 11.2 ns | 3.6 ns |
| 64 | 17.6 ns | 11.7 ns | 5.9 ns |
| 256 | 42.8 ns | 16.1 ns | 26.7 ns |
| 512 | 50.8 ns | 19.4 ns | 31.4 ns |

Both columns get worse past 256, and the gap between them grows about fivefold. This
is the same effect that killed the result-object optimization tried during the 1.7.x
work: a third generated function per schema made things worse at a hundred routes
even though it helped at thirty. More generated code objects, worse instruction
cache behaviour, and V8 giving up on call site caching sooner.

This matters for how ata is actually deployed. A server with 300 routes is past the
knee. There is no fix proposed here, only a shape of problem: per-schema generated
code is not free at scale, and an optimization measured on a handful of schemas can
be a regression on a real application. Anything tried here has to be measured at 256
and 512, not at 4.

## 6. A shipped claim was broader than its measurement (corrected)

The 1.7.4 changelog said rejecting through the buffer APIs "is now never dearer than
accepting". Measured:

| shape | accept | reject | ratio |
|---|---|---|---|
| small object, 2 fields | 129 ns | 278 ns | 2.16x |
| 1000 objects, bad element first | 14.4 µs | 3.2 µs | 0.23x |
| 1000 objects, bad element last | 14.1 µs | 14.4 µs | 1.02x |

The large-array rows hold up, and that is the shape the changelog measured. The small
object does not: rejecting still costs a bit over twice accepting, because there is no
bulk of parsing for an early exit to save. The improvement was real, the sentence
generalized past it.

The changelog entry has been narrowed to the shapes it was measured on. Making the
small-object reject path as cheap as accept is still open.

### Remeasured on 2026-12-30, with the 1.66.4 fixes

1.66.4 makes the buffer path check that the whole input is one JSON document in
UTF-8 before it answers yes. On the shapes below, the accepted documents of 41 bytes
and more pay for that check; the rejected ones and the 19 byte one do not. The
documents and schemas of the table above were not recorded, so these are new ones:
`isValid(Buffer)` with the addon, the same buffer on every call, Node 25.2.1, darwin
arm64, medians of nine interleaved rounds.

| shape | 1.66.3 | 1.66.4 |
|---|---|---|
| object, 2 fields, 19 bytes, accept | 134 ns | 128 ns |
| object, 2 fields, 21 bytes, reject | 132 ns | 127 ns |
| object, 2 fields, 41 bytes, accept | 68 ns | 93 ns |
| object, 2 fields, 42 bytes, reject | 65 ns | 61 ns |
| 1000 objects, 67 KB, accept | 42.2 µs | 69.8 µs |
| 1000 objects, 67 KB, bad element first | 11.8 µs | 10.9 µs |
| 1000 objects, 67 KB, bad element last | 42.3 µs | 42.3 µs |

The 1.66.3 column measured against itself in the same runs stayed within 1.6%. On
the 19 byte object rejecting costs the same as accepting, on 1.66.3 as well, so the
open item above is closed for that shape. Accepting is 1.36x dearer than on 1.66.3
for the 41 byte object and 1.66x for the 67 KB array. That is the price of not
answering yes to input that is not JSON.

## 7. ata's defaults do more work than its peers' defaults

Not waste, but it distorts every comparison, so it belongs on the list.

ata asserts `format` and applies `default` out of the box. ajv needs the `ajv-formats`
package and `useDefaults: true` for the same behaviour, and schemasafe is likewise
opt-in. Across the suite:

| dialect | ata defaults | `assertFormat: false, useDefaults: false` | ratio |
|---|---|---|---|
| 2020-12 | 189 ns | 101 ns | 1.87x |
| draft-07 | 89 ns | 53 ns | 1.68x |

Any benchmark that writes `new Validator(schema)` and compares against a plain `new
Ajv()` is asking ata to do strictly more per call. Where third-party numbers show schemasafe ahead of ata by 1.27x on 2020-12 and ajv
ahead by 1.26x on draft-07, both gaps are smaller than this configuration difference.

That is a thing to check against a given benchmark's configuration, not a conclusion
about it. The defaults themselves are a deliberate choice that suits the web
frameworks ata targets, and changing them is not proposed here.

## 8. The other side of that coin

For the same reason, one asymmetry runs in ata's favour and should be said out loud
wherever the above is said. ata builds error objects lazily, on `.errors` access. A
benchmark that reads only `.valid` never pays for them, while an implementation that
collects errors eagerly does, on every failing case, and roughly half the suite is
failing cases.

That is a real design advantage rather than a configuration mismatch, but a
comparison that quietly benefits from it is no better than one that quietly suffers
from item 7. Whichever access pattern a published number describes should be stated
next to it.

## 9. Known gaps left in `$vocabulary`, deliberately

Shipped in 1.8.0 and written down in the README, listed here so they are not
rediscovered as bugs:

- A meta-schema that requires a vocabulary ata does not recognise does not make ata
  refuse the schema. The specification says an implementation must refuse. ata
  evaluates it with every keyword applied, which is what it did before the feature
  existed. Turning silent acceptance into a hard failure is its own decision.
- A separate document reached through `$ref` keeps its own keywords rather than
  inheriting the referring dialect. Only the document naming the meta-schema is
  filtered.

---

## What is worth doing

Items 1 and 6 are done.

Item 2a next, if the prototype reasoning holds up. It is a contained change with a
measured 4.7x on a path that item 1 made rare but did not remove.

Item 5 is the most interesting and the least ready. There is no proposal worth trying
until someone can explain why both columns degrade past 256 validators, and the last
attempt in that area was reverted after being measured.

## 5. The verdict path: where the time is and what moved it

Measured 2026-08-28 on the official suite run as a benchmark, one prebuilt
validator per group, one pass over every instance, warm medians
(`benchmark/verdict-bench.md` has every figure and the commands). `validate().valid`
on master 1.9.0: 60 ns on 2020-12 against 78 for the next validator and 136 for
the one after; 43 on draft7 against 55 and 74.

The interpreter carried 22 percent of the cases and 41 percent of the time. The
same schemas measured alone cost 7 to 36 ns; in the suite loop they averaged 190.
The difference is not per-node work. The closure tree shares one body of closure
code across every validator, so every call site inside it sees hundreds of
targets and misses its inline cache; generated code does not, because each
validator owns its own. So the lever was to put fewer schemas on the closure
tree, not to make it do less.

The code generator now takes boolean subschemas in every position, recursive
`#/$defs/` references as named functions, and `additionalProperties` as a schema
under composition and `patternProperties`. Every group that moved got faster,
31 of 31 on 2020-12 and 28 of 28 on draft7, summed per-group time down 70
percent. Suite-wide, interleaved against master in one process, the figure did
not move outside the measurement's own noise of about 8 percent, because the
groups that moved were cheap ones and the loop's per-call overhead dominates.

Two things were measured and dropped. Length-bucketed key comparison for
`additionalProperties: false`: V8 interns property names, so each `!==` in the
chain is already a pointer compare. The `(schema, data)` cycle guard on `$ref`
steps: a 2.3x figure came from timing a cold build before a warm one; interleaved
it was 151 against 160 ns, no change.

The first of those two was right about the cost of one comparison and wrong
about the total, which took a year and an outside bug report to notice. A chain
of `n` comparisons runs per key of the document, so the work is quadratic in the
number of declared properties however cheap each compare is: a 1000-property
schema spent 75 us on a document where the same schema without the keyword took
3, and doubling the properties quadrupled that. Above 128 declared names the
generated code now reads a name lookup, a null-prototype object built once per
compiled function and read by an indexed loop over `Object.keys`. Below 128 the
chain stays, because there the two are the same within noise and the chain
allocates nothing.

Cross-process medians, one variant per process, properties of type string: 250
names 8.76 us against 5.49, 500 names 26.29 against 12.47. With the
per-property work removed so the membership test is all that is measured: 1000
names 77.3 us against 18.1, 2000 names 273.6 against 38.9. `for...in` over the
document instead of the indexed loop allocates no key array and was still about
a quarter slower at every size tried. The guard in
`tests/test_additional_properties_scaling.js` is structural, asserting on the
emitted source rather than on a wall-clock ratio: an earlier version of it
asserted a timing bound that the quadratic shape could pass and the fix could
fail.

`date` and `ipv4` format checks read the string once: 45.7 to 14.2 ns and 54.5 to
27.1 ns. `uuid` measured 57.3 against 59.4 and kept its regular expression.
