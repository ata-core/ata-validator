'use strict'

// A surrogate outside a pair has no UTF-8 form, and the writers of a module
// put a property name that holds one into the text as it is: written to a
// file and read back, {"properties": {";\ud800": {"type": "integer"}}}
// reported its error at "/;\ufffd". Every writer now gives a well formed
// text, and the module loaded from the file answers as the one loaded from
// the text, and as the interpreted engine: verdict, and keyword,
// instancePath, schemaPath, params and message of each error.

const assert = require('node:assert')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { Validator } = require('..')
const build = require('../build')

const HI = '\ud800'; const LO = '\udc00'
const NAMES = [';' + HI, LO, 'a\udfffb', HI + 'x' + LO, '\ud83d\ude00' + HI, "q'" + HI, '\\' + HI, '\\\\' + LO, HI + '/~']
const schemasFor = (n) => [
  [{ type: 'object', properties: { [n]: { type: 'integer', minimum: 1 } }, additionalProperties: false }, [{ [n]: -1 }, { [n]: 5 }, { [n]: 'x' }, { z: 1 }, {}]],
  [{ type: 'object', required: [n], properties: { [n]: { type: 'object', required: [n], properties: { [n]: { type: 'array', items: { type: 'integer' } } } } } }, [{}, { [n]: {} }, { [n]: { [n]: [1, 'x'] } }, { [n]: { [n]: [1] } }]],
  [{ type: 'object', properties: { k: { enum: [n, 'b'] }, c: { const: { [n]: [n] } } }, dependentRequired: { k: [n] } }, [{ k: n, [n]: 1 }, { k: 'c' }, { c: { [n]: [n] } }, { c: 1 }]],
]
const WRITERS = {
  toStandaloneModule: (s) => build.toStandaloneModule(s, { format: 'cjs' }),
  'toStandaloneModule, order': (s) => build.toStandaloneModule(s, { format: 'cjs', order: true }),
  'toStandaloneModule, plainErrors': (s) => build.toStandaloneModule(s, { format: 'cjs', plainErrors: true }),
  'toStandaloneModule, parse': (s) => build.toStandaloneModule(s, { format: 'cjs', parse: true }),
  'toStandaloneModule, positions': (s) => build.toStandaloneModule(s, { format: 'cjs', positions: true }),
  'toStandaloneModule, esm': (s) => build.toStandaloneModule(s, { format: 'esm' }),
  bundleStandalone: (s) => build.bundleStandalone([s], { format: 'cjs' }),
  bundleCompact: (s) => build.bundleCompact([s], { format: 'cjs' }),
  'Validator.bundle': (s) => Validator.bundle([s]),
  'Validator.bundleStandalone': (s) => Validator.bundleStandalone([s]),
}
const lone = /\p{Cs}/u
const copy = (x) => structuredClone(x)
const shape = (r) => [r.valid, (r.errors || []).map((e) => JSON.stringify([e.keyword, e.instancePath, e.schemaPath, e.params, e.message])).sort()]
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ata-surrogate-'))
let texts = 0; let answers = 0
try {
  for (const n of NAMES) {
    for (const [schema, docs] of schemasFor(n)) {
      const ref = new Validator(copy(schema), { engine: 'interpreter' })
      for (const [name, write] of Object.entries(WRITERS)) {
        const src = write(copy(schema))
        assert.strictEqual(typeof src, 'string', `${name}: nothing written for ${JSON.stringify(schema)}`)
        const at = lone.exec(src)
        assert.ok(at === null, `${name}: a lone surrogate in the text for ${JSON.stringify(schema)}: ${at && JSON.stringify(src.slice(Math.max(0, at.index - 40), at.index + 10))}`)
        texts++
        if (name.endsWith('esm') || name === 'Validator.bundle') continue
        const file = path.join(dir, `m${texts}.cjs`)
        fs.writeFileSync(file, src)
        const ex = require(file)
        const list = Array.isArray(ex) ? ex : ex.validators || ex
        const v = Array.isArray(list) ? list[0] : list
        for (const d of docs) {
          const got = typeof v === 'function' ? v(copy(d)) : v.validate(copy(d))
          assert.deepStrictEqual(shape(got), shape(ref.validate(copy(d))), `${name}, read back from a file: ${JSON.stringify(schema)} on ${JSON.stringify(d)}`)
          answers++
        }
      }
    }
  }
} finally { fs.rmSync(dir, { recursive: true, force: true }) }
console.log(`ok: ${texts} module texts are well formed, and ${answers} answers of the modules read back from a file match the interpreted engine`)
