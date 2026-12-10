'use strict'

// unevaluatedItems or unevaluatedProperties beside branches that evaluate
// different items or names. What a branch evaluates counts only when that
// branch passes. Generated code took the largest prefix any branch could
// evaluate when the branches sat one level down (an allOf holding the oneOf),
// and accepted an item only a failing branch would have evaluated.
//
// The family, generated: each keyword, false or a schema nothing passes; the
// branches under oneOf, anyOf, if/then/else, or each of those inside an allOf;
// for items, the second branch evaluating more through prefixItems, items or
// contains; for names, the branches evaluating different names through
// properties, patternProperties or additionalProperties. Documents: one that
// each branch accepts, one that only the union of the branches would accept,
// and one no branch accepts. Every path tests/test_unevaluated_recursive.js
// runs answers each, held to the answer written here and to the interpreter.
//
//   node tests/test_unevaluated_branches.js [--report]

const { runAsTest } = require('./test_unevaluated_recursive.js')

const D2020 = 'https://json-schema.org/draft/2020-12/schema'
const CLOSERS = { false: () => false, '{ not: {} }': () => ({ not: {} }) }

// Branch A accepts a first item 'A' and evaluates that item; branch B accepts
// a first item 'B' and evaluates more. `cond` is the if-condition that picks A.
const ITEM_FORMS = {
  prefixItems: { A: () => ({ prefixItems: [{ const: 'A' }] }), B: () => ({ prefixItems: [{ const: 'B' }, true] }) },
  items: { A: () => ({ prefixItems: [{ const: 'A' }] }), B: () => ({ prefixItems: [{ const: 'B' }], items: {} }) },
  contains: { A: () => ({ prefixItems: [{ const: 'A' }] }), B: () => ({ prefixItems: [{ const: 'B' }], contains: { const: 'x' } }) },
}
const ITEM_DOCS = [[['A'], true, 'branch A'], [['B', 'x'], true, 'branch B'], [['A', 'x'], false, 'only the union'], [['C'], false, 'no branch']]
const ITEM_COND = () => ({ prefixItems: [{ const: 'A' }] })

// Branch A has tag 'A' and evaluates `a`; branch B has tag 'B' and evaluates
// `b` (or every name, through additionalProperties).
const tagged = (t, extra) => ({ properties: { tag: { const: t }, ...(extra.properties || {}) }, required: ['tag'], ...(extra.rest || {}) })
const PROP_FORMS = {
  properties: { A: () => tagged('A', { properties: { a: true } }), B: () => tagged('B', { properties: { b: true } }), docs: [[{ tag: 'A', a: 1 }, true, 'branch A'], [{ tag: 'B', b: 1 }, true, 'branch B'], [{ tag: 'A', b: 1 }, false, 'only the union'], [{ tag: 'C' }, false, 'no branch']] },
  patternProperties: { A: () => tagged('A', { rest: { patternProperties: { '^a': true } } }), B: () => tagged('B', { rest: { patternProperties: { '^b': true } } }), docs: [[{ tag: 'A', a1: 1 }, true, 'branch A'], [{ tag: 'B', b1: 1 }, true, 'branch B'], [{ tag: 'A', b1: 1 }, false, 'only the union'], [{ tag: 'C' }, false, 'no branch']] },
  additionalProperties: { A: () => tagged('A', {}), B: () => tagged('B', { rest: { additionalProperties: true } }), docs: [[{ tag: 'A' }, true, 'branch A'], [{ tag: 'B', b: 1 }, true, 'branch B'], [{ tag: 'A', b: 1 }, false, 'only the union'], [{ tag: 'C' }, false, 'no branch']] },
}
const PROP_COND = () => ({ properties: { tag: { const: 'A' } }, required: ['tag'] })

const HOLDERS = {
  oneOf: (A, B) => ({ oneOf: [A, B] }),
  anyOf: (A, B) => ({ anyOf: [A, B] }),
  'if/then/else': (A, B, cond) => ({ if: cond, then: A, else: B }),
}
for (const k of Object.keys(HOLDERS)) { const h = HOLDERS[k]; HOLDERS['allOf of ' + k] = (A, B, cond) => ({ allOf: [h(A, B, cond)] }) }

const FAMILY = []
for (const closer of Object.keys(CLOSERS)) {
  for (const holder of Object.keys(HOLDERS)) {
    for (const [form, f] of Object.entries(ITEM_FORMS)) {
      FAMILY.push({ label: `unevaluatedItems: ${closer} | ${holder} | ${form}`, schema: { $schema: D2020, type: 'array', ...HOLDERS[holder](f.A(), f.B(), ITEM_COND()), unevaluatedItems: CLOSERS[closer]() }, docs: ITEM_DOCS.map(([d, want, tag]) => ({ d, want, tag })) })
    }
    for (const [form, f] of Object.entries(PROP_FORMS)) {
      FAMILY.push({ label: `unevaluatedProperties: ${closer} | ${holder} | ${form}`, schema: { $schema: D2020, type: 'object', ...HOLDERS[holder](f.A(), f.B(), PROP_COND()), unevaluatedProperties: CLOSERS[closer]() }, docs: f.docs.map(([d, want, tag]) => ({ d, want, tag })) })
    }
  }
}

module.exports = { FAMILY }

if (require.main === module) runAsTest(FAMILY, __filename, 'test_unevaluated_branches')
