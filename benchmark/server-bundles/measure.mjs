// The figures of docs/server-bundles.md: what a server bundle carries with
// each way of running ata on the generated schemas of ./schemas.mjs, how long
// a process takes to build every validator, what a hot check costs, and the
// heap. Everything is built from this checkout of the repository.
//
//   node benchmark/server-bundles/measure.mjs bytes            bundle sizes, esbuild and Rspack
//   node benchmark/server-bundles/measure.mjs arms             writes the timed bundles
//   node benchmark/server-bundles/measure.mjs time <scenarios> <rounds>
//                                                              scenarios: start, start-rejected, warm, hot,
//                                                              warm-turning, hot-turning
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

// The pieces these schemas need on ata-validator/v2: a schema that needs one
// not registered is refused on its first call.
const PIECES = "import { formats } from 'ata-validator/features/formats';import { uri } from 'ata-validator/features/uri';import { patterns } from 'ata-validator/features/patterns';import { pattern } from 'ata-validator/features/pattern';import { more } from 'ata-validator/features/more';Validator.use(formats, uri, patterns, pattern, more);"
// The same with codegen: generated code for a validator that gets hot, the
// generator loaded by the first one (lib/features/codegen.js).
const PIECES_CG = PIECES + "import { codegen } from 'ata-validator/features/codegen';Validator.use(codegen);"
// Counts the validators handed over to generated code, for the driver (HANDED).
const HAND = 'let H=0;{const t=Validator.prototype._tierUp;Validator.prototype._tierUp=function(){return t.call(this).then((ok)=>{if(ok)H++;return ok})}}const HANDED=()=>H;'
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
  v2cg: `import { Validator } from 'ata-validator/v2';${PIECES_CG}import ALL from ${spec('schemas.json')};${USE}`,
  v2cgPieces: `import { Validator } from 'ata-validator/v2';${PIECES_CG}${SMALL}`,
  built: names.map((n, i) => `import { validate as f${i} } from ${mod(n)}`).join(';') + `;let n=0,e=0;for(const f of [${names.map((n, i) => 'f' + i).join(',')}]){const r=f(null);n+=r.valid?1:0;e+=r.errors.length}console.log(n,e)`,
  // The error runtime the production modules share, alone, used.
  builtRuntime: `import { createErrors } from ${JSON.stringify(path.join(WORK, 'built', 'ata-errors.mjs').split(path.sep).join('/'))};console.log(typeof createErrors)`,
  literals: `import ALL from ${spec('schemas.json')};console.log(Object.keys(ALL).length)`,
})
const EXPECT = { root: `0 ${COUNT}`, v2: `0 ${COUNT}`, v2cg: `0 ${COUNT}`, built: `0 ${COUNT}`, rootAlone: 'true false', v2Alone: 'true false', v2Pieces: 'true false', v2cgPieces: 'true false', builtRuntime: 'function', literals: String(COUNT) }
// The programs whose generator a split build puts in a chunk of its own.
const SPLIT = ['v2cg', 'v2cgPieces']

