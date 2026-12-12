'use strict';
// The nodes kernel's format checks in one expression each (lib/kernels/nodes.mjs
// nEmail, nUri, nUuid, nDate, nDateTime) and lib/kernels/formats-small.mjs
// against the scanners they stand in for (lib/kernels/formats.mjs, the current engine's own checks): the same answer
// on every string of up to LEN characters over an alphabet with a member of
// every character class the grammar tells apart, on strings built from the
// URI grammar and mutated, and on the official suite's format tests.
const assert = require('assert');
const suite = require('./suite-loader');
const LEN = +(process.env.FORMATS_SMALL_LEN || 4);

(async () => {
  const big = await import('../lib/kernels/formats.mjs');
  const nodes = await import('../lib/kernels/nodes.mjs');
  const small = { ...(await import('../lib/kernels/formats-small.mjs')), fmt_email_b: nodes.nEmail };
  const pairs = [['uri', big.fmt_uri, small.fmt_uri_s], ['uri in the nodes kernel', big.fmt_uri, nodes.nUri], ['uri-reference', big.fmt_uri_reference, small.fmt_uri_reference_s], ['email', big.fmt_email, small.fmt_email_s], ['email in one expression', big.fmt_email, small.fmt_email_b]];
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
  const sameE = (t) => { const x = big.fmt_email(t); const y = small.fmt_email_s(t); const z = small.fmt_email_b(t); checked += 2; if (x !== y) assert.fail(`email: ${JSON.stringify(t)} is ${x} in the scanner and ${y} here`); if (x !== z) assert.fail(`email in one expression: ${JSON.stringify(t)} is ${x} in the scanner and ${z} here`); };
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

  // Address literals, enumerated: every string of up to 16 characters over a
  // group and a colon, with twelve tails, and every string of up to 8 over a
  // digit, a letter, a colon and a dot, with the IPv6 tag and without it. The
  // one-expression check counts the groups beside a "::" wherever it stands.
  {
    const lit6 = (t) => { sameE('a@[IPv6:' + t + ']'); sameE('a@[' + t + ']'); };
    const over = (alpha, max, f) => { const go = (t) => { f(t); if (t.length < max) for (const c of alpha) go(t + c); }; go(''); };
    const TAILS = ['', '1.2.3.4', ':1.2.3.4', '.1.2.3.4', '1.2.3', '256.2.3.4', '01.2.3.4', '1.2.3.4.5', '1.2.3.4:', '1.2.3.4:1', '::1.2.3.4', 'ffff:1.2.3.4'];
    over(['1', ':'], 16, (t) => { for (const tail of TAILS) lit6(t + tail); });
    over(['1', 'f', ':', '.'], 8, lit6);
  }

  // The suite's format assertion tests, in every dialect this package reads.
  if (suite.HAVE_SUITE) {
    for (const d of Object.keys(suite.DIALECTS)) {
      for (const f of ['uri', 'uri-reference', 'email']) {
        for (const g of suite.formatCases(d, f)) for (const t of g.tests) if (typeof t.data === 'string') same(t.data);
      }
    }
  }
  // uuid, date and date-time: every code unit at every place of a few
  // accepted strings, every month by day 00 to 39 in years around each leap
  // rule, every year on February 28 to 30, every time of day to 29:69:69,
  // second 60 at every minute of the day against offsets, fractions and zones.
  {
    const trio = [['uuid', big.fmt_uuid, nodes.nUuid], ['date', big.fmt_date, nodes.nDate], ['date-time', big.fmt_date_time, nodes.nDateTime]];
    const sameT = (s) => { for (const [name, a, b] of trio) { const x = a(s); const y = b(s); checked++; if (x !== y) assert.fail(`${name}: ${JSON.stringify(s)} is ${x} in the scanner and ${y} here`); } };
    const p2 = (n) => String(n).padStart(2, '0');
    for (const b of ['123e4567-e89b-12d3-a456-426614174000', 'ABCDEF01-2345-6789-abcd-ef0123456789', '2024-02-29', '2024-02-29T23:59:60Z', '2016-12-31T15:59:60.5-08:00', '1999-01-01t00:00:00.123z']) {
      for (let p = 0; p <= b.length; p++) for (let c = 0; c < 0x10000; c += (c < 0x80 || c > 0xfff0 || (c & 0xff) === 0x30 ? 1 : 97)) { const ch = String.fromCharCode(c); sameT(b.slice(0, p) + ch + b.slice(p + 1)); sameT(b.slice(0, p) + ch + b.slice(p)); }
      for (let n = 0; n <= b.length + 1; n++) { sameT(b.slice(0, n)); sameT(b.slice(n)); }
    }
    for (const y of ['0000', '0001', '0004', '0100', '0400', '1900', '1996', '2000', '2023', '2024', '2100', '9999']) for (let m = 0; m <= 19; m++) for (let d = 0; d <= 39; d++) { const t = `${y}-${p2(m)}-${p2(d)}`; sameT(t); sameT(t + 'T00:00:00Z'); }
    for (let y = 0; y <= 9999; y++) for (const d of ['28', '29', '30']) { const t = String(y).padStart(4, '0') + '-02-' + d; sameT(t); sameT(t + 'T12:00:00Z'); }
    for (let h = 0; h <= 29; h++) for (let m = 0; m <= 69; m++) for (let x = 0; x <= 69; x++) sameT(`2026-07-10T${p2(h)}:${p2(m)}:${p2(x)}Z`);
    for (let h = 0; h < 24; h++) for (let m = 0; m < 60; m++) for (const z of ['Z', 'z', '.5Z', '+00:00', '-00:00', '+01:00', '-01:00', '+23:59', '-23:59', '+24:00', '+00:60', '+05:30', '-09:45']) sameT(`2026-12-31T${p2(h)}:${p2(m)}:60${z}`);
    for (const f of ['', '.', '.0', '.123456789012345678901234567890', ',5', '.5.5']) for (const z of ['Z', 'z', '', '+00:00', '-23:59', '+0000', '+00', '+00:0', 'Z ', '+01:00Z']) sameT(`2026-07-10T12:24:18${f}${z}`);
  }

  console.log(`ok: the nodes format checks and formats-small agree with the scanners on ${checked} checks (exhaustive to ${LEN} characters over ${A.length})`);
})().catch((e) => { console.error(e); process.exit(1); });
