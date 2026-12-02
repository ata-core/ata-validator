'use strict'

// A $ref whose JSON pointer names a property holding a lone surrogate. The
// interpreted engine resolved references with `new URL(ref, base).href` and
// read the fragment back out of the result, but the URL parser writes a lone
// surrogate as U+FFFD (%EF%BF%BD) and drops tabs, newlines and trailing
// spaces. The pointer then named another property or nothing: valid data was
// rejected with "cannot resolve $ref", generated code (which reads the
// reference as written) accepted it, and a pointer to `a\uD800b` bound to a
// sibling named `a\uFFFDb`. From 1.66.0 the default engine resolves
// references inside registered documents through the same resolver, so the
// default path rejected too. The fragment is now taken from the reference as
// written, by every resolver.
//
// Every engine is checked: the default Validator, engine: 'interpreter', both
// cold and after their tier switches, with code generation blocked and with
// the small twin on, each through validate, isValidObject, validateJSON,
// isValidJSON and isValid(buffer); and the paths of scripts/gate.js (modules
// and ata-validator/ir) on the cases without a registry. A reference that
// names nothing must be refused everywhere.

const path = require('path')
const ROOT = path.join(__dirname, '..')

const MODE = process.env.ATA_SURR_MODE || 'main'
if (MODE === 'noeval') {
  process.env.ATA_NO_NATIVE = '1'
  globalThis.eval = () => { throw new EvalError('eval is blocked') }
  const RealFunction = Function
  Object.defineProperty(globalThis, 'Function', {
    value: new Proxy(RealFunction, {
      construct () { throw new EvalError('new Function is blocked') },
      apply (t, self, args) { if (args.length > 0) throw new EvalError('Function(source) is blocked'); return Reflect.apply(t, self, args) },
    }),
    writable: true,
    configurable: true,
  })
}
if (MODE === 'twin') delete process.env.ATA_NO_SMALL_TWIN

const { Validator } = require(ROOT)

let failures = 0
let checks = 0
const fail = (msg) => { failures++; console.log('  FAIL [' + MODE + '] ' + msg) }

