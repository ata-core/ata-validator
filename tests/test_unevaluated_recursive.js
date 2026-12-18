'use strict'

// unevaluatedProperties or unevaluatedItems beside an applicator whose member
// is a recursive reference (issue #161). The generated code took what such a
// reference evaluates as nothing, and refused valid documents, while the
// interpreted engine answered right.
//
// The family, generated: each of the two keywords, false or a schema nothing
// passes, with the reference held by allOf, anyOf, oneOf, if/then, standing
// beside the keyword, or an allOf in an allOf; the reference written as
// `$ref: '#'`, a `$ref` to a definition, to the root's `$id`, to an
// `$anchor`, a `$dynamicRef` to a `$dynamicAnchor`, and 2019-09's
// `$recursiveRef`; documents one to three levels deep, each valid, with one
// key or item nothing evaluates at the deepest level, and with a value of the
// wrong type there. Every path scripts/gate.js lists answers each
// document, with the 2.0 entries and code generation blocked (a child process
// of this file), and each answer is held to what the test says the document
// is, written here without asking any engine, and to the interpreted engine.
//
//   node tests/test_unevaluated_recursive.js            every path
//   node tests/test_unevaluated_recursive.js --no-eval  the Validator alone,
//                                                       eval and new Function blocked

// The default Validator here is the generated code from its first call, as in
// the other tests that hold it to the interpreter.
process.env.ATA_NO_SMALL_TWIN = '1'
const path = require('node:path')
const fs = require('node:fs')
const ROOT = path.join(__dirname, '..')
const NO_EVAL = process.argv.includes('--no-eval')

if (NO_EVAL) {
  process.env.ATA_NO_NATIVE = '1'
  const Real = Function
  globalThis.eval = () => { throw new EvalError('eval is blocked') }
  Object.defineProperty(globalThis, 'Function', {
    value: new Proxy(Real, {
      construct () { throw new EvalError('new Function is blocked') },
      apply (t, self, args) { if (args.length > 0) throw new EvalError('Function(source) is blocked'); return Reflect.apply(t, self, args) },
    }),
    writable: true,
    configurable: true,
  })
}

const D2020 = 'https://json-schema.org/draft/2020-12/schema'
const D2019 = 'https://json-schema.org/draft/2019-09/schema'
const ID = 'https://example.com/tree'

const KINDS = ['unevaluatedProperties', 'unevaluatedItems']
const HOLDERS = {
  allOf: (r) => ({ allOf: [r] }),
  anyOf: (r) => ({ anyOf: [r] }),
  oneOf: (r) => ({ oneOf: [r] }),
  'if/then': (r) => ({ if: {}, then: r }),
  beside: (r) => ({ ...r }),
  'allOf in allOf': (r) => ({ allOf: [{ allOf: [r] }] }),
}
// Each kind of reference: the reference, and the root that holds the tree
// node `n` so that the reference names it.
const REFS = {
  "$ref '#'": { ref: () => ({ $ref: '#' }), root: (n) => ({ $schema: D2020, ...n }) },
  '$ref to $defs': { ref: () => ({ $ref: '#/$defs/node' }), root: (n) => ({ $schema: D2020, $defs: { node: n }, $ref: '#/$defs/node' }) },
  '$ref to $id': { ref: () => ({ $ref: ID }), root: (n) => ({ $schema: D2020, $id: ID, ...n }) },
  '$ref to $anchor': { ref: () => ({ $ref: '#node' }), root: (n) => ({ $schema: D2020, $anchor: 'node', ...n }) },
  $dynamicRef: { ref: () => ({ $dynamicRef: '#node' }), root: (n) => ({ $schema: D2020, $id: ID, $dynamicAnchor: 'node', ...n }) },
  '$recursiveRef (2019-09)': { ref: () => ({ $recursiveRef: '#' }), root: (n) => ({ $schema: D2019, $id: ID, $recursiveAnchor: true, ...n }), d2019: true },
}

// The tree node. Properties: `{ value, parent }`, the parent closed by the
// keyword beside the reference back to the node. Items: an object whose
// `list` is an array closed the same way; the node read as an array has an
// integer first and a node second.
// `closer`: the keyword's value, false or a schema nothing passes, which the
// generators write as a different check.
const CLOSERS = { false: () => false, '{ not: {} }': () => ({ not: {} }) }
function node (kind, holder, refKind, closer) {
  const r = REFS[refKind]
  const closed = { ...HOLDERS[holder](r.ref()), [kind]: CLOSERS[closer]() }
  if (kind === 'unevaluatedProperties') return { type: 'object', properties: { value: { type: 'integer' }, parent: closed } }
  const second = r.ref()
  const tuple = r.d2019 ? { items: [{ type: 'integer' }, second] } : { prefixItems: [{ type: 'integer' }, second] }
  return { type: ['object', 'array'], properties: { list: closed }, ...tuple }
}

