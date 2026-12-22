'use strict';
// The email and uri-family checks against the ones they replaced: every copy
// of each check (lib/formats.js, lib/formats-full.js, the features, the
// kernels, the small expressions) gives the answer the scanners and the small
// expressions of 37825cb gave (tests/fixtures/formats-37825cb), on generated
// strings around every boundary the checks have, on the official suite's
// format tests and, where a SchemaStore checkout is found, on every string of
// its test documents. The generator has a fixed seed, so a run checks the same
// strings every time. FORMATS_REF_GEN scales the random part (default 1).
//
// node tests/test_formats_reference.js [--schemastore <dir>]
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const suite = require('./suite-loader');

const ROOT = path.join(__dirname, '..');
const SCALE = +(process.env.FORMATS_REF_GEN || 1);

(async () => {
  const ref = await import('./fixtures/formats-37825cb/scanners.mjs');
  const refSmall = await import('./fixtures/formats-37825cb/small.mjs');
  const small = await import('../lib/kernels/formats-small.mjs');
  const kern = await import('../lib/kernels/formats.mjs');
  const fjs = require('../lib/formats.js').formatChecks();
  const full = require('../lib/formats-full.js').formatChecks();
  const fgroup = require('../lib/features/formats.js').formats.checks;
  const ugroup = require('../lib/features/uri.js').uri.checks;
  const mgroup = (await import('../lib/twins/formats.mjs')).formats.checks;
  const mugroup = (await import('../lib/features/uri.mjs')).uri.checks;
  const one = async (name, key) => [(await import(`../lib/features/${name}.mjs`))[name].checks[key], require(`../lib/features/${name}.js`)[name].checks[key]];

  // The one change since: RFC 3987 keeps private-use characters to the query,
  // and 37825cb took them anywhere. Read here by cutting the query out.
  const PRIVATE = /[\ue000-\uf8ff\udb80-\udbff]/;
  const noPrivate = (s) => { const h = s.indexOf('#'); const q = s.indexOf('?'); return !PRIVATE.test(q !== -1 && (h === -1 || q < h) ? s.slice(0, q) + (h === -1 ? '' : s.slice(h)) : s); };
  const refIri = (s) => ref.iri(s) && noPrivate(s);
  const refIriReference = (s) => ref.iriReference(s) && noPrivate(s);

  // name -> [reference, ...checks held to it]
  const SETS = {
    email: [ref.email, fjs.email, full.email, fgroup.email, mgroup.email, ...await one('formatEmail', 'email'), kern.fmt_email],
    'email small': [refSmall.fmt_email_s, small.fmt_email_s, ref.email],
    uri: [ref.uri, fjs.uri, full.uri, ugroup.uri, mugroup.uri, ...await one('formatUri', 'uri'), kern.fmt_uri],
    'uri small': [refSmall.fmt_uri_s, small.fmt_uri_s, ref.uri],
    'uri-reference': [ref.uriReference, fjs['uri-reference'], full['uri-reference'], ugroup['uri-reference'], mugroup['uri-reference'], ...await one('formatUriReference', 'uri-reference'), kern.fmt_uri_reference],
    'uri-reference small': [refSmall.fmt_uri_reference_s, small.fmt_uri_reference_s, ref.uriReference],
    iri: [refIri, fjs.iri, full.iri, ugroup.iri, mugroup.iri, ...await one('formatIri', 'iri'), kern.fmt_iri],
    'iri-reference': [refIriReference, fjs['iri-reference'], full['iri-reference'], ugroup['iri-reference'], mugroup['iri-reference'], ...await one('formatIriReference', 'iri-reference'), kern.fmt_iri_reference],
    ipv4: [ref.ipv4, fjs.ipv4, full.ipv4, fgroup.ipv4, mgroup.ipv4, ...await one('formatIpv4', 'ipv4'), kern.fmt_ipv4],
    ipv6: [ref.ipv6, fjs.ipv6, full.ipv6, fgroup.ipv6, mgroup.ipv6, ...await one('formatIpv6', 'ipv6'), kern.fmt_ipv6],
  };
  for (const [k, fns] of Object.entries(SETS)) fns.forEach((f, i) => assert.strictEqual(typeof f, 'function', `${k}: check ${i} is missing`));
  const counts = {}; const trues = {};
  const same = (set, s) => {
    const fns = SETS[set]; const want = fns[0](s);
    for (let i = 1; i < fns.length; i++) {
      const got = fns[i](s);
      if (got !== want) assert.fail(`${set}: ${JSON.stringify(s)} is ${got} in check ${i} and ${want} at 37825cb`);
    }
    counts[set] = (counts[set] || 0) + 1; if (want) trues[set] = (trues[set] || 0) + 1;
  };
  const emailAll = (s) => { same('email', s); same('email small', s); };
  const uriAll = (s) => { for (const k of ['uri', 'uri small', 'uri-reference', 'uri-reference small', 'iri', 'iri-reference']) same(k, s); };
  const ipAll = (s) => { same('ipv4', s); same('ipv6', s); };

  // Generator: the high bits of a linear congruential sequence (its low bits
  // repeat with a short period).
  let seed = 20261205;
  const rnd = (n) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return (seed >>> 12) % n; };
  const pick = (a) => a[rnd(a.length)];
  const rep = (c, n) => c.repeat(n);
  // Every ASCII code unit, the first and last of each surrogate half, a
  // letter past ASCII, a whole non-BMP character, U+FFFF.
  const ASCII = Array.from({ length: 128 }, (_, i) => String.fromCharCode(i));
  const ODD = ['\ud800', '\udbff', '\udc00', '\udfff', '\u00e9', '\u0130', '\u017f', '\u212a', '\u{1f600}', '\uffff', '\u0080', '\u00a0'];
  const ALL = ASCII.concat(ODD);
  const LENS = [0, 1, 2, 62, 63, 64, 65, 66, 252, 253, 254, 255, 256];

  // ---- addresses -----------------------------------------------------------
  const H = () => pick(['0', '1', 'a', 'F', 'ff', 'abcd', 'ABCD', '0db8', '12345', 'g', '']);
  const v4 = () => [1, 2, 3, 4].map(() => pick(['0', '1', '9', '10', '25', '99', '100', '199', '200', '249', '250', '255', '256', '01', '001', '300', ''])).join('.');
  const v6 = () => pick([
    () => Array.from({ length: 8 }, H).join(':'),
    () => Array.from({ length: rnd(8) }, H).join(':') + '::' + Array.from({ length: rnd(8) }, H).join(':'),
    () => Array.from({ length: 6 }, H).join(':') + ':' + v4(),
    () => Array.from({ length: rnd(7) }, H).join(':') + '::' + Array.from({ length: rnd(6) }, H).concat([v4()]).join(':'),
    () => pick(['', ':', '::', ':::']) + Array.from({ length: rnd(10) }, H).join(pick([':', '::'])) + pick(['', ':', '::']),
    () => '::' + pick(['', '1', 'ffff:' + v4(), v4()]),
  ])();
  const quotedIn = () => Array.from({ length: rnd(6) }, () => pick([pick(ALL), '\\' + pick(ALL), 'a', ' ', '@', '"', '\\'])).join('');
  const local = () => pick([
    () => 'a', () => 'a.b', () => '.a', () => 'a.', () => 'a..b', () => "!#$%&'*+-/=?^_`{|}~",
    () => rep('x', pick(LENS)), () => rep('x', 30) + '.' + rep('y', pick([31, 32, 33, 34])),
    () => '"' + quotedIn() + '"', () => '"' + rep('q', pick([60, 61, 62, 63, 64])) + '"', () => '"a"b', () => 'a"b"',
    () => pick(ALL) + 'x', () => 'x' + pick(ALL), () => 'x' + pick(ALL) + 'x', () => 'x.' + pick(ALL), () => pick(ALL),
  ])();
  const label = () => pick(['a', 'a-b', '-a', 'a-', '0', '0a', 'xn--a', 'xn--', 'ab--c', rep('x', 62 + rnd(4)), '\u00e9', 'a_b', 'A', pick(ALL), 'a' + pick(ALL) + 'b']);
  const literal = () => '[' + pick(['', 'IPv6:', 'ipv6:', 'IPV6:', 'iPv6:', 'IPv6', 'IPv4:', 'IPv6::', pick(ALL) + 'Pv6:']) + pick([v6, v4, () => v6() + '%25x', () => 'x'])() + pick([']', '', ']]', 'x]']);
  const domain = () => pick([
    () => Array.from({ length: 1 + rnd(4) }, label).join('.'), () => '', () => 'a..b', () => '.a', () => 'a.',
    literal, literal,
    () => { const n = pick(LENS); const lab = []; let left = n; while (left > 0) { const k = Math.min(63, left); lab.push(rep('d', k)); left -= k + 1; } return lab.join('.'); },
  ])();
  for (let i = 0, n = 300000 * SCALE; i < n; i++) {
    const s = local() + '@' + domain(); emailAll(s);
    const j = rnd(s.length + 1); const c = pick(ALL);
    emailAll(s.slice(0, j) + c + s.slice(j)); emailAll(s.slice(0, j) + s.slice(j + 1)); emailAll(s.slice(0, j) + c + s.slice(j + 1));
  }
  // Every code unit in every position class of an address.
  for (const ch of ALL) for (const t of [ch + '@b.c', 'a' + ch + 'b@c.d', 'a.' + ch + '@c.d', ch + '.a@c.d', '"' + ch + '"@c', '"a\\' + ch + '"@c', '"' + ch + '@"@c', 'a@' + ch, 'a@' + ch + '.c', 'a@b' + ch + 'c', 'a@b.' + ch, 'a@b' + ch, 'a@-' + ch, 'a@[' + ch + ']', 'a@[IPv6:' + ch + '::1]', 'a@[IPv6:::' + ch + ']', 'a@[1.2.3.' + ch + ']', 'a@[' + ch + 'Pv6:::1]', 'a@[IP' + ch + '6:::1]', 'a@[IPv' + ch + ':::1]', 'a@[IPv6' + ch + '::1]', 'a@[IPv6:::1' + ch, ch + 'a@b', 'a@b' + ch + '@c', ch]) emailAll(t);
  for (let c = 0; c < 0x10000; c += 1) { const ch = String.fromCharCode(c); emailAll('a' + ch + '@b.c'); emailAll('a@b' + ch + '.c'); emailAll('"' + ch + '"@b'); emailAll('a@[IPv6:' + ch + '::1]'); }
  // Lengths at the caps.
  for (const l of LENS) for (const d of ['b.c', rep('x', 63) + '.c', '[1.2.3.4]', '[IPv6:::1]']) { emailAll(rep('x', l) + '@' + d); emailAll('"' + rep('x', Math.max(l - 2, 0)) + '"@' + d); emailAll('"' + rep('@', Math.max(l - 2, 0)) + '"@' + d); }
  for (let l = 240; l <= 260; l++) for (const lab of [63, 62, 1]) { const parts = []; let left = l; while (left > 0) { const k = Math.min(lab, left); parts.push(rep('y', k)); left -= k + 1; } const d = parts.join('.'); for (const lp of ['a', rep('x', 64), rep('x', 65), '"a@b"']) emailAll(lp + '@' + d); }

  // ---- IP addresses on their own ------------------------------------------
  for (let i = 0, n = 200000 * SCALE; i < n; i++) { const s = pick([v6, v4, v6, () => v6() + pick(ALL), () => pick(ALL) + v6()])(); ipAll(s); const j = rnd(s.length + 1); ipAll(s.slice(0, j) + pick(ALL) + s.slice(j)); ipAll(s.slice(0, j) + s.slice(j + 1)); }
  const G6 = ['1', 'abcd', '0', 'FFFF', '12345', 'g', ''];
  for (let l = 0; l <= 10; l++) for (let r = 0; r <= 10; r++) for (const mid of ['::', ':', ':::', '']) for (const tail of ['', ':1.2.3.4', '1.2.3.4', ':1.2.3.256', ':1.2.3.4:1', ':01.2.3.4']) for (let i = 0; i < 4; i++) for (const pre of ['', ':', '::']) for (const post of ['', ':', '::']) {
    const grp = (k, o) => Array.from({ length: k }, (_, j) => G6[(o + j) % (j === k - 1 && o % 3 === 0 ? 7 : 4)]).join(':');
    const t = pre + grp(l, i) + mid + grp(r, i + 2) + tail + post;
    ipAll(t); emailAll('a@[IPv6:' + t + ']'); uriAll('http://[' + t + ']/'); uriAll('//[' + t + '%25en0]:8');
  }

  // ---- uri family ----------------------------------------------------------
  const seg = () => pick(['', 'a', 'b%20c', '%2', '%zz', '%', '%4G', '%e9', 'x:y', 'a@b', "!$&'()*+,;=", '-._~', '\u00e9', '\ud800', '\u{1f600}', pick(ALL), 'a' + pick(ALL), rep('p', pick([63, 64, 65, 255]))]);
  const host = () => pick([() => 'example.com', () => '', () => '[' + v6() + ']', () => '[' + v6() + '%25' + pick(['eth0', '', '%41', 'x%', '%zz', '\u00e9']) + ']', () => '[' + pick(['v', 'V']) + pick(['1', 'F', '', 'g']) + '.' + pick(['x', '', 'a:b', '\u00e9', '%41']) + ']', v4, () => 'a[b]', () => 'h:1:2', () => '[::1', () => '::1]', () => pick(ALL), () => 'h' + pick(ALL) + 'h'])();
  const scheme = () => pick(['http', 'a', 'A+b.c-d', '1x', '', 'h' + pick(ALL), pick(ALL), 'urn', 'mailto', 'x\u00e9']);
  const uriOf = () => (rnd(4) ? scheme() + ':' : '') +
    (rnd(2) ? '//' + (rnd(3) ? '' : pick(['u', 'u:p', 'u@x', 'u[1]', '%41', '%4', '\u00e9', pick(ALL)]) + '@') + host() + (rnd(2) ? '' : ':' + pick(['', '80', '8a', '65535', '\u00e9'])) : '') +
    Array.from({ length: rnd(5) }, () => (rnd(4) ? '/' : '') + seg()).join('') +
    (rnd(3) ? '' : '?' + pick(['', 'q=1', 'a?b', '#', '[x]', '%', '%41', '\u00e9', pick(ALL)])) + (rnd(3) ? '' : '#' + pick(['', 'f', 'f#g', '\u00e9', '%zz', pick(ALL)]));
  for (let i = 0, n = 300000 * SCALE; i < n; i++) {
    const s = uriOf(); uriAll(s);
    const j = rnd(s.length + 1); const c = pick(ALL);
    uriAll(s.slice(0, j) + c + s.slice(j)); uriAll(s.slice(0, j) + s.slice(j + 1)); uriAll(s.slice(0, j) + c + s.slice(j + 1));
  }
  for (const ch of ALL) for (const t of [ch, ch + ':x', 'a' + ch + ':x', 'a:' + ch, 'a://' + ch, 'a://x' + ch + 'y/', 'a://' + ch + '@x', 'a://x:' + ch, 'a://[' + ch + ']', 'a://[::1]' + ch, 'a://[v1.' + ch + ']', 'a://[::1%25' + ch + ']', 'a:/b' + ch, 'a:b?' + ch, 'a:b#' + ch, 'a:b?c#' + ch, '//x/' + ch, '/' + ch, ch + '/a', 'a' + ch + '/b', 'a:%' + ch + '0', 'a:%0' + ch, '?' + ch, '#' + ch]) uriAll(t);
  for (let c = 0; c < 0x10000; c++) { const ch = String.fromCharCode(c); uriAll('a:' + ch); uriAll('a://x/' + ch); uriAll(ch + '/'); }
  for (const l of LENS) { uriAll('http://' + rep('h', l) + '/'); uriAll('http://x/' + rep('p', l)); uriAll(rep('a', l) + ':x'); uriAll('http://[' + rep(':', l) + ']/'); }

  // ---- the official suite, every dialect ----------------------------------
  if (suite.HAVE_SUITE) {
    for (const d of Object.keys(suite.DIALECTS)) {
      for (const f of ['email', 'uri', 'uri-reference', 'iri', 'iri-reference', 'ipv4', 'ipv6', 'hostname', 'idn-email']) {
        for (const g of suite.formatCases(d, f)) for (const t of g.tests) if (typeof t.data === 'string') { emailAll(t.data); uriAll(t.data); ipAll(t.data); }
      }
    }
  } else console.log('skip: the official suite is not checked out');

  // ---- SchemaStore's test documents, every string ------------------------
  const arg = process.argv.indexOf('--schemastore');
  const ss = arg > 0 ? process.argv[arg + 1] : process.env.ATA_SCHEMASTORE || path.join(ROOT, '..', 'schemastore');
  let ssStrings = 0;
  if (fs.existsSync(path.join(ss, 'src/test'))) {
    const seen = new Set();
    const walk = (v) => { if (typeof v === 'string') { if (!seen.has(v)) { seen.add(v); emailAll(v); uriAll(v); ssStrings++; } } else if (v && typeof v === 'object') for (const k of Object.keys(v)) { walk(k); walk(v[k]); } };
    for (const t of ['src/test', 'src/negative_test']) {
      const td = path.join(ss, t); if (!fs.existsSync(td)) continue;
      for (const dir of fs.readdirSync(td)) { const p = path.join(td, dir); if (!fs.statSync(p).isDirectory()) continue; for (const x of fs.readdirSync(p)) if (x.endsWith('.json')) { try { walk(JSON.parse(fs.readFileSync(path.join(p, x), 'utf8'))); } catch {} } }
    }
  } else console.log(`skip: no SchemaStore checkout at ${ss}`);

  const line = Object.keys(counts).map((k) => `${k} ${counts[k]} (${trues[k] || 0} true)`).join(', ');
  console.log(`ok: the email and uri-family checks give the answers of 37825cb on every string: ${line}; ${ssStrings} distinct SchemaStore strings among them`);
})().catch((e) => { console.error(e); process.exit(1); });
