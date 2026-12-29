// The driver every timed arm of measure.mjs shares, appended to the arm's own
// lines, which define DOCS (an accepted and a rejected document per schema)
// and mk(name), giving { validate, isValid } for one schema. The scenario is
// the first argument. The last line printed is JSON for measure.mjs.
const NAMES = Object.keys(DOCS)
const SC = process.argv[2]
// HANDED, where an arm defines it, counts its validators handed over to
// generated code (the codegen piece on ata-validator/v2).
const handed = () => typeof HANDED === 'function' ? HANDED() : null
const fin = (extra) => { const end = performance.now(); const c = process.cpuUsage(); console.log(JSON.stringify({ end, cpu: (c.user + c.system) / 1000, ...extra })) }
if (SC === 'start') {
  // Every validator built and given one accepted document.
  let n = 0; for (const name of NAMES) { const v = mk(name); n += v.validate(DOCS[name].valid).valid ? 1 : 0 } fin({ ok: n === NAMES.length })
} else if (SC === 'start-rejected') {
  // The same, and one rejected document each with its errors read.
  let n = 0; let e = 0; for (const name of NAMES) { const v = mk(name); n += v.validate(DOCS[name].valid).valid ? 1 : 0; const r = v.validate(DOCS[name].invalid); e += r.valid === false && r.errors.length > 0 ? 1 : 0 } fin({ ok: n === NAMES.length && e === NAMES.length })
} else if (SC === 'warm') {
  // Every validator called in turn, as a server with many routes calls them,
  // after 300 passes with an accepted and a rejected document each.
  const vs = NAMES.map((n) => ({ ...mk(n), ok: DOCS[n].valid, bad: DOCS[n].invalid }))
  const pass = (rounds) => { let n = 0; for (let r = 0; r < rounds; r++) for (let i = 0; i < vs.length; i++) { const v = vs[i]; n += v.validate(v.ok).valid ? 1 : 0; n += v.validate(v.bad).errors.length; n += v.isValid(v.ok) ? 1 : 0 } return n }
  const warm = {}
  const T = (name, f, rounds) => { const s = []; for (let k = 0; k < 7; k++) { const t = process.hrtime.bigint(); let n = 0; for (let r = 0; r < rounds; r++) for (let i = 0; i < vs.length; i++) n += f(vs[i]); s.push(Number(process.hrtime.bigint() - t) / (rounds * vs.length)); if (n < 0) throw new Error('x') } s.sort((a, b) => a - b); warm[name] = s[3] }
  pass(300)
  T('validate, accepted', (v) => v.validate(v.ok).valid ? 1 : 0, 40)
  T('validate, rejected, errors read', (v) => v.validate(v.bad).errors.length, 20)
  T('isValid, accepted', (v) => v.isValid(v.ok) ? 1 : 0, 40)
  T('isValid, rejected', (v) => v.isValid(v.bad) ? 1 : 0, 40)
  let a = 0; let b = 0; for (const v of vs) { a += v.validate(v.ok).valid ? 1 : 0; b += v.validate(v.bad).valid ? 0 : 1 }
  fin({ ok: a === vs.length && b === vs.length, warm, heap: process.memoryUsage().heapUsed, handed: handed() })
} else if (SC === 'hot') {
  // One validator hot on its own: the schemas with the smallest, the median
  // and the largest accepted document of the set.
  const by = [...NAMES].sort((a, b) => JSON.stringify(DOCS[a].valid).length - JSON.stringify(DOCS[b].valid).length)
  const pick = { small: by[0], median: by[by.length >> 1], large: by[by.length - 1] }
  const T = (f, n) => { const s = []; for (let k = 0; k < 7; k++) { const t = process.hrtime.bigint(); let x = 0; for (let i = 0; i < n; i++) x += f(); s.push(Number(process.hrtime.bigint() - t) / n); if (x < 0) throw new Error('x') } s.sort((a, b) => a - b); return s[3] }
  const hot = {}
  for (const [k, name] of Object.entries(pick)) {
    const v = mk(name); const d = DOCS[name]
    for (let i = 0; i < 20000; i++) { v.validate(d.valid); v.validate(d.invalid).errors.length; v.isValid(d.valid) }
    hot[k] = { accepted: T(() => v.validate(d.valid).valid ? 1 : 0, 200000), rejected: T(() => v.validate(d.invalid).errors.length, 50000), isValid: T(() => v.isValid(d.valid) ? 1 : 0, 200000) }
  }
  fin({ ok: true, hot, names: pick, sizes: Object.fromEntries(Object.entries(pick).map(([k, n]) => [k, JSON.stringify(DOCS[n].valid).length])), handed: handed() })
} else if (SC === 'warm-turning' || SC === 'hot-turning') {
  // The same two rows with the event loop turning while the validators warm
  // up, as it does between a server's requests: a setImmediate after every
  // pass over the validators, then 100 ms of nothing. A validator that hands
  // its calls to generated code waits for a timer to do it (the codegen
  // piece on ata-validator/v2), which `warm` and `hot` never let run. The
  // timed blocks are the same synchronous loops.
  const turn = () => new Promise((r) => setImmediate(r))
  const settle = () => new Promise((r) => setTimeout(r, 100))
  if (SC === 'warm-turning') {
    const vs = NAMES.map((n) => ({ ...mk(n), ok: DOCS[n].valid, bad: DOCS[n].invalid }))
    const pass = (rounds) => { let n = 0; for (let r = 0; r < rounds; r++) for (let i = 0; i < vs.length; i++) { const v = vs[i]; n += v.validate(v.ok).valid ? 1 : 0; n += v.validate(v.bad).errors.length; n += v.isValid(v.ok) ? 1 : 0 } return n }
    const warm = {}
    const T = (name, f, rounds) => { const s = []; for (let k = 0; k < 7; k++) { const t = process.hrtime.bigint(); let n = 0; for (let r = 0; r < rounds; r++) for (let i = 0; i < vs.length; i++) n += f(vs[i]); s.push(Number(process.hrtime.bigint() - t) / (rounds * vs.length)); if (n < 0) throw new Error('x') } s.sort((a, b) => a - b); warm[name] = s[3] }
    for (let r = 0; r < 600; r++) { pass(1); await turn() }
    await settle()
    pass(100)
    T('validate, accepted', (v) => v.validate(v.ok).valid ? 1 : 0, 40)
    T('validate, rejected, errors read', (v) => v.validate(v.bad).errors.length, 20)
    T('isValid, accepted', (v) => v.isValid(v.ok) ? 1 : 0, 40)
    T('isValid, rejected', (v) => v.isValid(v.bad) ? 1 : 0, 40)
    let a = 0; let b = 0; for (const v of vs) { a += v.validate(v.ok).valid ? 1 : 0; b += v.validate(v.bad).valid ? 0 : 1 }
    fin({ ok: a === vs.length && b === vs.length, warm, heap: process.memoryUsage().heapUsed, handed: handed() })
  } else {
    const by = [...NAMES].sort((a, b) => JSON.stringify(DOCS[a].valid).length - JSON.stringify(DOCS[b].valid).length)
    const pick = { small: by[0], median: by[by.length >> 1], large: by[by.length - 1] }
    const T = (f, n) => { const s = []; for (let k = 0; k < 7; k++) { const t = process.hrtime.bigint(); let x = 0; for (let i = 0; i < n; i++) x += f(); s.push(Number(process.hrtime.bigint() - t) / n); if (x < 0) throw new Error('x') } s.sort((a, b) => a - b); return s[3] }
    const hot = {}
    for (const [k, name] of Object.entries(pick)) {
      const v = mk(name); const d = DOCS[name]
      for (let i = 0; i < 20000; i++) { v.validate(d.valid); v.validate(d.invalid).errors.length; v.isValid(d.valid); if (i % 50 === 49) await turn() }
      await settle()
      hot[k] = { accepted: T(() => v.validate(d.valid).valid ? 1 : 0, 200000), rejected: T(() => v.validate(d.invalid).errors.length, 50000), isValid: T(() => v.isValid(d.valid) ? 1 : 0, 200000) }
    }
    fin({ ok: true, hot, names: pick, sizes: Object.fromEntries(Object.entries(pick).map(([k, n]) => [k, JSON.stringify(DOCS[n].valid).length])), handed: handed() })
  }
}
