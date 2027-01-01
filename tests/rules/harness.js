'use strict'

// Runs a rule's matrix (tests/rules/<rule>.js) on every path scripts/gate.js
// knows and on the paths beside them, and gives back what differs.
//
// A rule is { name, schemas, documents, reference }: `schemas` is a list of
// rows with a `label`, a `schema` and, where it needs them, the documents
// `registered` beside it, `documents(row)` a list of [name, make],
// and `reference(row, document, fill)` the verdict by the rule itself, written
// without the package (`fill`: whether defaults are filled). The paths are
// held to the interpreted engine, and the interpreted engine to the reference.
// Verdicts are compared (validate().valid and the boolean check), and on a
// path that fills defaults the document afterwards. Error lists are not.
//
// A path that declines a schema is counted. A document is made anew for each
// call and never cloned: a clone has the ordinary prototype.

const path = require('node:path')

const ROOT = path.join(__dirname, '..', '..')
const J = (d) => JSON.stringify(d)
const THROWS = 'throws'

function same (a, b) {
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') return Object.is(a, b) || a === b
  const names = Object.getOwnPropertyNames(a)
  return Array.isArray(a) === Array.isArray(b) && names.length === Object.getOwnPropertyNames(b).length && names.every((k) => Object.prototype.hasOwnProperty.call(b, k) && same(a[k], b[k]))
}

// `twin`: the small twin on, which scripts/gate.js turns off for its process,
// so this run is without the gate's paths.
async function load (twin) {
  const gate = twin ? null : require(path.join(ROOT, 'scripts/gate.js'))
  const { Validator } = require(ROOT)
  const V = (s, more) => new Validator(s, more)
  const interpreted = (options) => (s, given) => { const v = V(s, { ...options, ...given, engine: 'interpreter' }); return (d) => v.validate(d).valid }
  const text = (f) => ({ json: true, build: f })
  const paths = {
    'first call': { build: (s, given) => ({ isValid: (d) => V(s, given).isValidObject(d), validate: (d) => V(s, given).validate(d).valid }) },
    'default options': { build: (s, given) => { const v = V(s, given); return { isValid: (d) => v.isValidObject(d), validate: (d) => v.validate(d).valid } } },
    'first call, JSON text': text((s, given) => ({ isValid: (d) => V(s, given).isValidJSON(J(d)), validate: (d) => V(s, given).validateJSON(J(d)).valid })),
    'isValid(Buffer)': text((s, given) => { const v = V(s, given); return { isValid: (d) => v.isValid(Buffer.from(J(d))), validate: (d) => v.isValid(Buffer.from(J(d) + ' '.repeat(9000))) } }),
    'isValid(string) and validateAndParse': text((s, given) => { const v = V(s, given); return { isValid: (d) => v.isValid(J(d)), validate: (d) => v.validateAndParse(Buffer.from(J(d))).valid } }),
    // The documents by addSchema() in place of the option; the calls after the
    // first eighty are answered by generated code.
    'addSchema': { build: (s, given) => { if (!given) return null; const v = V(s); for (const d of given.schemas) v.addSchema(d); return { isValid: (d) => v.isValidObject(d), validate: (d) => v.validate(d).valid } } },
    'addSchema, warm': { build: (s, given) => { if (!given) return null; const v = V(s); for (const d of given.schemas) v.addSchema(d); for (let i = 0; i < 80; i++) v.isValidObject(i % 2 ? {} : []); return { isValid: (d) => v.isValidObject(d), validate: (d) => v.validate(d).valid } } },
  }
  if (gate !== null) {
    await gate.loadIr()
    for (const [name, P] of Object.entries(gate.PATHS)) {
      // A path with options of its own is held to the interpreted engine with
      // the same options; one that registers the schema behind a $ref to the
      // reference the gate gives it.
      const options = interpreted(P.ref || {})
      const oracle = P.refMake ? (s, given) => { const v = P.refMake(s, given); return v === null ? options(s, given) : (d) => v.validate(d).valid } : options
      paths[name] = {
        json: P.json === true, fills: P.fills === true && !P.refMake, options: P.ref || {}, oracle,
        build: async (s, given) => { const p = await P.build(s, given, name); return p === null ? null : { isValid: (d) => p.isValid(d), validate: (d) => p.validate(d).valid } },
      }
    }
  }
  return { paths, interpreted, cleanup: () => { if (gate !== null) gate.cleanup() } }
}

