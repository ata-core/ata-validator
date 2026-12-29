// What the web engine's tests read: every schema of the official suite, six
// dialects, with its documents, and every schema of a SchemaStore checkout
// with its sample documents and copies of them changed in one place.
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)
export const suite = require('./suite-loader.js')

export const attempt = (f) => { try { return { v: f() } } catch (e) { return { e } } }
export const clone = (d) => { try { return structuredClone(d) } catch { return d } }
export const show = (d) => { try { return String(JSON.stringify(d)).slice(0, 80) } catch { return typeof d } }
// Both verdicts and every field of every error, in order; or the kind of throw.
export const answer = (v, d) => { try { const r = v.validate(clone(d)); return JSON.stringify([r.valid, r.valid ? [] : r.errors, v.isValid(clone(d))]) } catch (e) { return 'threw ' + e.constructor.name } }
export const verdict = (v, d) => { try { return JSON.stringify([v.validate(clone(d)).valid, v.isValid(clone(d))]) } catch (e) { return 'threw ' + e.constructor.name } }

// Documents JSON cannot hold, and names of the schema that are inherited,
// undefined or not enumerable.
export function extraDocs (schema) {
  const out = [[], [{}], [[1], { x: 1 }], {}, null, 0, 'x', true, NaN, Infinity, undefined]
  if (schema && typeof schema === 'object' && schema.properties && typeof schema.properties === 'object') {
    const ks = Object.keys(schema.properties)
    if (ks.length) out.push(Object.create({ [ks[0]]: 1 }), { [ks[0]]: undefined }, Object.defineProperty({}, ks[0], { value: [], enumerable: false }), Object.assign([1], { [ks[0]]: {} }))
  }
  return out
}

export function * suiteCases () {
  for (const dialect of Object.keys(suite.DIALECTS)) {
    for (const sel of [{ which: 'all' }, { dir: 'optional', which: 'assertion' }, { dir: 'optional', only: (f) => f === 'non-bmp-regex.json' }]) {
      for (const g of suite.cases(dialect, sel)) yield { label: `${dialect}/${g.file}: ${g.description}`, schema: g.schema, schemas: g.externalSchemas ? suite.registry(g) : undefined, docs: g.tests.map((t) => t.data) }
    }
  }
}

export function * schemaStoreCases (root) {
  let seed = 11
  const rnd = (n) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return (seed >>> 12) % n }
  const BAD = ['', ' ', 'not a uri', 'x y', '2026-13-45', '::::', 'a..b', '-x-', '9'.repeat(40)]
  const mutate = (doc) => {
    const c = structuredClone(doc); const slots = []
    const walk = (n, depth) => { if (depth > 7 || n === null || typeof n !== 'object') return; for (const k of Object.keys(n)) { slots.push([n, k]); walk(n[k], depth + 1) } }
    walk(c, 0)
    if (slots.length === 0) return 12345
    const [o, k] = slots[rnd(slots.length)]; const r = rnd(9)
    if (r === 0) o[k] = 12345
    else if (r === 1) o[k] = 'zz'
    else if (r === 2) o[k] = null
    else if (r === 3) o[k] = [1, 'a']
    else if (r === 4) o[k] = { bogus: 1 }
    else if (r === 5) { if (Array.isArray(o)) o.splice(+k, 1); else delete o[k] } else if (r === 6) { if (!Array.isArray(o)) o['zzUnknown' + rnd(9)] = true } else if (r === 7 && typeof o[k] === 'string') o[k] = BAD[rnd(BAD.length)]
    else o[k] = o[k] !== true
    return c
  }
  const dir = path.join(root, 'src/schemas/json')
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.json')).sort()) {
    const name = f.slice(0, -5)
    const s = attempt(() => JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')))
    if (s.e) continue
    const docs = []
    for (const t of ['src/test', 'src/negative_test']) {
      const td = path.join(root, t, name)
      if (!fs.existsSync(td)) continue
      for (const x of fs.readdirSync(td).filter((x) => x.endsWith('.json'))) { const d = attempt(() => JSON.parse(fs.readFileSync(path.join(td, x), 'utf8'))); if (!d.e) docs.push(d.v) }
    }
    const changed = []
    for (const d of docs) for (let i = 0; i < 3; i++) changed.push(mutate(d))
    yield { label: 'schemastore/' + name, schema: s.v, docs: docs.concat(changed, [{}, [], null, 0, 'x', true]) }
  }
}
// `--schemastore <dir>` on a test's command line.
export const schemaStoreDir = () => { const i = process.argv.indexOf('--schemastore'); return i < 0 ? null : process.argv[i + 1] }

// Whether an engine's refusals are exact. For every schema: pieces are
// registered as the refusals name them until it builds, which is what load()
// does; then every document has the verdict `full` gives it, with every piece;
// and with any one piece of the set withheld the schema is refused again.
//   full(case)          the engine with every piece, or throws
//   build(case, names)  the engine with the pieces named, or throws
//   named(message)      the piece a refusal names, or null
//   carries             piece -> the pieces it brings with it
export function account (cases, { full, build, named, first = [], carries = {} }) {
  const st = { schemas: 0, alone: 0, refused: 0, builds: 0, still: 0, docs: 0, pieces: {} }
  const wrong = []
  for (const c of cases) {
    st.schemas++
    const ref = attempt(() => full(c))
    if (ref.e && !/^ata2:/.test(ref.e.message)) continue
    const have = first.slice()
    let b
    for (;;) {
      b = attempt(() => build(c, have))
      if (!b.e) break
      const n = named(String(b.e.message))
      if (n === null || have.includes(n)) break
      have.push(n)
    }
    have.length > first.length ? st.refused++ : b.e || st.alone++
    if (b.e) { st.still++; if (!ref.e) wrong.push(`${c.label}: refused with [${have}]: ${b.e.message}; built with every piece`); continue }
    st.builds++
    for (const n of have) st.pieces[n] = (st.pieces[n] || 0) + 1
    if (ref.e) { wrong.push(`${c.label}: built with [${have}], refused with every piece: ${ref.e.message}`); continue }
    for (const d of c.docs) { st.docs++; if (verdict(b.v, d) !== verdict(ref.v, d)) wrong.push(`${c.label}: verdict differs with [${have}] on ${show(d)}`) }
    for (const n of have) {
      if (first.includes(n) || have.some((x) => carries[x] && carries[x].includes(n))) continue
      const t = attempt(() => build(c, have.filter((x) => x !== n)))
      if (!t.e) wrong.push(`${c.label}: builds without ${n} of [${have}]`)
      else if (!/^ata2:/.test(t.e.message)) wrong.push(`${c.label}: without ${n} of [${have}] throws ${t.e.message}`)
    }
  }
  return { st, wrong }
}
