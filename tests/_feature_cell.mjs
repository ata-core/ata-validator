// One cell of tests/test_feature_matrix.mjs, in a process of its own, as
// Validator.use() registers for the whole module:
//   node tests/_feature_cell.mjs <engine file or specifier> <import|require> <feature file or specifier> <export> <probes as JSON>
// Prints, as JSON, for use() and then for each probe: "ok", true or false
// for a verdict, or the constructor and message of what was thrown.
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'
import { isAbsolute } from 'node:path'
const [engine, form, file, name, json] = process.argv.slice(2)
const require = createRequire(import.meta.url)
const out = []
const run = (f) => { try { return f() } catch (e) { return [e && e.constructor && e.constructor.name, e && e.message] } }
// A path, or a package specifier resolved from where this file sits.
const spec = (p) => isAbsolute(p) ? pathToFileURL(p).href : p
const { Validator } = engine.endsWith('.js') ? require(engine) : await import(spec(engine))
let mod
try { mod = form == 'import' ? await import(spec(file)) : require(file) } catch (e) { out.push([e.constructor.name, e.message]) }
if (mod) {
  const f = mod[name]
  out.push(run(() => { Validator.use(...[].concat(f)); return 'ok' }))
  for (const [schema, opts, docs] of JSON.parse(json)) out.push(run(() => { const v = new Validator(schema, opts); return docs.map((d) => [v.validate(structuredClone(d)).valid, v.isValidObject(structuredClone(d))]) }))
}
console.log(JSON.stringify(out))
