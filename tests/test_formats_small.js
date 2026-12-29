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
  const pairs = [['uri', big.fmt_uri, small.fmt_uri_s], ['uri-reference', big.fmt_uri_reference, small.fmt_uri_reference_s], ['email', big.fmt_email, small.fmt_email_s], ['email compact', big.fmt_email, small.fmt_email_b]];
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

  // The email check, the address split at its last "@" and the caps in
  // code: address literals from tokens,
  // every dotted string over a digit alphabet as an IPv4 literal and as two
  // IPv6 tails, lengths around the caps, and every BMP code unit in each
  // position class.
  const sameE = (t) => { const x = big.fmt_email(t); assert.strictEqual(small.fmt_email_b(t), x, JSON.stringify(t)); const y = small.fmt_email_s(t); checked++; if (x !== y) assert.fail(`email: ${JSON.stringify(t)} is ${x} in the scanner and ${y} here`); };
  {
    const TOK = ['0', 'ffff', 'AbCd', '12345', 'g', ':', '::', '1.2.3.4', '255.255.255.255', '256.1.1.1', '01.2.3.4', '1.2.3', '.'];
    const pre = ['IPv6:', 'ipv6:', '', 'IPv6', 'IPv4:'];
    const G = ['0', 'ffff', 'AbCd'];
    for (let groups = 0; groups <= 11; groups++) for (let at = -1; at <= groups; at++) for (const tail of ['', '1.2.3.4', '255.0.09.1', '1.2.3', '1.2.3.4.5', '300.1.1.1']) for (const lead of ['', ':']) for (const trail of ['', ':']) {
      const parts = Array.from({ length: groups }, (_, i) => G[i % 3]);
      let body = at < 0 ? parts.join(':') : parts.slice(0, Math.max(at, 0)).join(':') + '::' + parts.slice(Math.max(at, 0)).join(':');
      if (tail) body += (body && !body.endsWith(':') ? ':' : '') + tail;
      for (const p of pre) { sameE('a@[' + p + lead + body + trail + ']'); sameE('a@[' + p + lead + body + trail); sameE('a@[' + p + body + '%25x]'); }
    }
    let sd = 7; const rn = (k) => { sd = (sd * 1103515245 + 12345) & 0x7fffffff; return (sd >>> 12) % k; };
    for (let i = 0, n = +(process.env.FORMATS_SMALL_GEN || 200000) * 2; i < n; i++) { let b = ''; for (let k = rn(10); k >= 0; k--) b += TOK[rn(TOK.length)]; sameE('a@[' + pre[rn(pre.length)] + b + ']'); }
    const DA = ['0', '1', '2', '5', '6', '9', '.'];
    const walkD = (t, k) => { sameE('a@[' + t + ']'); sameE('a@[IPv6:::' + t + ']'); sameE('a@[IPv6:1:2:3:4:5:6:' + t + ']'); if (k) for (const c of DA) walkD(t + c, k - 1); };
    walkD('', 7);
    for (let a = 0; a < 300; a++) for (const lz of ['', '0', '00']) { sameE(`a@[${lz}${a}.1.1.1]`); sameE(`a@[1.1.1.${lz}${a}]`); sameE(`a@[IPv6:::1.${lz}${a}.1.1]`); }
    for (let l = 60; l <= 68; l++) for (const dom of ['b.c', 'x'.repeat(63) + '.c', '[1.2.3.4]']) { sameE('x'.repeat(l) + '@' + dom); sameE('"' + 'x'.repeat(l - 2) + '"@' + dom); sameE('"' + '@'.repeat(l - 2) + '"@' + dom); }
    for (let l = 248; l <= 258; l++) { const lab = []; let left = l; while (left > 0) { const k = Math.min(63, left); lab.push('x'.repeat(k)); left -= k + 1; } const dom = lab.join('.'); sameE('a@' + dom); sameE('a@' + dom + 'y'); sameE('x'.repeat(64) + '@' + dom); sameE('"a@b"@' + dom); }
    for (let l = 60; l <= 66; l++) { sameE('a@' + 'x'.repeat(l)); sameE('a@b.' + 'x'.repeat(l) + '.c'); sameE('a@' + 'x'.repeat(l - 1) + '-'); sameE('a@-' + 'x'.repeat(l - 1)); }
    for (let c = 0; c < 0x10000; c++) { const ch = String.fromCharCode(c); for (const t of [ch + '@b', 'a' + ch + 'b@c', '"' + ch + '"@c', '"\\' + ch + '"@c', 'a@' + ch, 'a@b' + ch + 'c', 'a@[IPv6:::' + ch + ']', 'a@[1.2.3.' + ch + ']', 'a@[' + ch + 'Pv6:::1]', 'a@[I' + ch + 'v6:::1]', 'a@[IP' + ch + '6:::1]', 'a@b\n' + ch, ch]) sameE(t); }
    for (const t of ['', '@', 'a@', '@b', 'a@b', 'a@b@c', '"a@b"@c', 'a@b\n', 'a\n@b', 'a@b.', 'a@.b', 'a.@b', '.a@b', 'a..b@c', '"a"b@c', '"a\\"@c', '"a""b"@c', 'a@[', 'a@[]', 'a@[IPv6:]', 'a@[IPv6:::]', 'a@[IPv6::::]', 'a@[::1]', 'a@[IPv6:1::2::3]', 'a@b]', 'a@[1.2.3.4]x', 'a@x[1.2.3.4]', 'a b@c', '"a b"@c', '"\t"@c', 'a@[IPv6:1:2:3:4:5:6:7:8]', 'a@[IPv6:1:2:3:4:5:6:7::]', 'a@[IPv6:::2:3:4:5:6:7:8]', 'a@[IPv6:1:2:3:4:5:6:7:8:9]', 'a@[IPv6:1:2:3:4:5::1.2.3.4]', 'a@[IPv6:1:2:3:4:5:6::1.2.3.4]', 'a@[IPv6:1.2.3.4]', 'a@[IPv6:1.2.3.4::]', 'a@[IPv6:::1.2.3.4:1]', 'a@[IPv6:1:2:3:4:5:6:7:1.2.3.4]']) sameE(t);
  }

  // The one expression of the compact check, literals above all: it writes the
  // dotted quad once and shares it, so a count or a range off by one would
  // accept silently. Five wrong expressions run beside it, and each has to be
  // caught by these strings. FORMATS_SMALL_GEN above the default takes the walk
  // to seven characters and the generated strings to that number.
  {
    const GEN = +(process.env.FORMATS_SMALL_GEN || 200000);
    const source = small.fmt_email_b_full.source;
    const wrong = new Map(Object.entries({
      'a group too many': ['){6}[a-f\\d])', '){7}[a-f\\d])'],
      'no boundary in the quad': ['\\.?\\b){4}', '\\.?){4}'],
      'an octet of 256': ['25[0-5]', '25[0-6]'],
      '"::" optional': ['+|:):', '*|:):'],
      'a label of 64': ['{0,61}', '{0,62}'],
    }).map(([name, [from, to]]) => {
      const src = source.replace(from, () => to);
      assert.notStrictEqual(src, source, name);
      return [name, new RegExp(src, 'i')];
    }));
    let strings = 0; let accepted = 0;
    const sameL = (t) => {
      const x = big.fmt_email(t); strings++; checked++; if (x) accepted++;
      if (small.fmt_email_b(t) !== x) assert.fail(`email compact: ${JSON.stringify(t)} is ${x} in the scanner`);
      for (const [name, re] of wrong) if (re.test(t) !== x) wrong.delete(name);
    };
    // Every body of a few characters, bare and tagged.
    const LA = ['0', '1', '2', '5', '9', 'a', 'F', 'g', ':', '.'];
    const walkL = (t, k) => { sameL('a@[' + t + ']'); sameL('a@[IPv6:' + t + ']'); if (k) for (const c of LA) walkL(t + c, k - 1); };
    walkL('', GEN > 200000 ? 7 : 6);
    // Every octet, with leading zeros, in each of the four places of each literal that takes a quad.
    for (let a = 0; a < 300; a++) for (const lz of ['', '0', '00']) for (let at = 0; at < 4; at++) {
      const q = ['1', '1', '1', '1']; q[at] = lz + a;
      for (const head of ['', 'IPv6:::', 'IPv6:1::', 'IPv6:1:2:3:4:5:6:', 'IPv6:1:2:3:4:5::', 'IPv6:1:2:3:4:5:6::']) sameL('a@[' + head + q.join('.') + ']');
    }
    // Groups on each side of a middle, a tail, stray characters after.
    const G9 = ['1', 'abcd', '0', 'FFFF', '12345', 'g', '', '25', '255'];
    const run = (k, i) => Array.from({ length: k }, (_, j) => G9[(i + j * 3) % (j === k - 1 && i % 5 === 0 ? G9.length : 4)]).join(':');
    for (let l = 0; l <= 10; l++) for (let r = 0; r <= 10; r++) for (const mid of ['::', ':', ':::', '']) for (const tail of ['', ':1.2.3.4', '1.2.3.4', ':1.2.3.256', ':1.2.3.4:1', ':01.2.3.4', ':1.2.3', ':1.2.3.4.', ':1.2.3.4.5', ':1..2.3', ':a.2.3.4', ':1.2.3.a']) for (let i = 0; i < 6; i++) for (const post of ['', ':', '.', ']', '%25x']) for (const tag of ['IPv6:', 'ipv6::', '']) sameL('a@[' + tag + run(l, i) + mid + run(r, i + 3) + tail + post + ']');
    for (let l = 58; l <= 68; l++) for (const t of ['x'.repeat(l), 'b.' + 'x'.repeat(l), 'b.' + 'x'.repeat(l) + '.c', 'x'.repeat(l - 1) + '-']) sameL('a@' + t);
    // Token soup in brackets, and addresses with a literal changed one character at a time.
    let sl = +(process.env.FORMATS_SMALL_SEED || 1); const rl = (n) => { sl = (Math.imul(sl, 1664525) + 1013904223) >>> 0; return (sl >>> 8) % n; };
    const of = (a) => a[rl(a.length)];
    const TOK = ['0', 'ffff', 'AbCd', '12345', 'g', ':', '::', '1.2.3.4', '255.255.255.255', '256.1.1.1', '01.2.3.4', '1.2.3', '.', '25', '249', '199', '99', '260', ']', '[', 'IPv6:', '%', ' '];
    const TAG = ['IPv6:', 'ipv6:', '', 'IPv6', 'IPv4:', 'IPv6:IPv6:'];
    const CH = [...LA, '-', '@', '[', ']', 'v', '6', '\n', '\u212a', '\u017f'];
    const hx = () => of(['0', '1', 'a', 'F', 'ff', 'abcd', '0db8', '12345']);
    const quad = () => Array.from({ length: 4 }, () => of(['0', '1', '9', '25', '255', '256', '01', '199', '249', '250'])).join('.');
    const groups = (n) => Array.from({ length: n }, hx);
    const lit6 = () => { const n = rl(8); const m = rl(8); return of([() => groups(8).join(':'), () => groups(n).join(':') + '::' + groups(m).join(':'), () => groups(6).join(':') + ':' + quad(), () => groups(n).join(':') + '::' + groups(m).map((g) => g + ':').join('') + quad()])(); };
    for (let i = 0; i < GEN; i++) {
      let b = ''; for (let k = rl(12); k >= 0; k--) b += of(TOK);
      sameL('a@[' + of(TAG) + b + ']');
      const s = of(['a', '"a@b"', 'first.last+tag']) + '@[' + (rl(5) ? 'IPv6:' + lit6() : quad()) + ']'; const j = rl(s.length + 1); const c = of(CH);
      sameL(s); sameL(s.slice(0, j) + c + s.slice(j)); sameL(s.slice(0, j) + s.slice(j + 1)); sameL(s.slice(0, j) + c + s.slice(j + 1));
    }
    assert.deepStrictEqual([...wrong.keys()], [], 'wrong expressions these strings do not tell apart');
    console.log(`ok: the compact address expression agrees with the scanner on ${strings} strings, ${accepted} accepted; five wrong ones were caught`);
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
