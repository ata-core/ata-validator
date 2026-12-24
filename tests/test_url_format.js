'use strict'

// `format: "url"` is the WHATWG URL Standard's answer: a string the platform
// parses with no base. It was an unknown name before 2.0.0-rc.2, so every
// string passed. Held here to the platform's parser on every way a format is
// checked, since neither the official suite nor the format parity lists of
// the RFC formats would notice a path that does not know the name.
const assert = require('assert')
const path = require('path')
const { Validator } = require('..')
const formats = require('../lib/formats')
const { toStandaloneModule } = require('../lib/aot')

const oracle = (s) => { try { new URL(s); return true } catch { return false } }
const GOOD = ['https://www.example.com/images/248', 'http://localhost:3000/a?b#c', 'https://my-shop.example.com', 'https://api2.example.com', 'HTTPS://EXAMPLE.COM', 'https://münchen.de/ü', 'http://127.0.0.1', 'https://[::1]/', 'mailto:a@b.co', 'urn:isbn:0451450523', 'https://a.co/%zz', ' https://a.co ']
const BAD = ['', 'not a url', 'www.example.com', '/a/b', '//a.co/b', 'https://', 'http://a b.co', 'http://a.co:99999/', 'http://1.2.3.999/', 'http://[::1', 'http://xn--a/']
for (const s of GOOD) assert.strictEqual(oracle(s), true, s)
for (const s of BAD) assert.strictEqual(oracle(s), false, s)

