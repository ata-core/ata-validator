// ata-validator/load in a browser or worker, and ata-validator/v2/load
// (lib/core/load.mjs), on the table core:
// - it reads the refusals of the two forms of tests/refusal-format.lock.json
//   that name what to fetch, by the same expression;
// - on the official suite it answers every document as the table core with
//   every piece but lax, branches and order registered;
// - in a process where nothing is registered it fetches what a schema names
//   and nothing else, IDNA2008 among them, and leaves a refusal no piece
//   answers as it is;
// - a bundle of it can reach no file of lax, branches or order.
import assert from 'node:assert'
import { spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { readFileSync } from 'node:fs'
import { NEEDS } from '../lib/core/load.mjs'
const require = createRequire(import.meta.url)
const ROOT = fileURLToPath(new URL('..', import.meta.url))
const lock = JSON.parse(readFileSync(new URL('./refusal-format.lock.json', import.meta.url), 'utf8'))

// The two forms, as the lock writes them.
for (const [m, name] of [["ata2: pattern needs 'ata-validator/features/pattern'", 'pattern'], ["ata2: option abortEarly needs 'ata-validator/features/abortEarly'", 'abortEarly'], ["ata2: format idn-email needs 'ata-validator/idna'", 'idna'], ["ata2: pattern a\nb needs 'ata-validator/features/patterns'", 'patterns']]) {
  assert.ok(new RegExp(lock.piece).test(m) || new RegExp(lock.idna).test(m), m)
  const x = NEEDS.exec(m)
  assert.strictEqual(x && (x[1] || x[2]), name, m)
}
for (const m of ['ata2: option zzz', 'ata2: vocabularies', "ata2: cannot resolve $ref #/x: add its schema by addSchema() or the schemas option, with 'ata-validator/features/resources'", "ata2: cannot resolve $ref #/x: add its schema by addSchema() or the schemas option, with 'ata-validator/features/resources', or 'ata-validator/features/lax' beside it", 'ata2: feature x is the require() form, import it']) assert.strictEqual(NEEDS.exec(m), null, m)
console.log('ok: load reads the piece and idna forms of the refusal lock and no other')

// The suite, in a process of its own: load() of each schema against the table core with every piece.
const child = spawnSync(process.execPath, ['--input-type=module', '-e', `
import { createRequire } from 'node:module'
const require = createRequire(${JSON.stringify(ROOT + 'x.js')})
const suite = require('./tests/suite-loader.js')
const { load } = await import('./lib/core/load.mjs')
const { Validator: Root } = require('./index.js')
let docs = 0, refused = 0; const wrong = []
for (const dialect of Object.keys(suite.DIALECTS)) for (const { cases } of suite.files(dialect, { which: 'required' })) for (const c of cases) {
  const o = { assertFormat: false, schemas: suite.registry(c) }
  let v; try { v = await load(c.schema, o) } catch (e) { if (!/^ata2:/.test(e.message)) throw e; refused++; continue }
  const root = new Root(c.schema, o)
  for (const t of c.tests) { docs++; const a = v.validate(t.data).valid; if (a !== root.validate(t.data).valid || a !== v.isValidObject(t.data)) wrong.push(dialect + ' ' + c.description + ': ' + t.description) }
}
console.log(JSON.stringify({ docs, refused, wrong: wrong.slice(0, 10), n: wrong.length }))
`], { cwd: ROOT, encoding: 'utf8', maxBuffer: 1 << 26 })
assert.strictEqual(child.status, 0, child.stderr)
const st = JSON.parse(child.stdout.trim().split('\n').pop())
assert.strictEqual(st.n, 0, JSON.stringify(st.wrong))
assert.strictEqual(st.refused, 6, 'the six schemas with a $vocabulary of their own')
// The required cases of the six dialects at the suite's pin (5010d02), each schema's registered documents given.
assert.strictEqual(st.docs, 6830, String(st.docs))
console.log(`ok: load answers ${st.docs} documents of the official suite as the Node root, ${st.refused} schemas refused by name`)

// Each in a process of its own, where nothing is registered.
const run = (src) => {
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', `import { load } from './lib/core/load.mjs'\nimport { registered } from './lib/core/table/entry.mjs'\nconst out = async (f) => { try { return await f() } catch (e) { return e.message } }\n${src}`], { cwd: ROOT, encoding: 'utf8' })
  assert.strictEqual(r.status, 0, r.stderr)
  return JSON.parse(r.stdout)
}
const one = (schema, docs, opts) => run(`const v = await out(() => load(${JSON.stringify(schema)}, ${JSON.stringify(opts)}))\nconsole.log(JSON.stringify([typeof v === 'string' ? v : ${JSON.stringify(docs)}.map((d) => v.validate(d).valid), Object.keys(registered).sort()]))`)
assert.deepStrictEqual(one({ type: 'object', required: ['a'] }, [{}, { a: 1 }]), [[false, true], []], 'a schema that needs no piece loads none')
assert.deepStrictEqual(one({ pattern: '^[a-z]+$' }, ['aaa', 'B']), [[true, false], ['pattern']], 'a pattern the platform runs loads the pattern piece and no engine')
assert.deepStrictEqual(one({ pattern: '^(a+)+$' }, ['aaa', 'aab']), [[true, false], ['pattern', 'patterns']], 'a pattern for the linear engine loads it')
assert.deepStrictEqual(one({ format: 'email' }, ['a@b.co', 'no']), [[true, false], ['formats']], 'a format loads the formats')
assert.deepStrictEqual(one({ format: 'uri' }, ['https://a.b/', 'no']), [[true, false], ['uri']], 'a URI format loads uri')
assert.deepStrictEqual(one({ format: 'idn-hostname' }, ['xn--bcher-kva.example', '-a']), [[true, false], ['formats']], 'an idn format loads IDNA2008')
assert.deepStrictEqual(one({ uniqueItems: true, items: { enum: [[1], [2]] } }, [[[1], [2]], [[1], [1]]]), [[true, false], ['deepEqual', 'uniqueItems']], 'uniqueItems and an array enum')
assert.deepStrictEqual(one({ $schema: 'http://json-schema.org/draft-07/schema#', items: [{ type: 'string' }] }, [['a'], [1]]), [[true, false], ['draft7']], 'an older dialect')
assert.deepStrictEqual(one({ $ref: 'http://json-schema.org/draft-07/schema#' }, [{ type: 'string' }, { type: 1 }]), [[true, false], ['draft7', 'dynamic', 'formats', 'metaschemas', 'more', 'resources', 'uniqueItems', 'uri']], 'a meta-schema')
assert.deepStrictEqual(one({ type: 'object' }, [{}], { useDefaults: true }), [[true], ['defaults']], 'an option')
// A patternProperties key only the linear engine runs, where defaults fills: the filling pass refuses it in the table form, so load fetches patterns.
assert.deepStrictEqual(one({ patternProperties: { '^(a+)+$': { properties: { d: { default: 1 } } } } }, [{ aa: {} }], { useDefaults: true }), [[true], ['defaults', 'pattern', 'patterns']], 'a key pattern for the linear engine beside a default')
assert.deepStrictEqual(run(`const { Validator } = await import('./lib/core/table/entry.mjs'); const { defaults } = await import('./lib/core/table/pieces/defaults.mjs'); const { pattern } = await import('./lib/core/table/pieces/pattern.mjs'); Validator.use(defaults, pattern)\nconsole.log(JSON.stringify(await out(() => new Validator({ patternProperties: { '^(a+)+$': { properties: { d: { default: 1 } } } } }, { useDefaults: true }).validate({}))))`), "ata2: pattern ^(a+)+$ needs 'ata-validator/features/patterns'", 'refused by name in the form load reads')
assert.deepStrictEqual(one({ properties: { a: { $ref: '#/$defs/nowhere' } } }, [{}]), ["ata2: cannot resolve $ref #/$defs/nowhere: add its schema by addSchema() or the schemas option, with 'ata-validator/features/resources', or 'ata-validator/features/lax' beside it", []], 'a reference that names nothing stays refused, naming lax beside resources but not loading it')
assert.deepStrictEqual(one({ anyOf: [{ type: 'string' }, { type: 'number' }] }, ['a', null]), [[true, false], []], 'a failed anyOf loads no branches')
assert.deepStrictEqual(one({ type: 'object' }, [{}], { zzz: 1 }), ['ata2: option zzz', []], 'an unknown option stays refused')
assert.deepStrictEqual(one({ enum: 3 }, [{}]), ['invalid schema: "enum" must be an array', []], 'a malformed schema is refused as the Validator refuses it')
// On Node, ata-validator/load (load.mjs, load.js) builds the Node Validator, which carries every piece.
const node = spawnSync(process.execPath, ['--input-type=module', '-e', `import { load } from './load.mjs'\nconst v = await load({ type: 'object', properties: { e: { format: 'email' }, n: { default: 1 } } }, { useDefaults: true })\nconst d = { e: 'no' }\nconsole.log(JSON.stringify([v.validate(d).valid, d, (await import('./index.mjs')).Validator === v.constructor]))`], { cwd: ROOT, encoding: 'utf8' })
assert.strictEqual(node.status, 0, node.stderr)
assert.deepStrictEqual(JSON.parse(node.stdout), [false, { e: 'no', n: 1 }, true])
const cjs = spawnSync(process.execPath, ['-e', `require('./load.js').load({ format: 'email' }).then((v) => console.log(JSON.stringify([v.validate('no').valid, v.constructor === require('./index.js').Validator])))`], { cwd: ROOT, encoding: 'utf8' })
assert.deepStrictEqual(JSON.parse(cjs.stdout), [false, true])
console.log('ok: load fetches the pieces a schema names and no other, and leaves a refusal no piece answers as it is; on Node it builds the Node Validator')

// What a bundle of load can reach.
const esbuild = require('esbuild')
const r = await esbuild.build({ entryPoints: [ROOT + 'lib/core/load.mjs'], bundle: true, write: false, format: 'esm', platform: 'browser', splitting: true, outdir: ROOT + '.load-bundle', metafile: true, logLevel: 'silent' })
const inputs = Object.keys(r.metafile.inputs)
for (const n of ['lax', 'branches', 'order']) assert.ok(!inputs.some((f) => f.endsWith(`pieces/${n}.mjs`)), n + ' is reachable from load')
assert.ok(inputs.some((f) => f.endsWith('pieces/pattern.mjs')))
console.log(`ok: a bundle of load reaches ${inputs.length} files and none of lax, branches or order`)

// What a form library holds: a Validator built where the module loads, refused
// at a submit, and the same one after load() of its schema in another place.
const held = spawnSync(process.execPath, ['--input-type=module', '-e', `
import { Validator } from './lib/core/table/entry.mjs'
import { load } from './lib/core/load.mjs'
const schema = { type: 'object', properties: { mail: { type: 'string', format: 'email' }, tags: { type: 'array', uniqueItems: true } }, required: ['mail'] }
const v = new Validator(schema)
const ask = (d) => { try { return v.validate(d).valid } catch (e) { return e.message } }
const before = ask({ mail: 'x' })
await load(schema)
console.log(JSON.stringify([before, ask({ mail: 'x' }), ask({ mail: 'a@b.co' }), ask({ mail: 'a@b.co', tags: [1, 1] })]))
`], { cwd: ROOT, encoding: 'utf8' })
assert.strictEqual(held.status, 0, held.stderr)
assert.deepStrictEqual(JSON.parse(held.stdout), ["ata2: format email needs 'ata-validator/features/formats'", false, true, false])
console.log('ok: a validator refused before load() of its schema answers after it')
