'use strict'
// docs/COMPOSITION.md: ns per request for three ways of reusing a composed validator.
// node benchmark/bench_composition_cache.js <compose|root|validator> [tree]
const { Validator } = require(require('path').resolve(process.argv[3] || require('path').join(__dirname, '..')))
const mode = process.argv[2]
const D = 'https://json-schema.org/draft/2020-12/schema'
const NAMES = ['identity', 'pricing', 'dimensions', 'seo', 'media', 'stock']
const MODULES = Object.fromEntries(NAMES.map((n) => [n, { type: 'object', properties: { a: { type: 'string' }, b: { type: 'integer' }, c: { type: 'string', minLength: 1 }, d: { type: 'boolean' } }, required: ['a', 'b'], additionalProperties: false }]))
const compose = (names) => ({ $schema: D, type: 'object', properties: Object.fromEntries(names.map((n) => [n, MODULES[n]])), required: names, additionalProperties: false })
const roots = new Map(), validators = new Map()
const keyOf = (names) => names.slice().sort().join('|')
const get = {
  compose: (names) => new Validator(compose(names)),
  root: (names) => { const k = keyOf(names); let r = roots.get(k); if (!r) roots.set(k, r = compose(names)); return new Validator(r) },
  validator: (names) => { const k = keyOf(names); let v = validators.get(k); if (!v) validators.set(k, v = new Validator(compose(names))); return v },
}[mode]
const sets = [NAMES, NAMES.slice(0, 3), NAMES.slice(2)]
const docOf = (names) => Object.fromEntries(names.map((k) => [k, { a: 'x', b: 1, c: 'y', d: true }]))
const docs = sets.map(docOf)
let k = 0
const run = (n) => { const t = process.hrtime.bigint(); for (let i = 0; i < n; i++) { const j = i % 3; if (get(sets[j]).validate(docs[j]).valid) k++ } return Number(process.hrtime.bigint() - t) / n }
const n = mode === 'compose' ? 2000 : 300000
run(n); const xs = []; for (let r = 0; r < 7; r++) xs.push(run(n)); xs.sort((a, b) => a - b); console.log(xs[3].toFixed(1))