async function main () {
  const schema = { type: 'object', properties: { u: { type: 'string', format: 'url' } }, required: ['u'] }
  const ways = {}
  const v = new Validator(schema)
  ways.isValidObject = (u) => v.isValidObject({ u })
  ways.validate = (u) => v.validate({ u }).valid
  ways.validateJSON = (u) => v.validateJSON(JSON.stringify({ u })).valid
  ways.isValidJSON = (u) => v.isValidJSON(JSON.stringify({ u }))
  const interp = new Validator(schema, { engine: 'interpreter' })
  ways.interpreter = (u) => interp.validate({ u }).valid
  const buf = new Validator(schema)
  try { buf.isValid(Buffer.from('{"u":"https://a.co"}')); ways.buffer = (u) => buf.isValid(Buffer.from(JSON.stringify({ u }))) } catch { console.log('  the buffer path needs the native addon, not checked') }
  const text = toStandaloneModule(new Validator(schema), { format: 'cjs' })
  assert.ok(!/require\(/.test(text), 'a standalone module imports nothing')
  const m = { exports: {} }
  new Function('module', 'exports', text)(m, m.exports)
  ways['standalone isValid'] = (u) => m.exports.isValid({ u })
  ways['standalone validate'] = (u) => m.exports.validate({ u }).valid
  const { fmt_url } = await import('../lib/kernels/formats.mjs')
  ways.kernel = fmt_url
  ways['2.0 feature'] = require('../lib/features/formatUrl').formatUrl.checks.url
  ways['2.0 group'] = require('../lib/features/formats').formats.checks.url
  const { Validator: V2 } = require(path.join('..', 'index.v2.small.js'))
  assert.throws(() => new V2(schema).validate({ u: 'x' }), { message: "ata2: format url needs 'ata-validator/features/formats'" }, 'the 2.0 entry names the feature it needs')

  let n = 0
  for (const [name, f] of Object.entries(ways)) {
    for (let round = 0; round < 30; round++) for (const s of GOOD.concat(BAD)) { assert.strictEqual(f(s), oracle(s), `${name}: ${JSON.stringify(s)}`); n++ }
  }

  // The expression accepts nothing the parser refuses, and the check as a whole
  // is the parser's answer, on strings built around it.
  const pre = ['http://', 'https://', 'http:/', 'https:', 'HTTP://', 'ftp://', '', '//', 'https:///']
  const part = ['a', 'b', 'xn', 'xn--', '--', '1', '0x', '-', '.', '..', ':', ':80', ':65536', '/', '?', '#', '%', '%zz', '%41', '@', ' ', '\t', '\n', '\\', '[', ']', 'é', '\ud800', '­', '。', '\0', '<', '|', '^', 'com', 'localhost', 'a'.repeat(70)]
  let seed = 20261216
  const r = (k) => { seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff; return (seed >>> 8) % k }
  let fast = 0
  for (let i = 0; i < 400000; i++) {
    let s = pre[r(5) < 4 ? r(2) : r(pre.length)]
    for (let j = r(9); j > 0; j--) s += part[r(part.length)]
    const want = oracle(s)
    if (formats.URL_FAST.test(s)) { fast++; if (!want) assert.fail(`the expression accepts ${JSON.stringify(s)}`) }
    if (formats.url(s) !== want || fmt_url(s) !== want) assert.fail(`url: ${JSON.stringify(s)}`)
  }
  // Generated code has an arm more, for "www." hosts, and takes the same strings.
  const generated = new RegExp(require('../lib/formats-source').urlFast());
  let www = 0;
  const host = ['www.', 'www', 'w', 'a', 'com', '.', '-', '--', '1', 'xn--a', ':80', ':', ':99999', '/', '?', '#', '@', ' ', 'é'];
  for (let i = 0; i < 400000; i++) {
    let s = (r(2) ? 'https://' : 'http://') + (r(3) ? 'www.' : '');
    for (let j = r(7); j > 0; j--) s += host[r(host.length)];
    const got = generated.test(s);
    if (got !== formats.URL_FAST.test(s)) assert.fail(`the two expressions differ on ${JSON.stringify(s)}`);
    if (got) { www++; if (!oracle(s)) assert.fail(`the generated expression accepts ${JSON.stringify(s)}`); }
  }
  assert.ok(www > 20000, `both expressions accepted some (${www})`);
  assert.ok(fast > 10000, `the expression was exercised (${fast})`)

  // The hosts it is there for do not reach the parser.
  for (const s of ['https://www.example.com/a', 'http://localhost:3000', 'https://my-shop.example.com?q', 'https://cdn2.example.com', 'https://3m.example.com#a', 'https://bucket-12.s3.eu-west-1.amazonaws.com/k']) assert.ok(formats.URL_FAST.test(s), s)

  // The expression does not walk back over a long host more than once.
  for (const s of ['https://www.' + 'a'.repeat(200000) + '!', 'https://www.' + 'a-1.'.repeat(50000) + '-', 'https://' + 'a-'.repeat(100000), 'https://' + 'a.'.repeat(100000) + '1', 'https://' + 'a'.repeat(200000) + '!', 'https://' + 'a1'.repeat(100000) + '!', 'https://' + '.'.repeat(200000), 'https://' + 'a-1.'.repeat(50000) + '-']) {
    const t = process.hrtime.bigint()
    formats.URL_FAST.test(s); generated.test(s)
    const ms = Number(process.hrtime.bigint() - t) / 1e6
    assert.ok(ms < 1000, `a ${s.length}-character host took ${ms} ms`)
  }

  // A platform without URL.canParse asks the constructor.
  const canParse = URL.canParse
  try {
    URL.canParse = undefined
    for (const s of GOOD.concat(BAD)) assert.strictEqual(formats.url(s), oracle(s), `no canParse: ${s}`)
  } finally { URL.canParse = canParse }

  // The caller's own format of the name wins, and another unknown name is
  // still an annotation.
  const own = new Validator(schema, { formats: { url: (s) => s === 'mine' } })
  assert.strictEqual(own.isValidObject({ u: 'mine' }), true)
  assert.strictEqual(own.validate({ u: 'https://a.co' }).valid, false)
  assert.strictEqual(new Validator({ format: 'urls' }).validate('x').valid, true)
  const e = v.validate({ u: 'x' }).errors
  assert.deepStrictEqual([e.length, e[0].keyword, e[0].instancePath, e[0].params.format], [1, 'format', '/u', 'url'])
  console.log(`ok: format url is the platform parser's answer on ${Object.keys(ways).length} ways (${n} checks) and 400000 strings, ${fast} by the expression`)
}
main().catch((e) => { console.error(e); process.exit(1) })
