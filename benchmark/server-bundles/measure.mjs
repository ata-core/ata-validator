// The figures of docs/server-bundles.md: what a server bundle carries with
// each way of running ata on the generated schemas of ./schemas.mjs, how long
// a process takes to build every validator, what a hot check costs, and the
// heap. Everything is built from this checkout of the repository.
//
//   node benchmark/server-bundles/measure.mjs bytes            bundle sizes, esbuild and Rspack
//   node benchmark/server-bundles/measure.mjs arms             writes the timed bundles
//   node benchmark/server-bundles/measure.mjs time <scenarios> <rounds>
//                                                              scenarios: start, start-rejected, warm, hot
//   node benchmark/server-bundles/measure.mjs report           the table, from results.json
//
// Bundles: minified, platform node, ESM, one file; sizes are gzip level 9 of
// that file. Each bundle is run from a directory where Node finds no
// node_modules, and must answer before its size is recorded. Rspack is
// optional: npm install in ./rspack gives its column.
// Timings: every arm a fresh process, arms rotated each round, medians; run
// one timing at a time on a quiet machine. The start figures are milliseconds
// from process start to the end of the scenario, less the same for an empty
// script. Results go to results.json beside this file.

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import zlib from 'node:zlib'
import { execFileSync, spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { generate } from './schemas.mjs'

const HERE = fileURLToPath(new URL('.', import.meta.url))
const ROOT = fileURLToPath(new URL('../..', import.meta.url))
const require = createRequire(import.meta.url)
const esbuild = require('esbuild')
const COUNT = 200
const RESULTS = path.join(HERE, 'results.json')
const results = fs.existsSync(RESULTS) ? JSON.parse(fs.readFileSync(RESULTS, 'utf8')) : {}
const save = () => fs.writeFileSync(RESULTS, JSON.stringify(results, null, 1) + '\n')
const gz = (buf) => zlib.gzipSync(buf, { level: 9 }).length

// The schemas and documents, written where bundles and the CLI read them.
// The directory sits inside the repository so that `ata-validator` resolves to
// this checkout by its own package name, as it does for a test.
const WORK = path.join(HERE, '.work')
const set = () => {
  fs.mkdirSync(WORK, { recursive: true })
  const { schemas, docs } = generate(require(ROOT).Validator, COUNT)
  if (Object.keys(schemas).length !== COUNT) throw new Error(`${Object.keys(schemas).length} schemas with both documents, not ${COUNT}`)
  fs.writeFileSync(path.join(WORK, 'schemas.json'), JSON.stringify(schemas))
  fs.writeFileSync(path.join(WORK, 'docs.json'), JSON.stringify(docs))
  return { schemas, docs, names: Object.keys(schemas) }
}
const spec = (f) => JSON.stringify(path.join(WORK, f).split(path.sep).join('/'))

// The modules `ata build` writes for production (NODE_ENV=production: the
// errors' detail in one runtime file the modules share).
const built = (names) => {
  const dir = path.join(WORK, 'schemas')
  fs.rmSync(dir, { recursive: true, force: true }); fs.mkdirSync(dir, { recursive: true })
  const all = JSON.parse(fs.readFileSync(path.join(WORK, 'schemas.json'), 'utf8'))
  for (const n of names) fs.writeFileSync(path.join(dir, n + '.json'), JSON.stringify(all[n]))
  const out = path.join(WORK, 'built')
  fs.rmSync(out, { recursive: true, force: true })
  execFileSync(process.execPath, [path.join(ROOT, 'bin', 'ata.js'), 'build', 'schemas/*.json', '--out-dir', 'built'], { cwd: WORK, env: { ...process.env, NODE_ENV: 'production' }, stdio: ['ignore', 'ignore', 'inherit'] })
  return (n) => JSON.stringify(path.join(out, n + '.compiled.mjs').split(path.sep).join('/'))
}

const PIECES = "import { formats } from 'ata-validator/features/formats';import { uri } from 'ata-validator/features/uri';import { patterns } from 'ata-validator/features/patterns';Validator.use(formats, uri, patterns);"
const SMALL = "const v=new Validator({type:'object',properties:{a:{type:'integer'}},required:['a']});console.log(v.validate({a:1}).valid,v.validate({a:'x'}).valid)"
// Every validator built and the errors of a rejection read, so a bundler
// keeps what a server that reads errors keeps.
const USE = 'let n=0,e=0;for(const k of Object.keys(ALL)){const v=new Validator(ALL[k]);const r=v.validate(null);n+=r.valid?1:0;e+=r.errors.length}console.log(n,e)'
const programs = (names, mod) => ({
  root: `import { Validator } from 'ata-validator';import ALL from ${spec('schemas.json')};${USE}`,
  rootAlone: `import { Validator } from 'ata-validator';${SMALL}`,
  v2: `import { Validator } from 'ata-validator/v2';${PIECES}import ALL from ${spec('schemas.json')};${USE}`,
  v2Alone: `import { Validator } from 'ata-validator/v2';${SMALL}`,
  v2Pieces: `import { Validator } from 'ata-validator/v2';${PIECES}${SMALL}`,
  built: names.map((n, i) => `import { validate as f${i} } from ${mod(n)}`).join(';') + `;let n=0,e=0;for(const f of [${names.map((n, i) => 'f' + i).join(',')}]){const r=f(null);n+=r.valid?1:0;e+=r.errors.length}console.log(n,e)`,
  // The error runtime the production modules share, alone, used.
  builtRuntime: `import { createErrors } from ${JSON.stringify(path.join(WORK, 'built', 'ata-errors.mjs').split(path.sep).join('/'))};console.log(typeof createErrors)`,
  literals: `import ALL from ${spec('schemas.json')};console.log(Object.keys(ALL).length)`,
})
const EXPECT = { root: `0 ${COUNT}`, v2: `0 ${COUNT}`, built: `0 ${COUNT}`, rootAlone: 'true false', v2Alone: 'true false', v2Pieces: 'true false', builtRuntime: 'function', literals: String(COUNT) }

const runFile = (buf, name) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ata-server-bundles-'))
  try {
    const f = path.join(dir, name)
    fs.writeFileSync(f, buf)
    return execFileSync(process.execPath, [f], { cwd: dir, encoding: 'utf8' }).trim()
  } finally { fs.rmSync(dir, { recursive: true, force: true }) }
}
const viaEsbuild = (code) => {
  const r = esbuild.buildSync({ stdin: { contents: code, resolveDir: WORK, sourcefile: 'in.mjs' }, bundle: true, minify: true, format: 'esm', platform: 'node', write: false, logLevel: 'silent', metafile: true })
  const outside = Object.keys(r.metafile.inputs).filter((k) => /node_modules[\\/]ata-validator/.test(k))
  if (outside.length) throw new Error('resolved ata-validator outside this checkout: ' + outside[0])
  return Buffer.from(r.outputFiles[0].contents)
}
let rspack = null
try { rspack = createRequire(path.join(HERE, 'rspack', 'package.json'))('@rspack/core').rspack } catch {}
const viaRspack = (code) => new Promise((resolve, reject) => {
  const dir = fs.mkdtempSync(path.join(WORK, 'rspack-'))
  const entry = path.join(dir, 'in.mjs'); fs.writeFileSync(entry, code)
  rspack({
    mode: 'production', target: 'node', context: dir, entry, devtool: false,
    output: { path: path.join(dir, 'out'), filename: 'main.mjs', module: true, library: { type: 'module' }, chunkFormat: 'module' },
    experiments: { outputModule: true },
    optimization: { minimize: true, splitChunks: false }, performance: false, stats: 'none',
  }, (err, stats) => {
    try {
      if (err) throw err
      if (stats.hasErrors()) throw new Error(stats.toString({ all: false, errors: true }).slice(0, 2000))
      const files = fs.readdirSync(path.join(dir, 'out'))
      if (files.length !== 1) throw new Error('Rspack wrote ' + files.length + ' files')
      const mods = stats.toJson({ all: false, modules: true }).modules || []
      if (mods.some((m) => /node_modules[\\/]ata-validator/.test(m.nameForCondition || ''))) throw new Error('Rspack resolved ata-validator outside this checkout')
      resolve(fs.readFileSync(path.join(dir, 'out', 'main.mjs')))
    } catch (e) { reject(e) } finally { fs.rmSync(dir, { recursive: true, force: true }) }
  })
})

