/**
 * bench_aot_vs_ajv.mjs
 *
 * Three ways to put a validator in an application:
 *
 *   ata         the module `ata build --no-source` writes, its validate()
 *   standalone  ajv's own ahead-of-time output (standaloneCode)
 *   runtime     ajv compiling the schema when the application starts
 *
 * Both ajv arms run with allErrors, since ata's validate() reports every error. Every arm
 * goes through the same esbuild step (bundle, minify, ESM), and that file is what is weighed,
 * started and timed.
 *
 *   Size        gzip -9 of the bundle.
 *   Cold start  wall time of a Node process that imports the bundle and checks one document;
 *               median of 15, arms interleaved. "empty" is a process that runs an empty file.
 *   Speed       ns per call over 64 documents, the result read on every call, and on rejected
 *               documents the first error's message too. Each figure is the median of 5
 *               processes, arms interleaved, and each process reports the median of 11 runs.
 *   Write       time to write one module, or for runtime to compile one schema; median of 300.
 *               ata's row uses toStandaloneModule(), without the CLI's file work.
 *
 * Usage: node benchmark/bench_aot_vs_ajv.mjs   (about half a minute; keep the machine idle)
 */
import { createRequire } from 'node:module'
import { gzipSync } from 'node:zlib'
import { spawnSync, execFileSync } from 'node:child_process'
import { writeFileSync, readFileSync, mkdtempSync, mkdirSync, rmSync } from 'node:fs'
import { tmpdir, cpus } from 'node:os'
import { join, dirname } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const SELF = fileURLToPath(import.meta.url)
const ROOT = join(dirname(SELF), '..')
const req = createRequire(SELF)

const simple = {
  $id: 'https://example.com/simple',
  type: 'object',
  properties: { id: { type: 'integer', minimum: 1 }, name: { type: 'string', minLength: 1 } },
  required: ['id', 'name'],
}
const complex = {
  $id: 'https://example.com/complex',
  type: 'object',
  properties: {
    id: { type: 'integer', minimum: 1 },
    name: { type: 'string', minLength: 1, maxLength: 100 },
    email: { type: 'string', format: 'email' },
    tags: { type: 'array', items: { type: 'string' }, minItems: 1 },
  },
  required: ['id', 'name', 'email'],
  patternProperties: { '^x-': { type: 'string' } },
  additionalProperties: false,
}
const nested = {
  $id: 'https://example.com/nested',
  type: 'object',
  properties: {
    id: { type: 'integer', minimum: 1 },
    createdAt: { type: 'string', format: 'date-time' },
    status: { type: 'string', enum: ['active', 'inactive', 'pending'] },
    user: {
      type: 'object',
      properties: {
        firstName: { type: 'string', minLength: 1 },
        lastName: { type: 'string', minLength: 1 },
        email: { type: 'string', format: 'email' },
        age: { type: 'integer', minimum: 0, maximum: 150 },
      },
      required: ['firstName', 'lastName', 'email'],
    },
    items: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          sku: { type: 'string', minLength: 1 },
          quantity: { type: 'integer', minimum: 1 },
          price: { type: 'number', minimum: 0 },
        },
        required: ['sku', 'quantity', 'price'],
      },
      minItems: 1,
    },
  },
  required: ['id', 'status', 'user', 'items'],
}

// For each schema: the i-th valid document, and the change that breaks exactly one rule.
const CASES = {
  simple: {
    schema: simple,
    good: (i) => ({ id: i + 1, name: 'Alice' + i }),
    spoil: (d) => { d.id = 0 },
  },
  complex: {
    schema: complex,
    good: (i) => ({ id: i + 1, name: 'Alice' + i, email: `alice${i}@example.com`, tags: ['admin'] }),
    spoil: (d) => { d.tags = [] },
  },
  nested: {
    schema: nested,
    good: (i) => ({
      id: i + 1,
      createdAt: '2026-01-01T00:00:00Z',
      status: 'active',
      user: { firstName: 'Alice', lastName: 'Smith' + i, email: `alice${i}@example.com`, age: 30 },
      items: [{ sku: 'SKU-' + i, quantity: 2, price: 9.99 }],
    }),
    spoil: (d) => { d.items[0].quantity = 0 },
  },
}
const NAMES = Object.keys(CASES)
const ARMS = ['ata', 'standalone', 'runtime']
const DOCS = 64

const median = (a) => [...a].sort((x, y) => x - y)[a.length >> 1]
const ns = () => Number(process.hrtime.bigint())

