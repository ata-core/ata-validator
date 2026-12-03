// The eight format checks the browser and worker entry carries itself
// (lib/core/web-formats.mjs: email, uri, date-time, date, time, uuid, ipv4,
// hostname) against the checks of the formats and uri pieces
// (lib/features/formats.js, uri.js), on the same strings: the suite's format
// tests of five dialects, seeds per format, generated valid uuids, IPv4
// addresses, dates and times, the full calendar and clock grid, and rounds of
// mutation from all of them, with a fixed seed. Run twice, in two processes:
// without IDNA2008 and with it registered (the registration is global), since
// a hostname with hyphens third and fourth in a label is IDNA2008's to
// answer. Every answer must be the same, and each format must accept more
// strings than a floor, so the corpus cannot go vacuous.
import { createRequire } from 'node:module'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import assert from 'node:assert'

const require = createRequire(import.meta.url)
const mode = process.argv[2]
if (mode === undefined) {
  for (const m of ['plain', 'idna']) {
    const r = spawnSync(process.execPath, [fileURLToPath(import.meta.url), m], { encoding: 'utf8', maxBuffer: 1 << 24 })
    process.stdout.write(r.stdout)
    if (r.status !== 0) { process.stderr.write(r.stderr); process.exit(1) }
  }
} else {
  if (mode === 'idna') require('../idna.js')
  const { common } = await import('../lib/core/web-formats.mjs')
  const old = { ...require('../lib/features/formats.js').formats.checks, uri: require('../lib/features/uri.js').uri.checks.uri }
  const suite = require('./suite-loader.js')
  let seed = 7
  const rnd = (n) => { seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff; return (seed >>> 12) % n }
  const HEX = '0123456789abcdefABCDEF'
  const hex = (n) => { let s = ''; for (let i = 0; i < n; i++) s += HEX[rnd(22)]; return s }
  const octet = () => String([0, 1, 9, 10, 99, 100, 199, 200, 249, 250, 255][rnd(11)] ?? 0)
  const pad = (n, w = 2) => String(n).padStart(w, '0')
  const SEEDS = {
    date: ['2024-02-29', '1900-02-29', '2000-02-29', '2023-12-31', '2023-04-31', '0000-01-01', '2023-00-10', '2023-13-01', '2023-06-00'],
    time: ['23:59:60Z', '00:00:00z', '12:34:56.789+05:30', '23:59:60+00:00', '00:29:60+00:30', '23:29:60-00:30', '24:00:00Z', '12:60:00Z', '12:00:61Z', '01:02:03+24:00', '01:02:03-23:59', '01:02:03.Z', '08:30:06 PST'],
    'date-time': ['2024-02-29T23:59:60Z', '1990-12-31T15:59:60-08:00', '2023-06-15t12:00:00.5+01:00', '2023-02-30T00:00:00Z', '1998-12-31T23:59:60Z', '2023-06-15T12:00:00', '2023-06-15 12:00:00Z'],
    uuid: ['2eb8aa08-aa98-11ea-b4aa-73b441d16380', '2EB8AA08-AA98-11EA-B4AA-73B441D16380', '2eb8aa08aa9811eab4aa73b441d16380', '2eb8-aa08-aa98-11ea-b4aa73b44-1d16380', '00000000-0000-0000-0000-000000000000', 'ffffffff-ffff-ffff-ffff-ffffffffffff', '2eb8aa08-aa98-11ea-b4aa-73b441d1638\u212a', '2eb8aa08-aa98-11ea-b4aa-73b441d1638\u017f', '\u212a\u017f\u212a\u017f\u212a\u017f\u212a\u017f-aa98-11ea-b4aa-73b441d16380'],
    ipv4: ['192.168.0.1', '255.255.255.255', '256.1.1.1', '01.1.1.1', '1.1.1', '1.1.1.1.', '0.0.0.0', '127.0.0.1', '1.2.3.04', '1.2.3.4\n'],
    hostname: ['example.com', 'a.b-c.d', '-a.com', 'a-.com', 'a..b', 'a.', '.a', 'xn--nxasmq6b.com', 'ab--cd.com', 'a'.repeat(63) + '.com', 'a'.repeat(64) + '.com', ('a'.repeat(63) + '.').repeat(3) + 'a'.repeat(61), ('a'.repeat(63) + '.').repeat(3) + 'a'.repeat(62), 'xn--a.com', 'aa--.com', 'a_b.com', 'exämple.com', 'aſ.com', 'K.com'],
    email: ['a@b.co', '"q u"@x.y', 'a@[1.2.3.4]', 'a@[IPv6:::1]', 'a..b@c.d', '.a@b.c', 'a.@b.c', 'a@b', 'a@-b.c', 'a@xn--b.c', 'a@ab--c.d', '"a\\"b"@c.d', 'a@[ipv6:1::2:3.4.5.6]', 'x'.repeat(64) + '@a.b', 'x'.repeat(65) + '@a.b', 'a@' + 'b'.repeat(63) + '.c', 'a@' + 'b'.repeat(64) + '.c'],
    uri: ['http://example.com', 'http://[::1]:80/x?y#z', 'http://[fe80::1%25en0]/', 'http://[v1.x]/', 'a:', 'a:b', 'http://a@b@c/', 'http://a:b/', 'http://a/%41', 'http://a/%4', 'urn:isbn:0451450523', '//a/b', 'a b:c', 'http://a/#b#c', 'mailto:x@y.z', 'http://[1.2.3.4]/', 'http://[::ffff:1.2.3.4]/', 'http://[::01.2.3.4]/', 'http://ä.com/'],
  }
  // Generated valid strings, so that mutation starts from accepted ones too.
  const GEN = {
    uuid: () => hex(8) + '-' + hex(4) + '-' + hex(4) + '-' + hex(4) + '-' + hex(12),
    ipv4: () => [octet(), String(rnd(256)), octet(), String(rnd(256))].join('.'),
    date: () => pad(rnd(10000), 4) + '-' + pad(1 + rnd(12)) + '-' + pad(1 + rnd(28)),
    time: () => pad(rnd(24)) + ':' + pad(rnd(60)) + ':' + pad(rnd(60)) + ['Z', 'z', '+05:30', '-08:00', '.5Z', '.123+00:00'][rnd(6)],
    'date-time': () => GEN.date() + 'tT'[rnd(2)] + GEN.time(),
    hostname: () => Array.from({ length: 1 + rnd(4) }, () => hex(1 + rnd(8)).toLowerCase()).join('.'),
    email: () => hex(1 + rnd(6)) + '@' + GEN.hostname(),
    uri: () => ['http://', 'https://', 'urn:', 'a:', 'ftp://u@'][rnd(5)] + GEN.hostname() + ['', '/', '/x?y', '#z', ':80/p'][rnd(5)],
  }
  const CH = '0123456789abcdefABCDEFxzZtT:-+.@/[]%"\\ _~!#?=&nNpPvVI6ä\n'
  const mutate = (s) => { const r = rnd(6); const i = rnd(s.length + 1); const c = CH[rnd(CH.length)]; return r === 0 ? s.slice(0, i) + c + s.slice(i) : r === 1 ? s.slice(0, i) + s.slice(i + 1) : r === 2 ? s.slice(0, i) + c + s.slice(i + 1) : r === 3 ? s.slice(0, i) + s.slice(i, i + 3) + s.slice(i) : r === 4 ? s + c : s.slice(0, i) + String(rnd(100)).padStart(2, '0') + s.slice(i + 2) }
  // The least number of distinct strings each format must accept, about four
  // fifths of what it accepted when this was written (email 229,530, uri
  // 287,998, date-time 15,432, date 18,161, time 11,235, uuid 36,706, ipv4
  // 31,123, hostname 251,857 without IDNA2008).
  const FLOOR = { email: 180000, uri: 230000, 'date-time': 12000, date: 14000, time: 9000, uuid: 29000, ipv4: 25000, hostname: 200000 }
  const N = 400000
  let total = 0; let bad = 0; const acc = {}
  for (const f of Object.keys(common)) {
    const pool = new Set(SEEDS[f]); for (const o of Object.values(SEEDS)) for (const x of o) pool.add(x)
    for (const d of ['draft2020-12', 'draft2019-09', 'draft7', 'draft6', 'draft4']) for (const g of suite.formatCases(d, f)) for (const t of g.tests) if (typeof t.data === 'string') pool.add(t.data)
    for (let i = 0; i < 5000; i++) pool.add(GEN[f]())
    const list = [...pool]
    if (f === 'date' || f === 'date-time') for (const y of [0, 1, 4, 100, 400, 1900, 2000, 2023, 2024, 2100, 9999]) for (let m = 0; m <= 13; m++) for (let d = 0; d <= 32; d++) list.push(pad(y, 4) + '-' + pad(m) + '-' + pad(d) + (f === 'date' ? '' : 'T23:59:60Z'))
    if (f === 'time' || f === 'date-time') for (let h = 0; h <= 24; h++) for (const m of [0, 29, 30, 59, 60]) for (const s of [0, 59, 60, 61]) for (const off of ['Z', '+00:30', '-00:30', '+23:59', '-23:59', '+24:00', '+00:60', '+05:00', '-08:00']) list.push((f === 'time' ? '' : '2024-02-29t') + pad(h) + ':' + pad(m) + ':' + pad(s) + off)
    const base = list.length
    for (let i = 0; i < N; i++) { let s = list[rnd(base)]; const k = 1 + rnd(3); for (let j = 0; j < k; j++) s = mutate(s); list.push(s) }
    const yes = new Set()
    for (const s of list) { const w = old[f](s); const g = common[f](s); total++; if (w) yes.add(s); if (w !== g) { bad++; if (bad <= 12) console.log('differ', f, JSON.stringify(s), 'pieces', w, 'entry', g) } }
    acc[f] = yes.size
    assert.ok(yes.size >= FLOOR[f], `${f}: ${yes.size} distinct strings accepted of ${list.length}, under ${FLOOR[f]}`)
  }
  // IPv6 literals in an address and in URIs: 0 to 11 groups on each side of
  // "::", ":", ":::" or nothing, with and without a dotted tail, with stray
  // colons before and after, some groups too long, not hex or empty. The
  // email and uri checks once accepted nine groups after a leading "::".
  const G6 = ['1', 'abcd', '0', 'FFFF', '12345', 'g', '']
  const grp = (k, i) => Array.from({ length: k }, (_, j) => G6[(i + j) % (j === k - 1 && i % 5 === 0 ? 7 : 4)]).join(':')
  let v6 = 0; let v6yes = 0
  for (let l = 0; l <= 11; l++) for (let r = 0; r <= 11; r++) for (const mid of ['::', ':', ':::', '']) for (const tail of ['', ':1.2.3.4', '1.2.3.4', ':1.2.3.256', ':1.2.3.4:1']) for (let i = 0; i < 8; i++) for (const pre of ['', ':', '::']) for (const post of ['', ':', '::']) {
    const t = pre + grp(l, i) + mid + grp(r, i + 3) + tail + post
    for (const [f, s] of [['email', 'a@[IPv6:' + t + ']'], ['uri', 'http://[' + t + ']/'], ['uri', 'x://u@[' + t + '%25en0]:1']]) {
      const w = old[f](s); const g = common[f](s); total++; v6++; if (w) v6yes++
      if (w !== g) { bad++; if (bad <= 12) console.log('differ', f, JSON.stringify(s), 'pieces', w, 'entry', g) }
    }
  }
  // 5,043 of 622,080 accepted when this was written; the floor is about four fifths.
  assert.ok(v6yes >= 4000, `${v6yes} IPv6 literals accepted of ${v6}, under 4000`)
  assert.strictEqual(bad, 0, `${bad} strings answered otherwise`)
  console.log(`ok: ${mode === 'idna' ? 'with' : 'without'} IDNA2008, the entry's eight formats answer ${total} strings as the pieces do; distinct strings accepted ${JSON.stringify(acc)}`)
}
