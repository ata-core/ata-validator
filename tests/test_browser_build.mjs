import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { gzipSync } from 'node:zlib'
import { Validator } from '../index.mjs'

const dir = mkdtempSync(join(tmpdir(), 'ata-browser-'))
let id = 0
function build(schema, ...args) {
  const input = join(dir, ++id + '.json')
  const output = input + '.mjs'
  writeFileSync(input, JSON.stringify(schema))
  const r = spawnSync(process.execPath, ['bin/ata.js', 'build', input, '--target', 'browser', '-o', output, ...args], { encoding: 'utf8' })
  return { ...r, output }
}
const login = { type: 'object', required: ['email', 'password'], properties: {
  email: { type: 'string', format: 'email' }, password: { type: 'string', minLength: 8 }
} }
const order = { type: 'object', required: ['items'], properties: { items: { type: 'array', items: login } } }
try {
  for (const schema of [login, order, false, { type: 'string', minLength: 4, errorMessage: 'Too short' },
    { type: 'object', properties: { name: { type: 'string' } }, additionalProperties: false }, { type: 'string', pattern: '^(ab|ac)+$' }, { anyOf: [{type:'number'}, {type:'string'}] }]) {
    const want = new Validator(schema, { richErrors: false })
    for (const only of ['validate', 'isValid', null]) {
      const r = build(schema, ...(only ? ['--only', only] : []))
      assert.equal(r.status, 0, r.stderr)
      const bytes = gzipSync(readFileSync(r.output), { level: 9 }).length
      const sizes = [...r.stdout.matchAll(/\b(?:size|speed|nodes)=(\d+)/g)].map(m => Number(m[1]))
      assert.equal(bytes, Math.min(...sizes), r.stdout)
      if (schema === login) assert.ok(sizes.length >= 2)
      const mod = await import(pathToFileURL(r.output))
      assert.deepEqual(Object.keys(mod), only ? [only] : ['isValid', 'validate'])
      const bad = { email: 'wrong', password: '𐀀'.repeat(7) }
      const good = { email: 'a@b.co', password: '𐀀'.repeat(8) }
      for (const d of [null, 1, 'abac', 'ab!', false, {}, bad, good, { items: [bad, good, {}] }, { items: [good] }]) {
        const w = want.validate(d)
        if (mod.isValid) assert.equal(mod.isValid(d), w.valid)
        if (mod.validate) {
          const result = mod.validate(d)
          assert.equal(result.valid, w.valid)
          if (w.valid) assert.equal(result.data, d)
          assert.deepEqual(result.errors, w.errors.map(({ instancePath, message }) => ({ instancePath, message })))
        }
      }
    }
  }
  for (const [schema, ...args] of [[{ $ref: '#/missing' }], [login, '--only', 'bad'], [login, '--watch'], [login, '--pattern-tables', 'bad'],
    [{ pattern: '^(a)\\1$' }, '--pattern-fallback', 'reject']]) {
    const r = build(schema, ...args)
    assert.notEqual(r.status, 0)
    assert.equal(existsSync(r.output), false)
  }
  console.log('ok: browser builds pick the smallest measured module and preserve verdicts and ordered path/message errors')
} finally { rmSync(dir, { recursive: true, force: true }) }