// `diffs`: { path, row, document, says }; `apart`: where the interpreted
// engine and the reference part, by row.
async function run (rule, { paths, interpreted }) {
  const stats = {}; const diffs = []; const apart = new Map()
  let documents = 0; let comparisons = 0; let threw = 0
  for (const row of rule.schemas) {
    const given = row.registered && { schemas: row.registered }
    const docs = rule.documents(row); documents += docs.length
    const answers = new Map()
    // The interpreted engine's answers for a set of options. Where it throws
    // a path may throw, refuse the document or refuse the schema, and not
    // accept. It threw for a reference whose fragment does not decode, and
    // reads such a fragment as written now: `threw` counts the rows, and the
    // rule `pointer` has none.
    const answersOf = (make, key) => {
      if (!answers.has(key)) {
        let f; try { f = make(row.schema, given) } catch (e) { f = () => { throw e } }
        answers.set(key, docs.map(([, doc]) => { const d = doc(); let valid; try { valid = f(d) } catch { valid = THROWS } return { valid, after: d } }))
      }
      return answers.get(key)
    }
    for (const fill of [false, true]) {
      const got = answersOf(interpreted({ useDefaults: fill }), 'fill ' + fill)
      if (!fill && got.some((g) => g.valid === THROWS)) threw++
      docs.forEach(([name, doc], i) => { const want = rule.reference(row, doc(), fill); if ((got[i].valid === true) !== want) { const l = apart.get(row.label) || []; l.push(`${name}${fill ? ', defaults filled' : ''}: the rule says ${want}, the interpreted engine ${got[i].valid}`); apart.set(row.label, l) } })
    }
    for (const [name, P] of Object.entries(paths)) {
      const st = stats[name] || (stats[name] = { taken: 0, declined: 0, documents: 0, refused: 0 })
      const want = P.oracle ? answersOf(P.oracle, name) : answersOf(interpreted({}), 'default')
      let p; let threw = null
      try { p = await P.build(row.schema, given) } catch (e) { threw = String(e && e.message) }
      const throws = want.some((w) => w.valid === THROWS)
      // The gate gives null for a refusal of ata-validator/ir (`ir: ...`): what
      // is thrown there is an error a caller cannot tell from a fault.
      if (threw !== null && throws && !/^(?:ir |nodes)/.test(name)) { st.declined++; continue }
      if (threw !== null) { diffs.push({ path: name, row: row.label, document: '', says: 'building threw: ' + threw.slice(0, 120) }); continue }
      if (p === null) { st.declined++; continue }
      st.taken++
      docs.forEach(([dn, doc], i) => {
        st.documents++; comparisons++
        const d = doc(); let a; let b
        try { a = p.validate(d); b = p.isValid(doc()) } catch (e) { if (want[i].valid !== THROWS) diffs.push({ path: name, row: row.label, document: dn, says: 'threw: ' + String(e && e.message).slice(0, 120) }); return }
        if (want[i].valid === THROWS) { if (a || b) diffs.push({ path: name, row: row.label, document: dn, says: 'accepts where the interpreted engine throws' }); return }
        if (want[i].valid === false) st.refused++
        if (a !== want[i].valid || b !== want[i].valid) diffs.push({ path: name, row: row.label, document: dn, accepts: want[i].valid === false && (a === true || b === true), says: `the interpreted engine says ${want[i].valid}, validate ${a}, the boolean check ${b}` })
        else if (P.fills && !same(d, want[i].after)) diffs.push({ path: name, row: row.label, document: dn, says: `the document afterwards: ${J(d)}, the interpreted engine leaves ${J(want[i].after)}` })
      })
    }
  }
  return { name: rule.name, schemas: rule.schemas.length, documents, comparisons, paths: Object.keys(paths).length, stats, diffs, apart, threw }
}

module.exports = { load, run }
