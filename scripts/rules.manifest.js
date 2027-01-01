'use strict';

// Rules that more than one engine or writer needs, each with the one file
// that holds it, the copies made of it, the matrix that holds every path to
// it, and the places that read or write the same text for another reason.
// tests/test_rule_copies.js fails on a copy that is not listed here;
// tests/test_rules_matrix.js runs the matrices.
//
// `text` is what a copy written by hand looks like, `scope` the directories and
// files searched. A place listed in `elsewhere` names its line, or how many of
// the file's lines hold the text.
module.exports = [
  {
    name: 'literal',
    what: 'a schema value written into a module as source: JSON text, or JSON.parse of it where a member is named __proto__',
    source: 'lib/ir/json-literal.mjs',
    copies: [],
    matrix: 'tests/rules/literal.js',
    scope: ['lib/ir'],
    // A `lit` of its own, or the value of a schema put into the text directly.
    text: [/\blit\s*=(?!=)[^\n]*JSON\.stringify/, /\$\{JSON\.stringify\((?:ir\.|schema|val\b|value\b|n\.v\b|s\.)/],
    elsewhere: [
      { file: 'lib/ir/table.mjs', line: 'const lit = json ? JSON.stringify : jsonLiteral', why: 'a plan is JSON text and is read by JSON.parse, which makes a member of any name' },
    ],
  },
  {
    name: 'pointer',
    what: 'which schema a JSON Pointer in a $ref names: the fragment decoded whole, or taken as written where it does not decode, split at `/`, then ~1 and ~0, and a name Object.prototype has only where the node holds it',
    source: 'lib/interpreter-core.js',
    // Written by scripts/gen-engine-shared.js from the marked block.
    copies: ['lib/engine-shared.js', 'lib/engine-shared-core.js'],
    matrix: 'tests/rules/pointer.js',
    scope: ['lib', 'compat.js', 'index.js', 'build.js'],
    // The parts of a pointer read, or a definition read by the name in a $ref.
    text: [/\.replace\(\/~1\/g/, /decodeURIComponent\(/, /[dD]efs\[(?:m|local)\[1\]\]/],
    elsewhere: [
      // The rule again, where importing the source costs bytes or loads the
      // interpreted engine. A name Object.prototype has is found only where
      // the node holds it, as in the source; the matrix and
      // tests/test_ref_inherited_names.mjs hold them to it.
      { file: 'lib/core/table/engine.mjs', lines: 2, why: 'the 6 KB browser core, which loads no other engine; written short' },
      { file: 'lib/core/table/pieces/resources.mjs', lines: 1, why: "splits a reference; the walk is the core's" },
      { file: 'lib/validator-core.js', lines: 4, why: "two read an error's schemaPath; the other two are the walk of coercion and trimming, which works on documents with no engine built, and its decoding of the fragment" },
      { file: 'lib/kernels/preprocess.mjs', lines: 3, why: 'written from lib/validator-core.js by scripts/gen-kernels-preprocess.js' },
      { file: 'lib/validator-small.js', lines: 2, why: 'the same walk of coercion and trimming, for the 2.0 Validator' },
      { file: 'lib/validator-full.js', lines: 2, why: 'written from lib/validator-small.js by scripts/gen-validator-full.js' },
      { file: 'lib/core/pre.js', lines: 2, why: 'written from lib/validator-full.js by scripts/gen-web-pre.js' },
      { file: 'lib/compat-errors.js', lines: 2, why: 'places an error in the schema after the verdict; also walks data' },
      { file: 'lib/js-compiler.js', lines: 8, why: 'reads definitions through defOf, behind refResolves, without loading the interpreted engine for a schema whose references are plain; its walks from the root follow own members only and otherwise write no code' },
      { file: 'lib/js-compiler-errors.js', lines: 1, why: 'behind defOf of lib/js-compiler.js' },
      { file: 'lib/ts-gen.js', lines: 1, why: 'names a type for a definition; loads no engine' },
      { file: 'lib/describe-schema.js', lines: 1, why: 'describes a definition; loads no engine' },
      // Own members only. What they do not find they decline, refuse or leave
      // as written, so an inherited definition costs the shortcut and not the
      // answer. Reading more would change which schemas get code.
      { file: 'lib/ir/nodes.mjs', lines: 2, why: 'own members, and refuses the schema otherwise' },
      { file: 'lib/scan-compiler.js', lines: 1, why: 'own members, and no scanner otherwise' },
      { file: 'lib/clone-emit.js', lines: 2, why: 'own members, and no clone function otherwise' },
      { file: 'lib/strict-check.js', lines: 1, why: 'own members, and strict mode reports the reference otherwise' },
      { file: 'lib/draft7.js', lines: 3, why: 'rewrites what a reference reaches in a copy of own members; readFragment writes a local reference in the one spelling the places below read alike, by the rule of the source' },
      { file: 'lib/schema-order.js', lines: 2, why: 'own members; the order of errors, asked for every error' },
      { file: 'lib/kernels/rank.mjs', lines: 2, why: 'written from lib/schema-order.js by scripts/gen-kernels-rank.js' },
      { file: 'lib/local-refs.js', lines: 2, why: 'own members, for the defaults and removal passes of modules, which carry no engine' },
      { file: 'lib/kernels/local-refs.mjs', lines: 2, why: 'written from lib/local-refs.js by scripts/gen-kernels-cjs.js' },
      { file: 'lib/defaults-safety.js', lines: 2, why: 'own members, and the default is not proven safe otherwise' },
      { file: 'lib/bun-target.js', lines: 3, why: 'own members, and the schema is left to the ordinary output otherwise' },
      { file: 'lib/verify.js', lines: 4, why: 'own members; makes documents for `ata verify`' },
      { file: 'lib/output-format-impl.js', lines: 2, why: 'own members; places a unit of toOutput() after the verdict' },
      { file: 'compat.js', lines: 3, why: 'own members; fills defaults through registered documents, and points a fragment elsewhere' },
      { file: 'lib/aot-build.js', lines: 2, why: 'which definitions a module keeps; one that is not there adds nothing' },
      { file: 'lib/schema-strip.js', lines: 2, why: "asks whether a reference's text passes a dropped keyword; no walk" },
      // Pointers that are not references: into a document, or the schemaPath
      // or instancePath of an error an engine made.
      { file: 'lib/ir/run.mjs', lines: 1, why: "the last name of an error's schemaPath" },
      { file: 'lib/aot-impl.js', lines: 1, why: "an error's schemaPath" },
      { file: 'lib/diagnose.js', lines: 2, why: "an error's paths" },
      { file: 'lib/error-messages.js', lines: 1, why: "an error's schemaPath" },
      { file: 'lib/features/verbose.js', lines: 1, why: "an error's schemaPath" },
      { file: 'lib/core/table/entry.mjs', lines: 1, why: "an issue's path" },
      { file: 'lib/standard-schema.js', lines: 1, why: "an issue's path" },
      { file: 'lib/kernels/custom.mjs', lines: 2, why: 'a pointer into data' },
      { file: 'lib/pointer.js', lines: 1, why: 'a pointer into data' },
      { file: 'lib/public-api.js', lines: 1, why: 'a pointer into data' },
      { file: 'index.js', lines: 1, why: 'a pointer into data' },
      { file: 'lib/render-shared.js', lines: 1, why: 'a pointer into data' },
    ],
  },
];