const HI = 'a\uD800b'
const LO = 'a\uDC00b'
const PAIR = 'a😀b'
const NAMES = [['lone high surrogate', HI], ['lone low surrogate', LO], ['valid pair', PAIR], ['tab', 'a\tb'], ['newline', 'a\nb'], ['trailing space', 'a ']]
const enc = (n) => n.replace(/~/g, '~0').replace(/\//g, '~1')

// name, schema, options, documents with the verdict each must get. Every
// case has a document that is rejected, so none of them tests nothing.
let seq = 0
function cases () {
  const out = []
  const b = `https://example.com/s${seq++}/`
  for (const [label, n] of NAMES) {
    const str = { type: 'string' }
    const docs = [['s', true], [1, false]]
    out.push([`${label}: local`, { $defs: { [n]: str }, $ref: '#/$defs/' + enc(n) }, {}, docs])
    out.push([`${label}: local, draft-07 definitions`, { $schema: 'http://json-schema.org/draft-07/schema#', definitions: { [n]: str }, allOf: [{ $ref: '#/definitions/' + enc(n) }] }, {}, docs])
    out.push([`${label}: local under an $id`, { $id: b + 'root.json', $defs: { [n]: str }, $ref: '#/$defs/' + enc(n) }, {}, docs])
    out.push([`${label}: property under an $id`, { $id: b + 'p.json', type: 'object', properties: { p: { $ref: '#/$defs/' + enc(n) } }, $defs: { [n]: str } }, {}, [[{ p: 's' }, true], [{ p: 1 }, false]]])
    out.push([`${label}: embedded resource by its $id`, { $id: b + 'outer.json', $defs: { inner: { $id: 'inner.json', $defs: { [n]: str } } }, $ref: 'inner.json#/$defs/' + enc(n) }, {}, docs])
    // The registry cases.
    const rootDoc = { properties: { [n]: { if: { properties: { v: { const: 'x' } }, required: ['v'] } } } }
    out.push([`${label}: urn document, pointer into if`, { $ref: 'urn:r#/properties/' + enc(n) + '/if' }, { schemas: { 'urn:r': rootDoc } }, [[{ v: 'x' }, true], [{ v: 'y' }, false], [{}, false]]])
    out.push([`${label}: registered document by absolute URI`, { $ref: b + 'd.json#/$defs/' + enc(n) }, { schemas: [{ $id: b + 'd.json', $defs: { [n]: str } }] }, docs])
    out.push([`${label}: registered document by a reference relative to the root's $id`, { $id: b + 'x/root.json', $ref: 'd.json#/$defs/' + enc(n) }, { schemas: [{ $id: b + 'x/d.json', $defs: { [n]: str } }] }, docs])
    // A fragment-only reference inside a registered urn document, with an
    // accept-all schema at the same pointer in the root: reading the root
    // would accept everything.
    out.push([`${label}: fragment-only reference inside a urn document`, { $defs: { [n]: {} }, $ref: 'urn:g' }, { schemas: { 'urn:g': { $defs: { [n]: str }, $ref: '#/$defs/' + enc(n) } } }, docs])
    // A $dynamicRef to an anchor of that name: the outer resource's anchor
    // wins over the accept-all one beside the reference. Read through the
    // URL parser, the fragment named no anchor and the reference failed.
    out.push([`${label}: $dynamicRef to an anchor of that name`, {
      $schema: 'https://json-schema.org/draft/2020-12/schema',
      $id: b + 'outer.json',
      $ref: 'inner.json',
      $defs: { o: { $dynamicAnchor: n, type: 'string' }, inner: { $id: 'inner.json', $dynamicRef: '#' + n, $defs: { d: { $dynamicAnchor: n } } } },
    }, {}, docs])
  }
  // The name and the one the URL parser makes of it, both defined with
  // different types: each reference binds to its own name only.
  for (const [label, x, y] of [
    ['high surrogate beside U+FFFD', HI, 'a\uFFFDb'],
    ['low surrogate beside U+FFFD', LO, 'a\uFFFDb'],
    ['high surrogate beside the low one', HI, LO],
    ['tab beside the name without it', 'a\tb', 'ab'],
    ['trailing space beside the name without it', 'a ', 'a'],
  ]) {
    const defs = { [x]: { type: 'string' }, [y]: { type: 'number' } }
    for (const [which, n, docs] of [['first', x, [['s', true], [1, false]]], ['second', y, [[1, true], ['s', false]]]]) {
      out.push([`both defined, ${label}, the ${which}: local`, { $defs: defs, $ref: '#/$defs/' + enc(n) }, {}, docs])
      out.push([`both defined, ${label}, the ${which}: urn document`, { $ref: 'urn:b#/$defs/' + enc(n) }, { schemas: { 'urn:b': { $defs: defs } } }, docs])
      out.push([`both defined, ${label}, the ${which}: registered under an $id`, { $id: b + 'bx/root.json', $ref: 'bd.json#/$defs/' + enc(n) }, { schemas: [{ $id: b + 'bx/bd.json', $defs: defs }] }, docs])
    }
  }
  // References that name nothing: the name that exists is what the URL
  // parser would have turned the reference into, or the other surrogate.
  const none = [[1, false], ['s', false]]
  for (const [label, have, ref] of [
    ['high surrogate where only U+FFFD is defined', 'a\uFFFDb', HI],
    ['low surrogate where only U+FFFD is defined', 'a\uFFFDb', LO],
    ['high surrogate where only the low one is defined', LO, HI],
    ['low surrogate where only the high one is defined', HI, LO],
    ['tab where only the name without it is defined', 'ab', 'a\tb'],
    ['trailing space where only the name without it is defined', 'a', 'a '],
  ]) {
    const yes = {}
    out.push([`names nothing, ${label}: local`, { $defs: { [have]: yes }, $ref: '#/$defs/' + ref }, {}, none])
    out.push([`names nothing, ${label}: local under an $id`, { $id: b + 'n.json', $defs: { [have]: yes }, $ref: '#/$defs/' + ref }, {}, none])
    out.push([`names nothing, ${label}: registered document`, { $ref: b + 'nd.json#/$defs/' + ref }, { schemas: [{ $id: b + 'nd.json', $defs: { [have]: yes } }] }, none])
    out.push([`names nothing, ${label}: urn document`, { $ref: 'urn:n#/$defs/' + ref }, { schemas: { 'urn:n': { $defs: { [have]: yes } } } }, none])
  }
  return out
}

const READS = {
  validate: (v, d) => v.validate(d).valid,
  isValidObject: (v, d) => v.isValidObject(d),
  validateJSON: (v, d) => v.validateJSON(JSON.stringify(d)).valid,
  isValidJSON: (v, d) => v.isValidJSON(JSON.stringify(d)),
  'isValid(buffer)': (v, d) => v.isValid(Buffer.from(JSON.stringify(d))),
}
const ENGINES = {
  default: (s, o) => new Validator(s, o),
  'default, warm': (s, o) => { const v = new Validator(s, o); for (let i = 0; i < 300; i++) v.isValidObject(i % 2 ? {} : 's'); return v },
  interpreter: (s, o) => new Validator(s, { ...o, engine: 'interpreter' }),
  'interpreter, closure tree': (s, o) => { const v = new Validator(s, { ...o, engine: 'interpreter' }); for (let i = 0; i < 1100; i++) v.isValidObject(i % 2 ? {} : 's'); return v },
}
const RICH = ['code', 'keyword', 'instancePath', 'schemaPath', 'params', 'message']
const errorsOf = (r) => JSON.stringify((r.errors || []).map((e) => RICH.map((k) => e[k])))

const all = cases()
for (const [name, schema, opts, docs] of all) {
  const refused = docs.every(([, ok]) => !ok)
  let reference = null
  for (const [engine, make] of Object.entries(ENGINES)) {
    for (const [read, call] of Object.entries(READS)) {
      // A fresh validator per read, so each first call is a first call.
      let v
      try { v = make(schema, opts) } catch (e) { fail(`${name}: ${engine} threw building: ${e.message}`); continue }
      for (const [d, ok] of docs) {
        checks++
        let got
        try { got = call(v, d) } catch (e) { fail(`${name}: ${engine} ${read} threw on ${JSON.stringify(d)}: ${e.message}`); continue }
        if (got !== ok) fail(`${name}: ${engine} ${read} says ${got} for ${JSON.stringify(d)}, expected ${ok}`)
      }
    }
    // The error paths: the same errors from every engine, and the right ones.
    const v = make(schema, opts)
    for (const [d, ok] of docs) {
      if (ok) continue
      const r = v.validate(d)
      checks++
      const got = errorsOf(r)
      if (reference === null) reference = new Map()
      const key = JSON.stringify(d)
      if (!reference.has(key)) reference.set(key, got)
      else if (reference.get(key) !== got) fail(`${name}: ${engine} errors for ${key} differ: ${got} vs ${reference.get(key)}`)
      const kw = (r.errors || []).map((e) => e.keyword)
      if (refused) {
        checks++
        if (!kw.includes('$ref') || !(r.errors || []).some((e) => /cannot resolve \$ref/.test(e.message))) fail(`${name}: ${engine} does not report the unresolved $ref: ${got}`)
      } else {
        checks++
        if (kw.includes('$ref')) fail(`${name}: ${engine} reports the reference as unresolved: ${got}`)
      }
    }
  }
}

async function main () {
  if (MODE === 'main') {
    // The paths of scripts/gate.js: generated code, the standalone and
    // compact modules, and every backend of ata-validator/ir. They take a
    // schema without a registry, so the local cases. Declining is allowed;
    // a different answer is not.
    const gate = require(ROOT + '/scripts/gate.js')
    await gate.loadIr()
    const taken = {}
    for (const [name, schema, opts, docs] of cases()) {
      if (opts.schemas) continue
      for (const [pname, P] of Object.entries(gate.PATHS)) {
        let b
        try { b = await P.build(schema) } catch (e) { fail(`${name}: gate path ${pname} threw building: ${e.message}`); continue }
        if (b === null) continue
        taken[pname] = (taken[pname] || 0) + 1
        for (const [d, ok] of docs) {
          checks++
          let got
          try { got = (await b.validate(d)).valid } catch (e) { fail(`${name}: gate path ${pname} threw: ${e.message}`); continue }
          if (got !== ok) fail(`${name}: gate path ${pname} says ${got} for ${JSON.stringify(d)}, expected ${ok}`)
          checks++
          try { got = await b.isValid(d) } catch (e) { fail(`${name}: gate path ${pname} isValid threw: ${e.message}`); continue }
          if (got !== ok) fail(`${name}: gate path ${pname} isValid says ${got} for ${JSON.stringify(d)}, expected ${ok}`)
        }
      }
    }
    gate.cleanup()
    // The ir backends must take the resolving local cases, not decline them all.
    for (const p of ['ir closures', 'ir module', 'ir table']) {
      checks++
      if (!(taken[p] > 0)) fail(`gate path ${p} declined every case`)
    }

    // Error ranks behind a reference into a registered document, in the
    // current engine (lib/schema-order.js) and in the order skeleton the ir
    // modules carry (lib/ir/front.mjs orderOf).
    const so = require(ROOT + '/lib/schema-order.js')
    const { orderOf } = await import(require('url').pathToFileURL(ROOT + '/lib/ir/front.mjs').href)
    for (const [label, n] of NAMES) {
      const doc = { properties: { [n]: { minimum: 5, type: 'integer' } } }
      const root = { $ref: 'urn:o#/properties/' + enc(n) }
      so.registerDocuments(root, new Map([['urn:o', doc]]))
      checks++
      const rank = JSON.stringify([so.rankFor(root, '#/type'), so.rankFor(root, '#/minimum')])
      if (rank !== '[[0,1],[0,0]]') fail(`${label}: rank behind a registered reference is ${rank}`)
      checks++
      const sk = orderOf({ schema: root, docs: new Map([['urn:o', doc]]) })
      const t = sk.$ref.startsWith('#/$ata.docs/0/properties/') ? sk['$ata.docs'][0].properties[sk.$ref.slice('#/$ata.docs/0/properties/'.length).replace(/~1/g, '/').replace(/~0/g, '~')] : undefined
      if (t === undefined) fail(`${label}: the ir order skeleton points at nothing: ${sk.$ref}`)
    }

    // Generated code takes these schemas as it takes them with a plain name.
    // The $dynamicRef shape is unrolled by dynamic scope at compile time
    // (expandDynamicScopes); reading the anchor through the URL parser there
    // sent it to the interpreted engine.
    const dyn = (n) => ({ $schema: 'https://json-schema.org/draft/2020-12/schema', $id: 'https://example.com/dyn.json', $ref: 'inner.json', $defs: { o: { $dynamicAnchor: n, type: 'string' }, inner: { $id: 'inner.json', $dynamicRef: '#' + n, $defs: { d: { $dynamicAnchor: n } } } } })
    const local = (n) => ({ $defs: { [n]: { type: 'string' } }, $ref: '#/$defs/' + enc(n) })
    const engineOf = (s) => { const v = new Validator(s); v.validate(1); return v.engine() }
    if (process.env.ATA_NO_SMALL_TWIN) {
      for (const [shape, make] of [['$dynamicRef', dyn], ['local $ref', local]]) {
        const plain = engineOf(make('plain'))
        for (const [label, n] of NAMES) {
          // A definition named with a newline is left to the interpreted
          // engine by generated code, as it was before this fix: a decline.
          if (shape === 'local $ref' && n.includes('\n')) continue
          checks++
          const got = engineOf(make(n))
          if (got !== plain) fail(`${label}: ${shape} runs on ${got}, with a plain name on ${plain}`)
        }
      }
    }

    // The output format: annotations are collected through the reference,
    // and a location holding a lone surrogate is written as U+FFFD instead
    // of throwing from encodeURI.
    const { toOutput } = require(ROOT + '/lib/output-format.js')
    for (const [label, n] of NAMES) {
      const s = { $id: 'https://example.com/out.json', $defs: { [n]: { title: 'T', type: 'string' } }, $ref: '#/$defs/' + enc(n) }
      checks++
      let out
      try { out = toOutput(new Validator(s), 's', { annotations: true }) } catch (e) { fail(`${label}: toOutput threw: ${e.message}`); continue }
      const at = (out.annotations || []).map((a) => a.absoluteKeywordLocation)
      if (at.length !== 1 || !/^https:\/\/example\.com\/out\.json#\/\$defs\/[^/]+\/title$/.test(at[0])) fail(`${label}: toOutput annotations ${JSON.stringify(at)}`)
      checks++
      try { toOutput(new Validator({ $id: 'https://example.com/o2.json', properties: { [n]: { type: 'string' } } }), { [n]: 1 }) } catch (e) { fail(`${label}: toOutput threw on an error: ${e.message}`) }
    }
  }

  console.log(`[${MODE}] ${checks} checks, ${failures} failures`)
  if (MODE === 'main') {
    for (const mode of ['noeval', 'twin']) {
      const r = require('child_process').spawnSync(process.execPath, [__filename], { env: { ...process.env, ATA_SURR_MODE: mode }, stdio: 'inherit' })
      if (r.status !== 0) failures++
    }
  }
  if (failures) { console.log('FAIL: lone surrogate references'); process.exit(1) }
  console.log('ok: references to names with lone surrogates resolve to that name on every engine, and those that name nothing are refused')
}
main().catch((e) => { console.error(e); process.exit(1) })
