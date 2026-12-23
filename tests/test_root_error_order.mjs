// The table orders errors once. Where sorting the result again would
// change it, check the first order against the Node Validator. Keep every
// error, including the nested errors of the closest branch.
import { Validator as NodeValidator } from '../index.mjs'
import assert from 'node:assert'
import vm from 'node:vm'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { rows } from './_order_schemas.mjs'
const require = createRequire(import.meta.url)
const { buildSync } = require('esbuild')
const sort = require('../lib/rejection-order.js').order

const resolveDir = fileURLToPath(new URL('..', import.meta.url))
const page = (contents) => {
  const code = buildSync({ stdin: { contents, resolveDir, sourcefile: 'page.mjs' }, bundle: true, minify: true, format: 'iife', platform: 'browser', write: false, logLevel: 'silent' }).outputFiles[0].text
  const c = vm.createContext({ TextDecoder, URL, console }, { codeGeneration: { strings: false } })
  vm.runInContext(code, c)
  c.ask = vm.runInContext(`(text) => JSON.stringify(JSON.parse(text).map(([schema, docs, opts, schemas]) => {
    try { const v = new V(schema, { ...opts, schemas }); return docs.map((d) => v.validate(d).errors) } catch (e) { return e.message } }))`, c)
  return c
}
const COUNT = +(process.env.ROWS || 1500)
const text = JSON.stringify(rows(+(process.env.SEED || 11), COUNT))

const root = page("import { Validator } from 'ata-validator'\nimport { richErrors } from 'ata-validator/features/richErrors'\nglobalThis.V = Validator\nglobalThis.more = () => Validator.use(richErrors)")
const ours = JSON.parse(root.ask(text))
root.more()
const again = JSON.parse(root.ask(text))
const several = (e) => e.length > 1 || (e[0]?.branchErrors?.length > 1)
let lists = 0; let long = 0; let refused = 0
const inputs = JSON.parse(text)
const order = (errors) => errors.map(e => [e.instancePath, e.schemaPath, e.message, e.branchErrors && order(e.branchErrors)])
// The indexes in related refer to the presentation order.
const contents = (errors) => errors.map(e => JSON.stringify({ ...e, related: e.related?.map(i => order([errors[i]])).sort(), branchErrors: e.branchErrors && contents(e.branchErrors) })).sort()
let changed = 0
ours.forEach((r, i) => {
  if (JSON.stringify(again[i]) !== JSON.stringify(r)) {
    assert.ok(Array.isArray(r) && Array.isArray(again[i]), 'same schemas accepted')
    const [schema, docs, opts, schemas] = inputs[i]
    const node = new NodeValidator(schema, { ...opts, schemas })
    r.forEach((errors, j) => {
      const other = again[i][j]
      if (JSON.stringify(errors) === JSON.stringify(other)) return
      const label = 'row ' + i + ', document ' + j
      assert.deepStrictEqual(contents(errors), contents(other), label)
      assert.deepStrictEqual(order(errors), order(node.validate(docs[j]).errors), label)
      changed++
    })
  }
  if (typeof r === 'string') { refused++; return }
  for (const e of r) { if (several(e)) lists++; if (e.length > 32) long++ }
})
assert.ok(lists > COUNT && long > COUNT / 50 && refused < COUNT / 4, `too little compared: ${lists} lists, ${long} long, ${refused} refused`)
if (!process.env.SEED && !process.env.ROWS) assert.ok(changed > 0, 'exercise a second sort that disagrees with Node')
console.log(`ok: the root agrees with Node on all ${changed} changed lists: ${lists} lists of several errors, ${long} over 32`)

// Without `order`: what the engine reports, in its own order, against the same
// list presented by the piece, on schemas with nothing registered beside them.
const V2 = "import { Validator } from 'ata-validator/v2'\nimport { all } from './lib/core/table/pieces/groups.mjs'\nValidator.use(...all)\n"
const plain = page(V2 + 'globalThis.V = Validator')
for (const name of ['richErrors', 'verbose']) {
  const p = page(V2 + `import { ${name} } from 'ata-validator/features/${name}'\nValidator.use(${name})\nglobalThis.V = Validator`)
  const mine = JSON.parse(text).filter(([, , , [ext]]) => !ext.$schema).map(([schema, docs]) => [schema, docs, name === 'verbose' ? { verbose: true } : {}, [{ $id: 'urn:ext', $defs: { e: {} }, $anchor: 'eanc', $dynamicAnchor: 'dyn' }]])
  const got = JSON.parse(p.ask(JSON.stringify(mine)))
  const raw = JSON.parse(plain.ask(JSON.stringify(mine.map(([s, d, , x]) => [s, d, {}, x]))))
  let moved = 0; let n = 0
  raw.forEach((r, i) => {
    if (typeof r === 'string') return
    r.forEach((errors, j) => {
      const sorted = sort(mine[i][0], errors)
      if (sorted !== errors) moved++
      n++
      assert.deepStrictEqual(got[i][j].map((e) => [e.schemaPath, e.instancePath]), sorted.map((e) => [e.schemaPath, e.instancePath]), `${name} without order: ${JSON.stringify(mine[i][0]).slice(0, 400)}`)
    })
  })
  assert.ok(moved > n / 50, `${name}: the sort moved ${moved} of ${n} lists, too few to tell`)
  console.log(`ok: ata-validator/v2 with ${name} and no order sorts its errors: ${moved} of ${n} lists moved`)
}
