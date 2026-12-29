// The server gate: the rows a process holding many validators feels, compared between two trees.
//
// A server keeps hundreds of small validators and calls each a few thousand times an hour, so most of
// them run below V8's optimizing tier for a long time. The rows here therefore state the calls each
// validator has had (a fixed call window), the Node version, and the tier, rather than a CPU warm-up.
//
//   node benchmark/bench_server_rows.mjs count <base tree> <test tree> [--schemastore <dir>] [--ref <1.x tree>] [--node <bin>]
//       Instructions per call by difference of two run lengths (macOS /usr/bin/time -l or Linux perf stat).
//       Not load-sensitive. A row more than 3 percent above the base is flagged.
//   node benchmark/bench_server_rows.mjs time <base tree> <test tree> [--passes n] [--node <bin>]
//       ns per call, one process per row and tree, the trees interleaved in a fresh order each pass, the base
//       twice (A/A). A row whose median ratio is above the A/A maximum is flagged.
//   --ref <tree>: a third arm, the 1.x release a server would come from (1.66.2), reported as ref/base and
//       never flagged: it says where 2.0 stands against 1.x, not whether the change regressed.
//
// Rows:
//   set early / set late: the 200 schemas of benchmark/server-bundles/schemas.mjs, root Validator, every
//     validator called in turn, 50 calls each a round; calls 1,500 to 7,500 of each (early, Maglev on Node 24
//     to 26) and 30,000 to 40,000 (late, TurboFan); four rows: accepted and rejected verdict
//     (isValidObject), errors read (validate on the rejected document), accepted through validate().
//   set first 64 calls: calls 16 to 64 of each validator, which the small twin answers.
//   set tiers: the early set rows again under --no-turbofan and under --no-maglev --no-turbofan (count only).
//   set interpreter: the set with engine: 'interpreter' (accepted verdict).
//   openapi: an OpenAPI document whose references point into #/components/schemas (the interpreter answers it).
//   schemastore <name>: isValidObject on the schema's first accepted sample, after 30,000 calls, default flags
//     and --no-turbofan; with --schemastore only. traefik-v3 also through validate(), whose function is too
//     large to leave Maglev.
// The trees are directories holding a built ata-validator (a checkout, an npm package, a git archive).
import { spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { readFileSync, readdirSync, existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { platform } from 'node:os'
import { fileURLToPath, pathToFileURL } from 'node:url'

const SELF = fileURLToPath(import.meta.url)
const HERE = import.meta.dirname
const SS_DEFAULT = ['gcp-blueprint-metadata', 'specmatic', 'traefik-v3', 'abc-inventory-module-data-5.2.0', 'json-patch', 'solidaritySchema', 'devinit.schema-2.0', 'bun-lock', 'utam-page-object']

// ---- one row in one process --------------------------------------------------------------------------
// child <tree> <row> <arg> : COUNT=<calls per validator, from the first> runs and exits (instruction counts);
// otherwise PRE,WIN (calls per validator before and inside the timed window) prints {ns}.
async function child (tree, row, arg) {
  const require = createRequire(join(resolve(tree), 'x.js'))
  const { Validator } = require('./index.js')
  let fns = [], docs = []
  if (row.startsWith('set')) {
    const { generate } = await import(pathToFileURL(join(HERE, 'server-bundles/schemas.mjs')).href)
    const { schemas, docs: D } = generate(Validator, 200)
    const opts = row === 'set-interp' ? { engine: 'interpreter' } : undefined
    const kind = arg === 'check-invalid' || arg === 'errors-invalid' ? 'invalid' : 'valid'
    for (const name of Object.keys(schemas)) {
      const v = new Validator(schemas[name], opts)
      fns.push(arg.startsWith('check') ? (d) => v.isValidObject(d) : arg === 'errors-invalid' ? (d) => { const r = v.validate(d); return r.errors.length > 0 && r.errors[0].message.length > 0 ? false : r.valid } : (d) => v.validate(d).valid)
      docs.push(JSON.parse(JSON.stringify(D[name][kind])))
    }
  } else if (row === 'openapi') {
    const ref = (n) => ({ $ref: '#/components/schemas/' + n })
    const schema = { type: 'object', components: { schemas: { Tag: { type: 'object', properties: { id: { type: 'integer' }, name: { type: 'string', maxLength: 32 } }, required: ['id'] }, Pet: { type: 'object', properties: { id: { type: 'integer', minimum: 1 }, name: { type: 'string', minLength: 1 }, tags: { type: 'array', items: ref('Tag') }, status: { type: 'string', enum: ['available', 'pending', 'sold'] } }, required: ['id', 'name'] } } }, properties: { pets: { type: 'array', items: ref('Pet') } }, required: ['pets'] }
    const v = new Validator(schema)
    fns = [(d) => v.isValidObject(d)]
    docs = [{ pets: [0, 1, 2].map((i) => ({ id: i + 1, name: 'p' + i, tags: [{ id: 1, name: 't' }, { id: 2 }], status: 'available' })) }]
  } else if (row === 'schemastore') {
    const [dir, name, method] = arg.split('|')
    const v = new Validator(JSON.parse(readFileSync(`${dir}/schemas/json/${name}.json`, 'utf8')))
    let d
    for (const f of readdirSync(`${dir}/test/${name}`).filter((x) => x.endsWith('.json')).sort()) { try { const x = JSON.parse(readFileSync(`${dir}/test/${name}/${f}`, 'utf8')); if (v.isValidObject(x)) { d = x; break } } catch {} }
    if (d === undefined) { console.log(JSON.stringify({ skip: 'no accepted sample' })); return }
    fns = [method === 'validate' ? (x) => v.validate(x).valid : (x) => v.isValidObject(x)]
    docs = [d]
  }
  const n = fns.length
  const want = !(arg === 'check-invalid' || arg === 'errors-invalid')
  for (let i = 0; i < n; i++) if (fns[i](docs[i]) !== want) throw new Error(`${row} ${arg}: schema ${i} answered ${!want}`)
  const round = n > 1 ? 50 : 1000
  let sink = 0
  const run = (calls) => { for (let c = 0; c < calls; c += round) { const m = Math.min(round, calls - c); for (let i = 0; i < n; i++) { const f = fns[i], d = docs[i]; for (let k = 0; k < m; k++) if (f(d)) sink++ } } }
  if (process.env.COUNT) { run(+process.env.COUNT); process.exit(0) }
  const [pre, win] = (process.env.WINDOW || '1500,6000').split(',').map(Number)
  run(pre)
  const c0 = process.cpuUsage(); const t0 = process.hrtime.bigint(); run(win); const wall = Number(process.hrtime.bigint() - t0); const cu = process.cpuUsage(c0)
  console.log(JSON.stringify({ ns: wall / (win * n), cpuOverWall: ((cu.user + cu.system) * 1000) / wall, sink }))
}

// ---- rows -----------------------------------------------------------------------------------------------
function rows (opts) {
  const R = []
  // The first 64 calls of each validator: after the sixteenth validator of a process the small twin, an
  // interpreted engine, answers them (lib/codegen-engine.js), so this row is the interpreter's.
  R.push({ id: 'set first 64 calls check-valid', row: 'set', arg: 'check-valid', count: [16, 64], window: '16,48' })
  for (const a of ['check-valid', 'check-invalid', 'errors-invalid', 'validate-valid']) {
    R.push({ id: `set early ${a}`, row: 'set', arg: a, count: [1500, 7500], window: '1500,6000' })
    R.push({ id: `set late ${a}`, row: 'set', arg: a, count: [30000, 40000], window: '30000,10000' })
  }
  if (opts.count) for (const flags of [['--no-turbofan'], ['--no-maglev', '--no-turbofan']]) for (const a of ['check-valid', 'check-invalid']) R.push({ id: `set ${flags.join(' ')} ${a}`, row: 'set', arg: a, count: [1500, 7500], flags })
  R.push({ id: 'set interpreter check-valid', row: 'set-interp', arg: 'check-valid', count: [1500, 7500], window: '1500,6000' })
  R.push({ id: 'openapi components (interpreter)', row: 'openapi', arg: 'check-valid', count: [30000, 130000], window: '30000,100000' })
  if (opts.schemastore) {
    for (const s of opts.schemas) {
      R.push({ id: `schemastore ${s}`, row: 'schemastore', arg: `${opts.schemastore}|${s}|isValidObject`, count: [35000, 75000], window: '30000,40000' })
      if (opts.count) R.push({ id: `schemastore ${s} --no-turbofan`, row: 'schemastore', arg: `${opts.schemastore}|${s}|isValidObject`, count: [5000, 25000], flags: ['--no-turbofan'] })
    }
    R.push({ id: 'schemastore traefik-v3 validate()', row: 'schemastore', arg: `${opts.schemastore}|traefik-v3|validate`, count: [35000, 75000], window: '30000,40000' })
  }
  return R
}

// ---- drivers --------------------------------------------------------------------------------------------
const counter = () => platform() === 'darwin'
  ? (node, args, env) => { const r = spawnSync('/usr/bin/time', ['-l', node, ...args], { encoding: 'utf8', env: { ...process.env, ...env } }); const m = /(\d+)\s+instructions retired/.exec(r.stderr); if (r.status || !m) throw new Error(r.stderr.slice(-400)); return +m[1] }
  : (node, args, env) => { const r = spawnSync('perf', ['stat', '-x,', '-e', 'instructions:u', node, ...args], { encoding: 'utf8', env: { ...process.env, ...env } }); const m = /^(\d+),/m.exec(r.stderr); if (r.status || !m) throw new Error(r.stderr.slice(-400)); return +m[1] }

function count (node, trees, opts) {
  if (opts.ref) trees = [...trees, opts.ref]
  const ic = counter()
  console.log(`node ${spawnSync(node, ['-v'], { encoding: 'utf8' }).stdout.trim()}, instructions per call, ${trees.join(' against ')}`)
  for (const r of rows({ ...opts, count: true })) {
    const per = trees.map((t) => {
      const args = [...(r.flags || []), SELF, 'child', t, r.row, r.arg]
      const [a, b] = r.count.map((c) => ic(node, args, { COUNT: String(c) }))
      const calls = (r.count[1] - r.count[0]) * (r.row.startsWith('set') ? 200 : 1)
      return (b - a) / calls
    })
    const ratio = per[1] / per[0]
    console.log(`${r.id.padEnd(58)} ${per.map((x) => x.toFixed(0).padStart(9)).join(' ')}  ${ratio.toFixed(3)}${ratio > 1.03 ? '  ABOVE' : ''}${per[2] !== undefined ? `  ref/base ${(per[2] / per[0]).toFixed(3)}` : ''}`)
  }
}

function time (node, trees, opts) {
  const arms = [['base', trees[0]], ['base#2', trees[0]], ['test', trees[1]], ...(opts.ref ? [['ref', opts.ref]] : [])]
  console.log(`node ${spawnSync(node, ['-v'], { encoding: 'utf8' }).stdout.trim()}, ns per call, ${opts.passes} passes, test and A/A as ratios to base`)
  const R = rows({ ...opts, count: false })
  const res = new Map(R.map((r) => [r.id, []]))
  for (let p = 0; p < opts.passes; p++) {
    for (const r of R) {
      const got = {}
      for (const [name, t] of arms.map((a) => [Math.random(), a]).sort((x, y) => x[0] - y[0]).map(([, a]) => a)) {
        const out = spawnSync(node, [...(r.flags || []), SELF, 'child', t, r.row, r.arg], { encoding: 'utf8', env: { ...process.env, WINDOW: r.window } })
        if (out.status) throw new Error(out.stderr.slice(-400))
        const x = JSON.parse(out.stdout.trim().split('\n').pop())
        if (x.skip) continue
        got[name] = x.cpuOverWall >= 0.97 ? x.ns : NaN
      }
      res.get(r.id).push(got)
    }
  }
  const med = (xs) => { const s = xs.filter(Number.isFinite).sort((a, b) => a - b); return s.length ? s[s.length >> 1] : NaN }
  for (const r of R) {
    const ps = res.get(r.id)
    const t = ps.map((g) => g.test / g.base), aa = ps.map((g) => g['base#2'] / g.base).filter(Number.isFinite)
    const m = med(t), hi = Math.max(...aa)
    console.log(`${r.id.padEnd(46)} base ${med(ps.map((g) => g.base)).toFixed(1).padStart(9)} test ${med(ps.map((g) => g.test)).toFixed(1).padStart(9)}  ratio ${m.toFixed(3)}  A/A [${Math.min(...aa).toFixed(3)}, ${hi.toFixed(3)}]${m > hi ? '  ABOVE BAND' : ''}${opts.ref ? `  ref/base ${med(ps.map((g) => g.ref / g.base)).toFixed(3)}` : ''}`)
  }
}

const argv = process.argv.slice(2)
if (argv[0] === 'child') await child(argv[1], argv[2], argv[3])
else {
  const opt = (k, d) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : d }
  const trees = argv.slice(1, 3).map((t) => resolve(t))
  if (trees.length !== 2 || !trees.every((t) => existsSync(join(t, 'index.js')))) { console.error('usage: node benchmark/bench_server_rows.mjs <count|time> <base tree> <test tree> [--schemastore <dir>] [--ref <1.x tree>] [--passes n] [--node <bin>]'); process.exit(2) }
  const opts = { ref: opt('--ref') ? resolve(opt('--ref')) : undefined, schemastore: opt('--schemastore'), schemas: (opt('--schemas') || SS_DEFAULT.join(',')).split(','), passes: +opt('--passes', 4) }
  const node = opt('--node', process.execPath)
  if (argv[0] === 'count') count(node, trees, opts)
  else if (argv[0] === 'time') time(node, trees, opts)
  else { console.error('first argument: count or time'); process.exit(2) }
}