// The documents, with the answer the specification gives. Properties: a chain
// of `depth` parents; the deepest one gets a key nothing declares, or a string
// value. Items: a chain of `depth` lists; the deepest gets a third item no
// keyword evaluates, or a string first item.
function docs (kind) {
  const out = []
  for (let depth = 1; depth <= 3; depth++) {
    for (const [tag, want] of [['valid', true], ['unevaluated extra', false], ['wrong type', false]]) {
      let d
      if (kind === 'unevaluatedProperties') {
        d = { value: depth }
        if (tag === 'unevaluated extra') d.extra = 1
        if (tag === 'wrong type') d.value = 'a'
        for (let i = depth - 1; i >= 0; i--) d = { value: i, parent: d }
      } else {
        d = tag === 'wrong type' ? ['a'] : tag === 'unevaluated extra' ? [depth, {}, 'x'] : [depth]
        for (let i = depth - 1; i >= 1; i--) d = [i, { list: d }]
        d = { list: d }
      }
      out.push({ d, want, tag: `depth ${depth}, ${tag}` })
    }
  }
  return out
}

const FAMILY = []
for (const kind of KINDS) for (const closer of Object.keys(CLOSERS)) for (const holder of Object.keys(HOLDERS)) for (const refKind of Object.keys(REFS)) {
  FAMILY.push({ label: `${kind}: ${closer} | ${holder} | ${refKind}`, schema: REFS[refKind].root(node(kind, holder, refKind, closer)), docs: docs(kind) })
}

const { Validator } = require(ROOT)
const clone = (d) => JSON.parse(JSON.stringify(d))
const refused = (e) => /^ata2:/.test(String(e && e.message))

// The Validator's own methods, one path each.
function validatorPaths (V, prefix, opts) {
  const make = (s) => { const v = new V(s, opts); v.isValidObject(null); return v }
  return {
    [prefix + 'validate']: (s) => { const v = make(s); return (d) => v.validate(clone(d)).valid },
    [prefix + 'isValidObject']: (s) => { const v = make(s); return (d) => v.isValidObject(clone(d)) },
    [prefix + 'validateJSON']: (s) => { const v = make(s); return (d) => v.validateJSON(JSON.stringify(d)).valid },
    [prefix + 'isValidJSON']: (s) => { const v = make(s); return (d) => v.isValidJSON(JSON.stringify(d)) },
  }
}

async function paths () {
  if (NO_EVAL) return validatorPaths(Validator, 'eval blocked, ', undefined)
  const out = {
    ...validatorPaths(Validator, 'Validator auto, ', undefined),
    ...validatorPaths(Validator, 'interpreter, ', { engine: 'interpreter' }),
  }
  // Every path the gate lists, each as it builds them.
  const gate = require(path.join(ROOT, 'scripts/gate.js'))
  await gate.loadIr()
  for (const [name, P] of Object.entries(gate.PATHS)) {
    out['gate: ' + name] = async (s) => {
      let p
      try { p = P.async ? await P.build(s, undefined) : P.build(s, undefined) } catch (e) { if (refused(e)) return null; throw e }
      if (p === null) return null
      return (d) => { const a = p.validate(clone(d)).valid; const b = p.isValid(clone(d)); return a === b ? a : `validate ${a}, isValid ${b}` }
    }
  }
  // The 2.0 entries, where this tree has them.
  if (fs.existsSync(path.join(ROOT, 'index.v2.full.js'))) {
    out._cleanup = gate.cleanup
    const F = (n) => require(path.join(ROOT, 'lib/features', n + '.js'))[n]
    const Full = require(path.join(ROOT, 'index.v2.full.js')).Validator
    Full.use(F('metaschemas'))
    const Node = require(path.join(ROOT, 'index.v2.node.js')).Validator
    const Edge = require(path.join(ROOT, 'index.v2.edge.js')).Validator
    const Core = require(path.join(ROOT, 'index.v2.core.node.js')).Validator
    const { Validator: Web } = await import(require('node:url').pathToFileURL(path.join(ROOT, 'lib/core/entry.mjs')).href)
    const { Validator: Table } = await import(require('node:url').pathToFileURL(path.join(ROOT, 'tests/_table_full.mjs')).href)
    Web.use(F('formats'), F('uri'), F('patterns'), F('uniqueItems'), F('defaults'), F('metaschemas'), F('draft7'))
    for (const [n, V] of [['v2 full', Full], ['v2 node (verdict core)', Node], ['v2 edge (verdict core)', Edge], ['v2 plugin core', Core], ['v2 browser', Web], ['v2 table core', Table]]) {
      for (const [m, f] of Object.entries(validatorPaths(V, n + ', ', undefined))) {
        out[m] = (s) => { try { return f(s) } catch (e) { if (refused(e)) return null; throw e } }
      }
    }
  } else {
    out._cleanup = gate.cleanup
  }
  return out
}

