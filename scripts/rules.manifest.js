'use strict';

// Rules that more than one engine or writer needs, each with the one file
// that holds it, the copies made of it, the matrix that holds every path to
// it, and the places that read or write the same text for another reason.
// tests/test_rule_copies.js fails on a copy that is not listed here;
// tests/test_rules_matrix.js runs the matrices.
//
// `text` is what a copy written by hand looks like. `scope` is the directory
// searched: lib/ir for now.
module.exports = [
  {
    name: 'literal',
    what: 'a schema value written into a module as source: JSON text, or JSON.parse of it where a member is named __proto__',
    source: 'lib/ir/json-literal.mjs',
    copies: [],
    matrix: 'tests/rules/literal.js',
    scope: 'lib/ir',
    // A `lit` of its own, or the value of a schema put into the text directly.
    text: [/\blit\s*=(?!=)[^\n]*JSON\.stringify/, /\$\{JSON\.stringify\((?:ir\.|schema|val\b|value\b|n\.v\b|s\.)/],
    elsewhere: [
      { file: 'lib/ir/table.mjs', line: 'const lit = json ? JSON.stringify : jsonLiteral', why: 'a plan is JSON text and is read by JSON.parse, which makes a member of any name' },
    ],
  },
  {
    name: 'pointer',
    what: 'which schema a JSON Pointer in a $ref names: the fragment decoded whole, split at `/`, then ~1 and ~0',
    source: 'lib/interpreter-core.js',
    // Written by scripts/gen-engine-shared.js from the marked block.
    copies: ['lib/engine-shared.js', 'lib/engine-shared-core.js'],
    matrix: 'tests/rules/pointer.js',
    scope: 'lib/ir',
    text: [/\.replace\(\/~1\/g/, /decodeURIComponent\(/],
    elsewhere: [
      { file: 'lib/ir/nodes.mjs', line: 'try { path = decodeURIComponent(r) }', why: 'follows own members only and refuses the schema otherwise' },
      { file: 'lib/ir/nodes.mjs', line: "let seg = raw.replace(/~1/g, '/').replace(/~0/g, '~')", why: 'the same walk' },
      { file: 'lib/ir/run.mjs', line: "const last = sp.slice(sp.lastIndexOf('/') + 1).replace(/~1/g, '/').replace(/~0/g, '~')", why: "reads the last name of an error's schemaPath, not a reference" },
    ],
  },
];