// ---------------------------------------------------------------- one timing process
async function timeOne(file, arm, name, kind) {
  const { check } = await import(pathToFileURL(file))
  const { good, spoil } = CASES[name]
  const docs = JSON.parse(JSON.stringify(Array.from({ length: DOCS }, (_, i) => good(i))))
  if (kind === 'rejected') docs.forEach(spoil)

  const accepts = arm === 'ata' ? (d) => check(d).valid : (d) => check(d)
  const message = arm === 'ata'
    ? (d) => { const r = check(d); return r.valid ? 0 : r.errors[0].message.length }
    : (d) => (check(d) ? 0 : check.errors[0].message.length)
  const right = kind === 'accepted' ? (d) => accepts(d) === true : (d) => message(d) > 0

  const run = (n) => {
    let count = 0
    const t = ns()
    for (let i = 0; i < n; i++) if (right(docs[i & (DOCS - 1)])) count++
    const took = ns() - t
    if (count !== n) throw new Error(`${arm} answered ${name}/${kind} wrong`)
    return took
  }
  let n = 1024
  while (run(n) < 5e6) n *= 2
  for (let i = 0; i < 10; i++) run(n)
  process.stdout.write(String(median(Array.from({ length: 11 }, () => run(n) / n))))
}

// ---------------------------------------------------------------- the comparison
async function main() {
  const esbuild = req('esbuild')
  const Ajv = req('ajv').default
  const addFormats = req('ajv-formats').default
  const standaloneCode = req('ajv/dist/standalone').default
  const { Validator } = req(join(ROOT, 'index.js'))
  const { toStandaloneModule } = req(join(ROOT, 'lib', 'aot.js'))
  const log = (s) => process.stderr.write(s + '\n')
  const dir = mkdtempSync(join(tmpdir(), 'ata-aot-bench-'))

  const newAjv = () => { const a = new Ajv({ allErrors: true, code: { source: true, esm: true } }); addFormats(a); return a }
  const writeStandalone = (schema) => { const a = newAjv(); return standaloneCode(a, a.compile(schema)) }

  // `entry` is resolved from the repository, so ajv's runtime helpers are found.
  const bundle = async (entry) => {
    const r = await esbuild.build({
      stdin: { contents: entry, resolveDir: ROOT }, bundle: true, minify: true, format: 'esm', write: false,
    })
    return r.outputFiles[0].contents
  }

  try {
    // Ten schemas for the "one page, many forms" row: the simple and the nested one in turn,
    // each with two fields of its own.
    const ten = {}
    for (let i = 0; i < 10; i++) {
      const s = structuredClone(i % 2 ? nested : simple)
      s.$id += i
      s.properties['extra' + i] = { type: 'string', minLength: i + 1, maxLength: 50 + i }
      s.properties['count' + i] = { type: 'integer', minimum: i }
      ten['ten' + i] = s
    }
    const sets = { ...Object.fromEntries(NAMES.map((n) => [n, { [n]: CASES[n].schema }])), ten }

    log('bundles')
    const sizes = {}
    const fileOf = (arm, name) => join(dir, `${name}-${arm}.mjs`)
    for (const [set, schemas] of Object.entries(sets)) {
      const work = join(ROOT, 'node_modules', '.cache', `ata-aot-bench-${process.pid}`, set)
      const names = Object.keys(schemas)
      mkdirSync(work, { recursive: true })
      try {
        for (const n of names) {
          writeFileSync(join(work, n + '.json'), JSON.stringify(schemas[n]))
          writeFileSync(join(work, n + '.standalone.mjs'), writeStandalone(schemas[n]))
        }
        execFileSync(process.execPath, [join(ROOT, 'bin/ata.js'), 'build', ...names.map((n) => join(work, n + '.json')),
          '--no-source', '--no-types', '--strict'], { stdio: ['ignore', 'ignore', 'inherit'] })

        const at = (n, suffix) => JSON.stringify(join(work, n + suffix))
        const label = (i) => (names.length === 1 ? 'check' : 'check' + i)
        const entries = {
          ata: names.map((n, i) => `export { validate as ${label(i)} } from ${at(n, '.compiled.mjs')}`).join('\n'),
          standalone: names.map((n, i) => `export { default as ${label(i)} } from ${at(n, '.standalone.mjs')}`).join('\n'),
          runtime: 'import Ajv from "ajv"; import addFormats from "ajv-formats"\n' +
            'const a = new Ajv({ allErrors: true }); addFormats(a)\n' +
            names.map((n, i) => `export const ${label(i)} = a.compile(${JSON.stringify(schemas[n])})`).join('\n'),
        }
        sizes[set] = {}
        for (const arm of ARMS) {
          const code = await bundle(entries[arm])
          writeFileSync(fileOf(arm, set), code)
          sizes[set][arm] = gzipSync(code, { level: 9 }).length
        }
      } finally {
        rmSync(dirname(work), { recursive: true, force: true })
      }
    }

    log('cold start')
    const cold = {}
    const emptyFile = join(dir, 'empty.mjs')
    writeFileSync(emptyFile, '')
    const spawnMs = (file) => {
      const t = ns()
      const p = spawnSync(process.execPath, [file], { encoding: 'utf8' })
      const took = (ns() - t) / 1e6
      if (p.status !== 0) throw new Error(p.stderr)
      return took
    }
    for (const name of NAMES) {
      const files = { empty: emptyFile }
      for (const arm of ARMS) {
        files[arm] = join(dir, `start-${name}-${arm}.mjs`)
        const ok = arm === 'ata' ? 'check(d).valid' : 'check(d)'
        writeFileSync(files[arm], `import { check } from ${JSON.stringify('./' + `${name}-${arm}.mjs`)}\n` +
          `const d = ${JSON.stringify(CASES[name].good(0))}\nif (!${ok}) process.exit(1)\n`)
      }
      const times = {}
      for (let i = 0; i < 15; i++) for (const k in files) (times[k] ??= []).push(spawnMs(files[k]))
      cold[name] = Object.fromEntries(Object.entries(times).map(([k, v]) => [k, median(v)]))
    }

    log('speed')
    const speed = {}
    for (let i = 0; i < 5; i++) for (const name of NAMES) for (const kind of ['accepted', 'rejected']) for (const arm of ARMS) {
      const p = spawnSync(process.execPath, [SELF, '--time', fileOf(arm, name), arm, name, kind], { encoding: 'utf8' })
      if (p.status !== 0) throw new Error(p.stderr)
      ;(((speed[name] ??= {})[kind] ??= {})[arm] ??= []).push(Number(p.stdout))
    }

    log('writing modules')
    const write = {}
    for (const name of NAMES) {
      const { schema } = CASES[name]
      const jobs = {
        ata: () => toStandaloneModule(new Validator(schema), { format: 'esm' }),
        standalone: () => writeStandalone(schema),
        runtime: () => { const a = new Ajv({ allErrors: true }); addFormats(a); a.compile(schema) },
      }
      const times = {}
      for (let i = 0; i < 300; i++) for (const k in jobs) { const t = ns(); jobs[k](); (times[k] ??= []).push((ns() - t) / 1e3) }
      write[name] = Object.fromEntries(Object.entries(times).map(([k, v]) => [k, median(v)]))
    }

    const out = []
    const row = (...c) => out.push(`| ${c.join(' | ')} |`)
    const int = (n) => Math.round(n).toLocaleString('en-US')
    row('Measure', 'Schema', 'ata build', 'ajv standalone', 'ajv at runtime')
    out.push('|---|---|---|---|---|')
    for (const s in sizes) row('Size, gzipped B', s === 'ten' ? 'ten schemas' : s, ...ARMS.map((a) => int(sizes[s][a])))
    for (const n of NAMES) row('Cold start, ms', n, ...ARMS.map((a) => cold[n][a].toFixed(1)))
    for (const kind of ['accepted', 'rejected']) for (const n of NAMES) {
      row(`${kind[0].toUpperCase() + kind.slice(1)}, ns`, n, ...ARMS.map((a) => {
        const v = speed[n][kind][a]
        return `${median(v).toFixed(1)} (${Math.min(...v).toFixed(1)}-${Math.max(...v).toFixed(1)})`
      }))
    }
    for (const n of NAMES) row('Write or compile, µs', n, ...ARMS.map((a) => int(write[n][a])))
    out.push('')
    out.push(`An empty Node process took ${NAMES.map((n) => cold[n].empty.toFixed(1)).join(', ')} ms in the three cold start rounds.`)
    out.push(`Speed cells are the median of five processes, with the lowest and the highest.`)
    out.push('')
    const v = (p) => JSON.parse(readFileSync(join(ROOT, p, 'package.json'), 'utf8')).version
    out.push(`${cpus()[0].model}, Node ${process.versions.node}, ${new Date().toISOString().slice(0, 10)}, ` +
      `ata-validator ${v('.')}, ajv ${v('node_modules/ajv')}, ajv-formats ${v('node_modules/ajv-formats')}, esbuild ${v('node_modules/esbuild')}.`)
    process.stdout.write(out.join('\n') + '\n')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

if (process.argv[2] === '--time') await timeOne(...process.argv.slice(3))
else await main()