const runFile = (buf, name) => runFiles({ [name]: buf }, name)
// Several files of one build written side by side, the entry run.
const runFiles = (files, main) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ata-server-bundles-'))
  try {
    for (const [n, buf] of Object.entries(files)) fs.writeFileSync(path.join(dir, n), buf)
    return execFileSync(process.execPath, [path.join(dir, main)], { cwd: dir, encoding: 'utf8' }).trim()
  } finally { fs.rmSync(dir, { recursive: true, force: true }) }
}
const viaEsbuild = (code) => {
  const r = esbuild.buildSync({ stdin: { contents: code, resolveDir: WORK, sourcefile: 'in.mjs' }, bundle: true, minify: true, format: 'esm', platform: 'node', write: false, logLevel: 'silent', metafile: true })
  const outside = Object.keys(r.metafile.inputs).filter((k) => /node_modules[\\/]ata-validator/.test(k))
  if (outside.length) throw new Error('resolved ata-validator outside this checkout: ' + outside[0])
  if (r.outputFiles.length !== 1) throw new Error('esbuild wrote ' + r.outputFiles.length + ' files')
  return Buffer.from(r.outputFiles[0].contents)
}
// With code splitting: { files: { name: bytes }, main }, the entry named main.mjs.
const viaEsbuildSplit = (code) => {
  const r = esbuild.buildSync({ stdin: { contents: code, resolveDir: WORK, sourcefile: 'main.mjs' }, bundle: true, minify: true, format: 'esm', platform: 'node', splitting: true, outdir: path.join(WORK, 'split-out'), entryNames: 'main', write: false, logLevel: 'silent', metafile: true })
  const outside = Object.keys(r.metafile.inputs).filter((k) => /node_modules[\\/]ata-validator/.test(k))
  if (outside.length) throw new Error('resolved ata-validator outside this checkout: ' + outside[0])
  return { files: Object.fromEntries(r.outputFiles.map((f) => [path.basename(f.path), Buffer.from(f.contents)])), main: 'main.js' }
}
let rspack = null
try { rspack = createRequire(path.join(HERE, 'rspack', 'package.json'))('@rspack/core').rspack } catch {}
// One file; with split, the files of a build that keeps its dynamic imports
// in chunks of their own, as { files, main }. One file needs asyncChunks off
// for a program with a dynamic import (the codegen piece's generator).
const viaRspack = (code, split = false) => new Promise((resolve, reject) => {
  const dir = fs.mkdtempSync(path.join(WORK, 'rspack-'))
  const entry = path.join(dir, 'in.mjs'); fs.writeFileSync(entry, code)
  rspack({
    mode: 'production', target: 'node', context: dir, entry, devtool: false,
    output: { path: path.join(dir, 'out'), filename: 'main.mjs', module: true, library: { type: 'module' }, chunkFormat: 'module', asyncChunks: split },
    experiments: { outputModule: true },
    optimization: { minimize: true, splitChunks: false }, performance: false, stats: 'none',
  }, (err, stats) => {
    try {
      if (err) throw err
      if (stats.hasErrors()) throw new Error(stats.toString({ all: false, errors: true }).slice(0, 2000))
      const files = fs.readdirSync(path.join(dir, 'out'))
      if (!split && files.length !== 1) throw new Error('Rspack wrote ' + files.length + ' files')
      const mods = stats.toJson({ all: false, modules: true }).modules || []
      if (mods.some((m) => /node_modules[\\/]ata-validator/.test(m.nameForCondition || ''))) throw new Error('Rspack resolved ata-validator outside this checkout')
      resolve(split ? { files: Object.fromEntries(files.map((f) => [f, fs.readFileSync(path.join(dir, 'out', f))])), main: 'main.mjs' } : fs.readFileSync(path.join(dir, 'out', 'main.mjs')))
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
    // The split build: the entry and each chunk, gzip level 9 each.
    if (SPLIT.includes(k)) {
      const sizes = (b) => Object.fromEntries(Object.entries(b.files).map(([n, f]) => [n === b.main ? 'entry' : n, { raw: f.length, gzip: gz(f) }]))
      const check = (b, by) => { const ran = runFiles(b.files, b.main); if (ran !== EXPECT[k]) throw new Error(k + ': the split ' + by + ' build answered ' + ran) }
      const se = viaEsbuildSplit(code); check(se, 'esbuild'); row.esbuildSplit = sizes(se)
      if (rspack) { const sr = await viaRspack(code, true); check(sr, 'Rspack'); row.rspackSplit = sizes(sr) }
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
    v2cg: `import { Validator } from 'ata-validator/v2';${PIECES_CG}${HAND}${lit}${viaV}\n${DRIVER}`,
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
  const ARMS = { empty: 'empty', root: 'root', 'root (again)': 'root', v2: 'v2', 'v2 (again)': 'v2', v2cg: 'v2cg', 'v2cg (again)': 'v2cg', built: 'built' }
  const HOT = ['warm', 'hot', 'warm-turning', 'hot-turning']
  const med = (a) => { const s = [...a].sort((x, y) => x - y); return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2 }
  results.time ||= {}
  for (const sc of scenarios) {
    const use = Object.keys(ARMS).filter((a) => !(a === 'empty' && HOT.includes(sc)))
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
        // Where the event loop turns, every validator of the codegen arm must
        // have been handed over, or its row is the table core's.
        const want = sc === 'warm-turning' ? COUNT : sc === 'hot-turning' ? 3 : null
        if (ARMS[a] === 'v2cg' && want !== null && j.handed !== want) throw new Error(`${a} ${sc}: ${j.handed} validators handed over, not ${want}`)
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
      if (s[0].handed != null) row.handed = s.map((x) => x.handed)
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
  // TBD for a figure results.json does not hold (an arm or a scenario not yet timed).
  const has = (sc, a) => !!(t[sc] && t[sc].arms[a])
  const start = (sc, a) => has(sc, a) && has(sc, 'empty') ? t[sc].arms[a].end - t[sc].arms.empty.end : NaN
  const kb = (n) => n == null ? 'TBD' : (n / 1000).toFixed(1) + ' kB'
  const ms = (n) => Number.isNaN(n) ? 'TBD' : n.toFixed(1) + ' ms'
  const ns = (sc, a, f) => has(sc, a) ? Math.round(f(t[sc].arms[a])) + ' ns' : 'TBD'
  const mib = (sc, a) => has(sc, a) ? (t[sc].arms[a].heap / 1048576).toFixed(1) + ' MiB' : 'TBD'
  // The codegen arm's hot cells come from the scenarios where the event loop
  // turns: in `warm` and `hot` it never hands a validator over.
  const row = (name, bytes, alone, a, w = 'warm', h = 'hot') => `| ${name} | ${bytes} | ${alone} | ${ms(start('start', a))} | ${ms(start('start-rejected', a))} | ${ns(w, a, (x) => x.warm['validate, accepted'])} | ${ns(h, a, (x) => x.hot.median.accepted)} | ${mib(w, a)} |`
  console.log(`| | bundle, ${COUNT} schemas (esbuild / Rspack) | the entry alone | ${COUNT} validators built, one accepted document each | the same, and one rejected each | a hot check, ${COUNT} validators in turn | a hot check, one validator alone | heap |`)
  console.log('|---|---:|---:|---:|---:|---:|---:|---:|')
  const two = (r) => r.rspack ? `${kb(r.esbuild.gzip)} / ${kb(r.rspack.gzip)}` : kb(r.esbuild.gzip)
  console.log(row('`ata-validator` on Node', two(b.root), kb(b.rootAlone.esbuild.gzip), 'root'))
  console.log(row('`ata-validator/v2` with `formats`, `uri`, `patterns`, `pattern`, `more`', two(b.v2), kb(b.v2Alone.esbuild.gzip), 'v2'))
  console.log(row('`ata-validator/v2` with `formats`, `uri`, `patterns`, `pattern`, `more`, `codegen`', two(b.v2cg), kb(b.v2Alone.esbuild.gzip), 'v2cg', 'warm-turning', 'hot-turning'))
  console.log(row('modules written by `ata build` (production)', two(b.built), 'none', 'built'))
  // The figures the text derives from the rows, each where results.json holds what it needs.
  const line = (label, f) => { let v; try { v = f() } catch { v = 'not yet timed' } console.log(label, v) }
  const tw = () => t['warm-turning'].arms; const th = () => t['hot-turning'].arms
  const acc = (x) => x.warm['validate, accepted']
  line('\nsame file twice, start:', () => ['root', 'v2', 'v2cg'].map((a) => `${a} ${ms(start('start', a))} / ${ms(start('start', a + ' (again)'))}`).join(', '))
  line('same file twice, start-rejected:', () => ['root', 'v2', 'v2cg'].map((a) => `${a} ${ms(start('start-rejected', a))} / ${ms(start('start-rejected', a + ' (again)'))}`).join(', '))
  line('warm twice:', () => ['root', 'v2'].map((a) => `${a} ${acc(t.warm.arms[a])} / ${acc(t.warm.arms[a + ' (again)'])}`).join(', '))
  line('warm-turning twice:', () => ['root', 'v2', 'v2cg'].map((a) => `${a} ${acc(tw()[a])} / ${acc(tw()[a + ' (again)'])}`).join(', '))
  line('root compile over the 2.0 engine:', () => { const compile = (start('start-rejected', 'root') - start('start-rejected', 'v2')) / COUNT; return `${compile.toFixed(3)} ms a schema; repaid after ${Math.round(compile * 1e6 / (acc(t.warm.arms.v2) - acc(t.warm.arms.root)))} accepted calls in turn, ${Math.round(compile * 1e6 / (t.hot.arms.v2.hot.median.accepted - t.hot.arms.root.hot.median.accepted))} alone` })
  line('hot alone, all three schemas:', () => JSON.stringify(Object.fromEntries(['root', 'v2', 'built'].map((a) => [a, t.hot.arms[a].hot]))))
  line('warm, all rows:', () => JSON.stringify(Object.fromEntries(['root', 'v2', 'built'].map((a) => [a, t.warm.arms[a].warm]))))
  line('codegen arm in loops that never yield (warm, hot), accepted and handed over:', () => JSON.stringify({ warm: [acc(t.warm.arms.v2cg), t.warm.arms.v2cg.handed], hot: [t.hot.arms.v2cg.hot.median.accepted, t.hot.arms.v2cg.handed] }))
  line('warm-turning, all rows:', () => JSON.stringify(Object.fromEntries(['root', 'v2', 'v2cg', 'built'].map((a) => [a, tw()[a].warm]))))
  line('hot-turning, all three schemas:', () => JSON.stringify(Object.fromEntries(['root', 'v2', 'v2cg', 'built'].map((a) => [a, th()[a].hot]))))
  line('codegen arm over root, accepted, warm-turning in turn and hot-turning alone:', () => `${(acc(tw().v2cg) / acc(tw().root)).toFixed(3)}, ${(th().v2cg.hot.median.accepted / th().root.hot.median.accepted).toFixed(3)}`)
  line('root, warm against warm-turning:', () => `${acc(t.warm.arms.root)} / ${acc(tw().root)}`)
  console.log('bytes:', JSON.stringify(b), 'per schema', results.bytes.builtPerSchema)
  line('codegen arm, split builds:', () => JSON.stringify({ v2cg: { esbuild: b.v2cg.esbuildSplit, rspack: b.v2cg.rspackSplit }, v2cgPieces: { esbuild: b.v2cgPieces.esbuildSplit, rspack: b.v2cgPieces.rspackSplit } }))
} else {
  console.log('usage: measure.mjs bytes | arms | time <start,start-rejected,warm,hot,warm-turning,hot-turning> <rounds> | report')
}
