'use strict';
// lib/kernels/formats-small.mjs against the scanners it stands in for
// (lib/kernels/formats.mjs, the current engine's own checks): the same answer
// on every string of up to LEN characters over an alphabet with a member of
// every character class the grammar tells apart, on strings built from the
// URI grammar and mutated, and on the official suite's format tests.
const assert = require('assert');
const suite = require('./suite-loader');
const LEN = +(process.env.FORMATS_SMALL_LEN || 4);

(async () => {
  const big = await import('../lib/kernels/formats.mjs');
  const small = await import('../lib/kernels/formats-small.mjs');
  const pairs = [['uri', big.fmt_uri, small.fmt_uri_s], ['uri-reference', big.fmt_uri_reference, small.fmt_uri_reference_s], ['email', big.fmt_email, small.fmt_email_s]];
  let checked = 0;
  const same = (s) => { for (const [name, a, b] of pairs) { const x = a(s); const y = b(s); checked++; if (x !== y) assert.fail(`${name}: ${JSON.stringify(s)} is ${x} in the scanner and ${y} here`); } };

  // Every string of up to LEN characters: letters (hex and not, both cases,
  // v), digits that matter to ports and %25, and each delimiter.
  const A = ['a', 'F', 'g', 'v', 'Z', '0', '2', '5', '9', ':', '/', '?', '#', '[', ']', '@', '%', '.', '-', '+', '!', '~', ' ', 'é'];
  const walk = (s, n) => { same(s); if (n === 0) return; for (const c of A) walk(s + c, n - 1); };
  walk('', LEN);

  // Strings from the grammar, and each with one character changed, dropped or doubled.
  // The generator's high bits: its low bits repeat with a short period, and
  // `seed % n` took those, so whole shapes were never made (an IPv6 literal
  // ending in a dotted IPv4 address with a two or three digit part among them).
  let seed = 42; const rnd = (n) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return (seed >>> 12) % n; };
  const pick = (a) => a[rnd(a.length)];
  const H = () => pick(['0', '1', 'a', 'F', 'ff', 'abcd', '0db8', '12345']);
  const v4 = () => [1, 2, 3, 4].map(() => pick(['0', '1', '9', '25', '255', '256', '01', '199'])).join('.');
  const v6 = () => pick([
    () => Array.from({ length: 8 }, H).join(':'),
    () => Array.from({ length: rnd(7) }, H).join(':') + '::' + Array.from({ length: rnd(4) }, H).join(':'),
    () => Array.from({ length: 6 }, H).join(':') + ':' + v4(),
    () => '::' + pick(['', '1', 'ffff:' + v4()]),
    () => Array.from({ length: rnd(9) + 1 }, H).join(':'),
  ])();
  const seg = () => pick(['', 'a', 'b%20c', '%2', '%zz', 'x:y', 'a@b', "!$&'()*+,;=", '-._~', 'é']);
  const host = () => pick([() => 'example.com', () => '', () => '[' + v6() + ']', () => '[' + v6() + '%25' + pick(['eth0', '', '%41', 'x%']) + ']', () => '[v' + pick(['1', 'F', '', 'g']) + '.' + pick(['x', '', 'a:b']) + ']', () => v4(), () => 'a[b]', () => 'h:1:2'])();
  const uriOf = () => (rnd(4) ? pick(['http', 'a', 'A+b.c-d', '1x', '']) + ':' : '') +
    (rnd(2) ? '//' + (rnd(3) ? '' : pick(['u', 'u:p', 'u@x', 'u[1]', '%41']) + '@') + host() + (rnd(2) ? '' : ':' + pick(['', '80', '8a', '65535'])) : '') +
    Array.from({ length: rnd(4) }, () => (rnd(4) ? '/' : '') + seg()).join('') +
    (rnd(3) ? '' : '?' + pick(['', 'q=1', 'a?b', '#', '[x]'])) + (rnd(3) ? '' : '#' + pick(['', 'f', 'f#g', 'é']));
  for (let i = 0, n = +(process.env.FORMATS_SMALL_GEN || 200000); i < n; i++) {
    const s = uriOf(); same(s);
    const j = rnd(s.length + 1); const c = pick(A);
    same(s.slice(0, j) + c + s.slice(j)); same(s.slice(0, j) + s.slice(j + 1)); same(s.slice(0, j) + s.slice(j, j + 1) + s.slice(j));
  }

  // Addresses: each part from the grammar and its near misses, joined, and
  // each with one character changed, dropped or doubled. Lengths near 64,
  // 63 and 253.
  const E = ['a', 'Z', '0', '-', '.', '@', '"', '\\', ' ', '[', ']', ':', 'v', '6', '!', '(', 'é'];
  const local = () => pick([() => 'a', () => 'a.b', () => '.a', () => 'a.', () => 'a..b', () => "!#$%&'*+-/=?^_`{|}~", () => '"' + pick(['', 'x y', 'a@b', 'a\\"b', 'a\\', 'é', '\\é']) + '"', () => '"a"b', () => 'x'.repeat(63 + rnd(3)), () => '"' + 'x'.repeat(61 + rnd(3)) + '"'])();
  const label = () => pick(['a', 'a-b', '-a', 'a-', '0', 'x'.repeat(62 + rnd(3)), 'é', 'a_b']);
  const domain = () => pick([() => Array.from({ length: 1 + rnd(4) }, label).join('.'), () => '', () => 'a..b', () => '[' + pick(['', 'IPv6:', 'ipv6:', 'IPV6:']) + pick([v6(), v4()]) + ']', () => '[' + v4(), () => Array.from({ length: 4 + rnd(2) }, () => 'x'.repeat(62)).join('.')])();
  for (let i = 0, n = +(process.env.FORMATS_SMALL_GEN || 200000); i < n; i++) {
    const s = local() + '@' + domain(); same(s)
    const j = rnd(s.length + 1); const c = pick(E)
    same(s.slice(0, j) + c + s.slice(j)); same(s.slice(0, j) + s.slice(j + 1))
  }
  const walkE = (s, n) => { same(s); if (n === 0) return; for (const c of E) walkE(s + c, n - 1); };
  walkE('', Math.min(LEN, 5));

  // IPv6 literals ending in a dotted IPv4 address, by name: the expression
  // once read `\d` as the letter d and no generated string showed it.
  for (const t of ['::ffff:192.168.1.1', '1:2:3:4:5:6:10.20.30.40', '::1.2.3.4', '::d.d.d.d', '::1d.2.3.4', '1::2:3:4:5:6:1.2.3.4', '1:2:3:4:5:6:7:1.2.3.4', '::255.255.255.255', '::256.1.1.1', '1:2:3:4:5::100.99.9.0']) {
    same('a@[IPv6:' + t + ']'); same('http://[' + t + ']/'); same('//[' + t + '%25eth0]:80')
  }

  // IPv6 literals of 0 to 11 groups on each side of "::", ":", ":::" or
  // nothing, with and without a dotted tail, with stray colons before and
  // after, some groups too long, not hex or empty. The group count once
  // skipped an address that starts with "::", so nine groups were accepted.
  const G6 = ['1', 'abcd', '0', 'FFFF', '12345', 'g', ''];
  const grp = (k, i) => Array.from({ length: k }, (_, j) => G6[(i + j) % (j === k - 1 && i % 5 === 0 ? 7 : 4)]).join(':');
  for (let l = 0; l <= 11; l++) for (let r = 0; r <= 11; r++) for (const mid of ['::', ':', ':::', '']) for (const tail of ['', ':1.2.3.4', '1.2.3.4', ':1.2.3.256', ':1.2.3.4:1']) for (let i = 0; i < 8; i++) for (const pre of ['', ':', '::']) for (const post of ['', ':', '::']) {
    const t = pre + grp(l, i) + mid + grp(r, i + 3) + tail + post;
    same('a@[IPv6:' + t + ']'); same('http://[' + t + ']/'); same('x://u@[' + t + '%25en0]:1'); same('//[' + t + ']');
  }
  for (const s of ['http://[::1:2:3:4:5:6:7:8]/', '//[::1:2:3:4:5:6:7:8]', 'http://[::1:2:3:4:5:6:7:8%25en0]/', 'a@[IPv6:::a:b:c:d:e:f:1.2.3.4]']) {
    same(s);
    for (const [name, , b] of pairs) assert.strictEqual(b(s), false, `${name}: ${s} has one group too many after "::"`);
  }

  // A long URI answers without a RangeError: each run is one class and keeps
  // no backtrack stack. From about 8.4 million characters, a run of
  // alternatives (a class, or "%" and two hex digits) overflowed it.
  const N = 5e7;
  for (const [s, want] of [['a:' + 'a'.repeat(N - 2), true], ['http://h/?' + '%41'.repeat((N - 10) / 3 | 0), true], ['http://h/' + 'ab/'.repeat(N / 6 | 0) + '?' + 'x=%20&'.repeat(N / 12 | 0), true], ['a:' + 'a'.repeat(N - 3) + '%', false], ['a:' + '%41'.repeat(N / 3 | 0) + '%4', false]]) {
    for (const [name, , b] of pairs.slice(0, 2)) assert.strictEqual(b(s), want, `${name}: ${s.length} characters ending ${JSON.stringify(s.slice(-4))}`);
  }

  // The suite's format assertion tests, in every dialect this package reads.
  if (suite.HAVE_SUITE) {
    for (const d of Object.keys(suite.DIALECTS)) {
      for (const f of ['uri', 'uri-reference', 'email']) {
        for (const g of suite.formatCases(d, f)) for (const t of g.tests) if (typeof t.data === 'string') same(t.data);
      }
    }
  }
  console.log(`ok: formats-small agrees with the scanners on ${checked} checks (exhaustive to ${LEN} characters over ${A.length})`);
})().catch((e) => { console.error(e); process.exit(1); });
