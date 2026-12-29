# Stability policy

This document describes what 1.0 means for ata-validator and what you can rely on across releases.

## Semver

ata-validator follows semantic versioning. From 1.0.0 on:

- Breaking changes to any public API ship only in major releases.
- New features ship in minor releases and never change existing behavior.
- Patch releases fix bugs without changing documented behavior.

## What is public API

- The root export (`ata-validator`): `Validator` and its documented instance and static methods, `defineSchema`, `Infer`, `JSONSchema`, `validate`, `validateAsync`, `parseAsync`, `compile`, `parseJSON`, `createPaddedBuffer`, `toTypeScript`, `version`, `SIMDJSON_PADDING`, the renderers (`renderPretty`, `renderCompact`, `renderJSON`), and the Standard Schema V1 surface (`~standard`).
- The subpath exports: `ata-validator/t`, `ata-validator/build`, `ata-validator/compat`, `ata-validator/stream` (`RecordStream`, `streamValidator`, `validateStream`; since 1.62.0), `ata-validator/plan` and `ata-validator/plan-rich` (`fromPlan`; since 1.63.0) and `ata-validator/ir` (`tablePlan`, `tableModule`, `specialize`, `compileClosures`; since 1.63.0, experimental within 1.x, see below).
- The `ata` CLI commands and flags documented in the README, [build-cli.md](build-cli.md), [error-messages.md](error-messages.md), [choosing-a-path.md](choosing-a-path.md), [usage.md](usage.md) and [bun-aot.md](bun-aot.md).
- The error result shape and the error code registry (below).

Anything under `lib/`, `src/`, `include/`, or `deps/` is internal. Reaching into internals is not covered by semver.

## Error codes

Error codes (`ATA1001` through `ATA9002`) are locked: a code is never deleted, renamed, or reassigned to a different meaning. Retired codes are marked deprecated in the registry and keep their permalink at `https://ata-validator.com/e/<CODE>`. The lock is enforced in CI (`tests/test_error_codes_lock.js`).

## Deprecation policy

APIs are deprecated in a minor release before removal in the next major:

1. A minor release adds an `@deprecated` JSDoc tag and, where practical, a one-time runtime DeprecationWarning naming the replacement.
2. The following major release removes the API. The changelog and a migration note document the replacement.

Example: the instance methods `toStandalone()`/`toStandaloneModule()` were deprecated in 0.22.0 and removed in 1.0.0 in favor of the `ata-validator/build` functions.

## Spec coverage

ata-validator targets JSON Schema Draft 2020-12, and reads Draft 2019-09, draft-07, draft-06 and draft-04 by rewriting them to it. Against the full official suite with nothing excluded it passes 1402 of 1402 Draft 2020-12 cases, 1372 of 1372 Draft 2019-09 cases, 1036 of 1036 Draft 7 cases, 942 of 942 draft-06 cases, 723 of 723 draft-04 cases and 1369 of 1369 cases of the v1 dialect, the same with code generation blocked; `npm run test:suite` reproduces all six and would name any failure. Known limitations are documented in [supported-keywords.md](supported-keywords.md#known-limitations) and are considered scope decisions, not bugs, for the 1.x line.

## Compiled output

A module emitted by `toStandaloneModule`, `bundleStandalone` or
`bundleCompact` agrees with the runtime `Validator` of the same version on
the verdict for every document. The emitters decline or degrade loudly
where they cannot prove equivalence, and the differential test that holds
both engines to the same answers runs in every CI build. A compiled module
also exports `schemaHash` so a build can detect that its artifact no longer
matches the schema it came from, and `ataVersion` so it can detect that the
ata which wrote it is no longer the one installed. Both are needed: an
upgrade with no schema change leaves the hash matching, so the hash on its
own reads a module from an older ata as current.

## The IR compiler

`ata-validator/ir` and `ata-validator/kernels` are new in 1.63.0 and are
experimental within 1.x: `specialize()`, `compileClosures()`, `tableModule()`
and `tablePlan()` on `ata-validator/ir`, and `fromPlan()` on
`ata-validator/plan`, are the documented entry points (see
[docs/ir.md](ir.md) and [docs/API.md](API.md)), and what they accept, the
options they take and the schemas they refuse may change in a minor
release. `nodeModule()`, `nodeChunk()` and `nodesKernel()` on `ata-validator/ir` and
the kernel `ata-validator/nodes` are new in 2.0 and experimental in the same way; the
names a nodes module imports from the kernel are a contract only with the version that
wrote it. A plan carries its own version (`v: 1`) and the ata-validator that
wrote it, and `fromPlan` refuses a plan of another version. The intermediate representation itself (`front()`, `emitIR()`) is
internal.

A module that `specialize()` writes imports its helpers from
`ata-validator/kernels` by name, and those names are a contract only with the
version that wrote it. `@ata-project/unplugin` writes the modules at every
build from the installed version, so they always match; a module written once
and kept should be written again after an upgrade, as with any compiled
output (it carries no `ataVersion` of its own yet).

Both backends are held to the runtime `Validator` of the same version by the
official test suite in every dialect, the SchemaStore differential and a
generated-document differential, all in CI; the differences that remain are
listed in docs/ir.md.

## Platform support

Native prebuilds ship as `@ata-validator/native-*` packages for linux x64/arm64 (glibc and musl), macOS arm64 and x64, and windows x64. From 2.0 they are an opt-in: `npm install @ata-validator/native` installs the one for the platform, and nothing installs them by default. Every other platform, and every install without the opt-in, runs the pure-JS engine. The core package contains no binaries.

Node.js 20 or newer is required as of 1.0.0.