const cmd = process.argv[2]
if (cmd === 'bytes') {
  const { names } = set()
  const P = programs(names, built(names))
  const out = { count: COUNT, node: process.version, esbuild: require('esbuild/package.json').version, rspack: rspack ? createRequire(path.join(HERE, 'rspack', 'package.json'))('@rspack/core/package.json').version : null, rows: {} }
  for (const [k, code] of Object.entries(P)) {
    const row = {}
    const e = viaEsbuild(code)
    if (runFile(e, 'main.mjs') !== EXPECT[k]) throw new Error(k + ': the esbuild bundle answered ' + runFile(e, 'main.mjs'))
    row.esbuild = { raw: e.length, gzip: gz(e) }
    if (rspack) {
      const r = await viaRspack(code)
      const ran = runFile(r, 'main.mjs')
      if (ran !== EXPECT[k]) throw new Error(k + ': the Rspack bundle answered ' + ran)
      row.rspack = { raw: r.length, gzip: gz(r) }
    }
    out.rows[k] = row
    console.log(k.padEnd(14), JSON.stringify(row))
  }
  out.builtPerSchema = Math.round((out.rows.built.esbuild.gzip - out.rows.builtRuntime.esbuild.gzip) / COUNT)
  results.bytes = out; save()
} else if (cmd === 'arms') {
  // One file per arm, every arm with the same schemas, documents and driver.
  const { names } = set()
  const mod = built(names)
  const DRIVER = fs.readFileSync(path.join(HERE, 'driver.js'), 'utf8')
  const lit = `import ALL from ${spec('schemas.json')};import DOCS from ${spec('docs.json')};`
  const viaV = 'const mk=(n)=>{const v=new Validator(ALL[n]);return {validate:(d)=>v.validate(d),isValid:(d)=>v.isValidObject(d)}};'
  const ARMS = {
    empty: 'const end = performance.now(); const c = process.cpuUsage(); console.log(JSON.stringify({ end, cpu: (c.user + c.system) / 1000, ok: true }))',
    root: `import { Validator } from 'ata-validator';${lit}${viaV}\n${DRIVER}`,
    v2: `import { Validator } from 'ata-validator/v2';${PIECES}${lit}${viaV}\n${DRIVER}`,
    built: `import DOCS from ${spec('docs.json')};` + names.map((n, i) => `import { validate as a${i}, isValid as b${i} } from ${mod(n)}`).join(';') + `;const M={${names.map((n, i) => `${JSON.stringify(n)}:{validate:a${i},isValid:b${i}}`).join(',')}};const mk=(n)=>M[n];\n${DRIVER}`,
  }
  const dir = path.join(WORK, 'arms'); fs.mkdirSync(dir, { recursive: true })
  for (const [k, code] of Object.entries(ARMS)) fs.writeFileSync(path.join(dir, k + '.mjs'), viaEsbuild(code))
  console.log('arms in', dir)
} else if (cmd === 'time') {
  const scenarios = process.argv[3].split(',')
  const rounds = +process.argv[4]
  const dir = path.join(WORK, 'arms')
  // The same file under two names: the spread of an arm against itself.
  const ARMS = { empty: 'empty', root: 'root', 'root (again)': 'root', v2: 'v2', 'v2 (again)': 'v2', built: 'built' }
  const med = (a) => { const s = [...a].sort((x, y) => x - y); return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2 }
  results.time ||= {}
  for (const sc of scenarios) {
    const use = Object.keys(ARMS).filter((a) => !(a === 'empty' && (sc === 'warm' || sc === 'hot')))
    // Each arm runs from a copy outside the repository, where no node_modules is in reach.
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ata-server-bundles-'))
    for (const f of new Set(Object.values(ARMS))) fs.copyFileSync(path.join(dir, f + '.mjs'), path.join(tmp, f + '.mjs'))
    const samples = Object.fromEntries(use.map((a) => [a, []]))
    const load = [os.loadavg()[0]]
    let cpu = 0; let wall = 0
    for (let r = 0; r < rounds; r++) {
      for (let i = 0; i < use.length; i++) {
        const a = use[(i + r) % use.length]
        const t = process.hrtime.bigint()
        const p = spawnSync(process.execPath, [path.join(tmp, ARMS[a] + '.mjs'), sc], { cwd: tmp, encoding: 'utf8', env: { ...process.env, ATA_NO_NATIVE: '1' } })
        const w = Number(process.hrtime.bigint() - t) / 1e6
        const j = JSON.parse(p.stdout.trim().split('\n').pop())
        if (j.ok === false) throw new Error(`${a} ${sc}: a wrong verdict`)
        cpu += j.cpu; wall += w
        samples[a].push(j)
      }
    }
    fs.rmSync(tmp, { recursive: true, force: true })
    load.push(os.loadavg()[0])
    const res = { rounds, node: process.version, load, cpuOverWall: cpu / wall, arms: {} }
    for (const a of use) {
      const s = samples[a]
      const row = { end: med(s.map((x) => x.end)) }
      if (s[0].warm) { row.warm = {}; for (const m of Object.keys(s[0].warm)) row.warm[m] = med(s.map((x) => x.warm[m])); row.heap = med(s.map((x) => x.heap)) }
      if (s[0].hot) { row.hot = {}; for (const z of Object.keys(s[0].hot)) { row.hot[z] = {}; for (const m of Object.keys(s[0].hot[z])) row.hot[z][m] = med(s.map((x) => x.hot[z][m])) } row.sizes = s[0].sizes; row.names = s[0].names }
      res.arms[a] = row
    }
    results.time[sc] = res; save()
    console.log(sc, `${rounds} rounds, load ${load.map((x) => x.toFixed(1)).join(' to ')}, cpu over wall ${res.cpuOverWall.toFixed(2)}`)
    for (const a of use) console.log('  ' + a.padEnd(14), JSON.stringify(res.arms[a]))
  }
} else if (cmd === 'report') {
  const b = results.bytes.rows; const t = results.time
  const start = (sc, a) => t[sc].arms[a].end - t[sc].arms.empty.end
  const kb = (n) => (n / 1000).toFixed(1) + ' kB'
  const ms = (n) => n.toFixed(1) + ' ms'
  const row = (name, bytes, alone, a) => `| ${name} | ${bytes} | ${alone} | ${ms(start('start', a))} | ${ms(start('start-rejected', a))} | ${Math.round(t.warm.arms[a].warm['validate, accepted'])} ns | ${Math.round(t.hot.arms[a].hot.median.accepted)} ns | ${(t.warm.arms[a].heap / 1048576).toFixed(1)} MiB |`
  console.log(`| | bundle, ${COUNT} schemas (esbuild / Rspack) | the entry alone | ${COUNT} validators built, one accepted document each | the same, and one rejected each | a hot check, ${COUNT} validators in turn | a hot check, one validator alone | heap |`)
  console.log('|---|---:|---:|---:|---:|---:|---:|---:|')
  const two = (r) => r.rspack ? `${kb(r.esbuild.gzip)} / ${kb(r.rspack.gzip)}` : kb(r.esbuild.gzip)
  console.log(row('`ata-validator` on Node', two(b.root), kb(b.rootAlone.esbuild.gzip), 'root'))
  console.log(row('`ata-validator/v2` with `formats`, `uri`, `patterns`', two(b.v2), kb(b.v2Alone.esbuild.gzip), 'v2'))
  console.log(row('modules written by `ata build` (production)', two(b.built), 'none', 'built'))
  const again = (sc, k) => `${k}: root ${start(sc, 'root').toFixed(1)} / ${start(sc, 'root (again)').toFixed(1)}, v2 ${start(sc, 'v2').toFixed(1)} / ${start(sc, 'v2 (again)').toFixed(1)}`
  console.log('\nsame file twice:', again('start', 'start'), ';', again('start-rejected', 'start-rejected'))
  console.log('warm twice: root', t.warm.arms.root.warm['validate, accepted'], t.warm.arms['root (again)'].warm['validate, accepted'], 'v2', t.warm.arms.v2.warm['validate, accepted'], t.warm.arms['v2 (again)'].warm['validate, accepted'])
  const compile = (start('start-rejected', 'root') - start('start-rejected', 'v2')) / COUNT
  const gainTurn = t.warm.arms.v2.warm['validate, accepted'] - t.warm.arms.root.warm['validate, accepted']
  const gainAlone = t.hot.arms.v2.hot.median.accepted - t.hot.arms.root.hot.median.accepted
  console.log(`\nroot compile over the 2.0 engine: ${(compile).toFixed(3)} ms a schema; repaid after ${Math.round(compile * 1e6 / gainTurn)} accepted calls in turn, ${Math.round(compile * 1e6 / gainAlone)} alone`)
  console.log('hot alone, all three schemas:', JSON.stringify(Object.fromEntries(['root', 'v2', 'built'].map((a) => [a, t.hot.arms[a].hot]))))
  console.log('warm, all rows:', JSON.stringify(Object.fromEntries(['root', 'v2', 'built'].map((a) => [a, t.warm.arms[a].warm]))))
  console.log('bytes:', JSON.stringify(b), 'per schema', results.bytes.builtPerSchema)
} else {
  console.log('usage: measure.mjs bytes | arms | time <start,start-rejected,warm,hot> <rounds> | report')
}