async function main (FAMILY) {
  const P = await paths()
  const cleanup = P._cleanup; delete P._cleanup
  const interp = new Map()
  for (const f of FAMILY) {
    const v = new Validator(f.schema, { engine: 'interpreter' })
    interp.set(f, f.docs.map((x) => v.validate(clone(x.d)).valid))
  }
  const counts = {}
  const firsts = []
  let cases = 0
  for (const [name, build] of Object.entries(P)) {
    const c = counts[name] = { schemas: 0, declined: 0, cases: 0, wrong: 0, vsInterpreter: 0, threw: 0 }
    for (const f of FAMILY) {
      let ans
      try { ans = await build(f.schema) } catch (e) { c.threw++; if (firsts.length < 30) firsts.push(`${name} | ${f.label} | building threw ${String(e && e.message).slice(0, 120)}`); continue }
      if (ans === null) { c.declined++; continue }
      c.schemas++
      f.docs.forEach((x, i) => {
        c.cases++; cases++
        let got
        try { got = ans(x.d) } catch (e) { got = 'threw ' + String(e && e.message).slice(0, 80) }
        if (got !== x.want) { c.wrong++; if (firsts.length < 30) firsts.push(`${name} | ${f.label} | ${x.tag}: ${got}, expected ${x.want}`) }
        if (got !== interp.get(f)[i]) c.vsInterpreter++
      })
    }
  }
  if (cleanup) cleanup()
  return { counts, firsts, cases, family: FAMILY.length, docs: FAMILY.reduce((n, f) => n + f.docs.length, 0) }
}

function report (r) {
  const lines = [`${r.family} schemas, ${r.docs} documents each path`]
  for (const [name, c] of Object.entries(r.counts)) {
    lines.push(`  ${name.padEnd(48)} ${String(c.schemas).padStart(3)} taken ${String(c.declined).padStart(3)} declined ${String(c.cases).padStart(4)} cases  ${c.wrong} wrong, ${c.vsInterpreter} differ from the interpreter${c.threw ? `, ${c.threw} threw building` : ''}`)
  }
  for (const f of r.firsts) lines.push('  ' + f)
  return lines.join('\n')
}

// Runs a family as a test file: every path here, then the same file again in
// a child process with eval blocked. tests/test_unevaluated_branches.js runs
// its own family through this.
function runAsTest (family, file, title) {
  if (NO_EVAL) {
    main(family).then((r) => { process.stdout.write(JSON.stringify(r)) }, (e) => { console.error(e); process.exit(2) })
    return
  }
  const { spawnSync } = require('node:child_process')
  main(family).then((r) => {
    const child = spawnSync(process.execPath, [file, '--no-eval'], { encoding: 'utf8', maxBuffer: 64 << 20 })
    if (child.status !== 0) { console.error(child.stderr); process.exit(1) }
    const blocked = JSON.parse(child.stdout)
    Object.assign(r.counts, blocked.counts)
    r.firsts.push(...blocked.firsts)
    const bad = Object.values(r.counts).reduce((n, c) => n + c.wrong + c.vsInterpreter + c.threw, 0)
    // The interpreter answers the whole family, and answers it right: the
    // second comparison means something only then.
    const it = r.counts['interpreter, validate']
    const sound = it.declined === 0 && it.wrong === 0
    if (bad !== 0 || !sound || process.argv.includes('--report')) console.log(report(r))
    if (bad !== 0 || !sound) { console.log(`${title}: ${bad} answers differ`); process.exit(1) }
    console.log(`${title}: ${r.family} schemas, ${Object.keys(r.counts).length} paths, every answer as expected`)
  }, (e) => { console.error(e); process.exit(1) })
}

module.exports = { FAMILY, runAsTest }

if (require.main === module) runAsTest(FAMILY, __filename, 'test_unevaluated_recursive')
