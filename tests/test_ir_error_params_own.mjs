// ata-validator/ir: an error's `allowedValues`, `allowedValue` and list `type`
// were the operand the check reads, in the closures backend, in table and
// closure modules and in a plan, so pushing the rejected value onto `allowedValues` made the
// rejected document valid. Each node now hands its errors a copy of its own.
// Here each error is edited, down to its nested values, and the answer for the
// rejected document, the schema and the errors of another validator with an
// equal schema have to stay as they were. Run with code generation allowed
// and blocked.
import assert from 'node:assert'
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { compileClosures, tableModule, tablePlan, closureModule } from '../lib/ir/index.mjs'
const FLAG = '--disallow-code-generation-from-strings'
const blocked = process.execArgv.includes(FLAG)

const CASES = {
  root: [{ enum: ['a', 'b'] }, 'z'],
  'root enum object': [{ enum: ['a', { k: 1 }] }, { k: 2 }],
  'root const': [{ const: { k: 1 } }, { k: 2 }],
  'nested const': [{ const: { k: { j: [1] } } }, { k: { j: [2] } }],
  'type list': [{ type: ['string', 'null'] }, 5],
  properties: [{ type: 'object', properties: { p: { enum: ['a', { k: 1 }] }, r: { const: [1, { q: 1 }] }, t: { type: ['string', 'null'] } } }, { p: { k: 2 }, r: 5, t: 5 }],
  items: [{ type: 'array', items: { enum: ['a', { k: 1 }] } }, [{ k: 2 }]],
}
// An edit adds one to every number and the rejected value, 'number' and 5 to
// every list, so a check that compared against an edited value would take the
// document.
const edit = (x, bad) => {
  if (x === null || typeof x !== 'object') return
  for (const k of Object.keys(x)) { edit(x[k], bad); if (typeof x[k] === 'number') x[k]++ }
  if (Array.isArray(x)) x.push(structuredClone(bad), 'z', 'number', 5, { k: 2 }); else x.edited = 5
}
const paramsOf = (errors) => errors.map((e) => structuredClone(e.params))

let checked = 0
function check (label, make, s0, bad) {
  const s = structuredClone(s0)
  const v = make(s)
  const other = make(structuredClone(s0))
  const want = paramsOf(other.validate(structuredClone(bad)).errors)
  for (let i = 0; i < 3; i++) {
    const r = v.validate(structuredClone(bad))
    assert.strictEqual(r.valid, false, `${label}: the document is rejected`)
    for (const e of r.errors) edit(e.params, bad)
    assert.deepStrictEqual(s, s0, `${label}: an edit of an error changed the schema`)
    assert.strictEqual(v.validate(structuredClone(bad)).valid, false, `${label}: an edit of an error made the rejected document valid`)
    assert.strictEqual(v.isValid(structuredClone(bad)), false, `${label}: an edit of an error made isValid take the document`)
  }
  for (const [when, o] of [['before', other], ['after', make(structuredClone(s0))]]) {
    const r = o.validate(structuredClone(bad))
    assert.strictEqual(r.valid, false, `${label}: another validator, built ${when}, takes the document`)
    assert.deepStrictEqual(paramsOf(r.errors), want, `${label}: the errors of another validator, built ${when}, changed`)
  }
  checked++
}

for (const o of [{}, { richErrors: false }, { verbose: true }]) {
  for (const [k, [s, bad]] of Object.entries(CASES)) check(`compileClosures ${JSON.stringify(o)}, ${k}`, (x) => compileClosures(x, o), s, bad)
}

// A plan, read by ata-validator/plan and ata-validator/plan-rich.
{
  const plain = await import('../lib/kernels/plan.mjs')
  const rich = await import('../lib/kernels/plan-rich.mjs')
  for (const o of [{}, { richErrors: false }]) {
    for (const [k, [s, bad]] of Object.entries(CASES)) {
      const plan = tablePlan(structuredClone(s), o)
      if (plan === null) continue
      const vs = []
      for (let i = 0; i < 3; i++) vs.push(await (o.richErrors === false ? plain : rich).fromPlan(JSON.parse(JSON.stringify(plan))))
      let i = 0
      check(`a plan ${JSON.stringify(o)}, ${k}`, () => vs[i++], s, bad)
    }
  }
}

// A table module, one per validator as a build writes them.
const kernels = pathToFileURL(fileURLToPath(new URL('../lib/kernels/index.mjs', import.meta.url))).href
const dir = fs.mkdtempSync(fileURLToPath(new URL('./.tmp-ir-params-own-', import.meta.url)))
try {
  let n = 0
  for (const o of [{}, { richErrors: false }]) {
    for (const [k, [s, bad]] of Object.entries(CASES)) {
      if (tableModule(structuredClone(s), o) === null) continue
      const mods = []
      for (let i = 0; i < 3; i++) {
        const f = path.join(dir, `m${n++}.mjs`)
        fs.writeFileSync(f, tableModule(structuredClone(s), o).replaceAll('"ata-validator/kernels"', JSON.stringify(kernels)))
        mods.push(await import(pathToFileURL(f).href))
      }
      let i = 0
      check(`tableModule ${JSON.stringify(o)}, ${k}`, () => mods[i++], s, bad)
    }
  }
  // A closure module, where the writer takes the schema.
  for (const [k, [s, bad]] of Object.entries(CASES)) {
    if (closureModule(structuredClone(s), { richErrors: false }) === null) continue
    const mods = []
    for (let i = 0; i < 3; i++) {
      const f = path.join(dir, `m${n++}.mjs`)
      fs.writeFileSync(f, closureModule(structuredClone(s), { richErrors: false }).replaceAll('"ata-validator/kernels"', JSON.stringify(kernels)))
      mods.push(await import(pathToFileURL(f).href))
    }
    let i = 0
    check(`closureModule, ${k}`, () => mods[i++], s, bad)
  }
} finally {
  fs.rmSync(dir, { recursive: true, force: true })
}

console.log(`ok: an edit of an ata-validator/ir error's params changes no answer, ${checked} validators${blocked ? ' with code generation blocked' : ''}`)
if (!blocked) {
  const r = spawnSync(process.execPath, [FLAG, fileURLToPath(import.meta.url)], { stdio: 'inherit' })
  assert.strictEqual(r.status, 0, 'with code generation blocked')
}
