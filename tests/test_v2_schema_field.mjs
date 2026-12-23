// A package that adds checks to a validator reads the schema off it, under
// `_schemaObj`. The 2.0 Validators kept it under another name, so
// @ata-project/keywords 0.3.3 found no keyword in the schema, added no check,
// and a page or a worker accepted what the Node entry refuses, with nothing
// said. Every entry that exports a Validator keeps its schema there, parsed
// where it came as text, and calls a method an instance puts in place of its
// own.
import assert from 'node:assert'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const ENTRIES = ['ata-validator', 'ata-validator/v1', 'ata-validator/lite', 'ata-validator/v2', 'ata-validator/v2/verdict-core', 'ata-validator/v2/plugin-core']
if (process.argv[2] === 'run') {
  for (const entry of ENTRIES) {
    const { Validator } = await import(entry)
    const schema = { type: 'object', properties: { a: { type: 'object', instanceof: 'Date' } } }
    for (const given of [schema, JSON.stringify(schema)]) {
      const v = new Validator(given)
      assert.ok(v._schemaObj, `${entry}: a validator says what its schema is`)
      assert.strictEqual(v._schemaObj.properties.a.instanceof, 'Date', `${entry}: the keyword is read`)
      // What keywords does where an entry takes no check of its own: the
      // text calls go through the wrapped ones or are wrapped themselves.
      const inner = v.isValidObject.bind(v)
      v.isValidObject = (d) => inner(d) && d.a instanceof Date
      assert.strictEqual(v.isValidObject({ a: {} }), false, entry)
      assert.strictEqual(v.isValidObject({ a: new Date() }), true, entry)
    }
  }
  process.exit(0)
}
const root = fileURLToPath(new URL('..', import.meta.url))
for (const condition of ['', 'browser', 'workerd', 'edge-light']) {
  const r = spawnSync(process.execPath, [...(condition ? ['--conditions=' + condition] : []), fileURLToPath(import.meta.url), 'run'], { cwd: root, encoding: 'utf8' })
  assert.strictEqual(r.status, 0, `${condition || 'node'}: ${r.stderr}`)
}
console.log(`ok: ${ENTRIES.length} entries under 4 conditions keep their schema where a package that adds checks reads it`)
