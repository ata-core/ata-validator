'use strict';

// Each single-pass predicate is checked against the regular-expression form it
// replaces, on a hand-picked set and on random strings over the alphabet the
// regular expression cares about plus a non-ASCII digit. The old forms are
// kept here, not imported, so the test keeps meaning after they are gone.
const assert = require('node:assert');
const F = { ...require('../lib/formats'), ...require('../lib/formats-source') };

const OLD = {
  date: (s) => { if (s.length !== 10 || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false; const m = +s.slice(5, 7), d = +s.slice(8, 10); return m >= 1 && m <= 12 && d >= 1 && d <= 31; },
  ipv4: (s) => { const p = s.split('.'); return p.length === 4 && p.every((n) => { const v = +n; return n !== '' && v >= 0 && v <= 255 && String(v) === n; }); },
};

const PICKED = {
  date: ['2026-08-28', '1999-12-31', '2000-01-01', '2026-13-01', '2026-00-10', '2026-08-00', '2026-08-32', '2026-08-3', 'abcd-ef-gh', '٢026-08-28', '2026-08-28 ', ''],
  ipv4: ['0.0.0.0', '255.255.255.255', '256.0.0.0', '1.2.3', '1.2.3.4.5', '01.2.3.4', '1.2.3.', '.1.2.3', 'a.b.c.d', '1.2.3.4 ', '', '1..2.3', '0.0.0.00', '1.2.3.4e'],
};
const ALPHABET = { date: '0123456789-x٢', ipv4: '0123456789.x' };
const LENGTHS = { date: [10, 9, 11], ipv4: [7, 15, 3, 16, 8, 12] };

let seed = 12345;
const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };

for (const name of ['date', 'ipv4']) {
  for (const s of PICKED[name]) assert.strictEqual(F[name](s), OLD[name](s), `${name} picked: ${JSON.stringify(s)}`);
  let n = 0;
  for (let i = 0; i < 200000; i++) {
    const len = LENGTHS[name][i % LENGTHS[name].length];
    let s = ''; for (let j = 0; j < len; j++) s += ALPHABET[name][Math.floor(rnd() * ALPHABET[name].length)];
    if (F[name](s) !== OLD[name](s)) { n++; if (n < 4) console.log(`  mismatch ${name}: ${JSON.stringify(s)} new=${F[name](s)} old=${OLD[name](s)}`); }
  }
  assert.strictEqual(n, 0, `${name}: ${n} fuzz mismatches`);
  // The generated source must be the same predicate.
  const fn = new Function('v', F[name + 'Source']('v', true) + ';return true');
  for (const s of PICKED[name]) assert.strictEqual(fn(s), OLD[name](s), `${name} source form: ${JSON.stringify(s)}`);
  console.log(`ok: ${name} single-pass agrees with the regular expression`);
}

// date-time is not fuzzed against the form it replaced: that one asked
// `Date.parse` whether the string was a date, and V8's parser rolls a bad day
// into the next month, so it accepted 2026-02-30 and 2026-02-29. The reference
// below spells out RFC 3339 instead, and the picked cases pin the four answers
// that changed.
function referenceDateTime (s) {
  const m = /^(\d{4})-(\d{2})-(\d{2})[Tt](\d{2}):(\d{2}):(\d{2})(\.\d+)?([Zz]|[+-]\d{2}:\d{2})$/.exec(s);
  if (!m) return false;
  const year = +m[1], month = +m[2], day = +m[3];
  if (month < 1 || month > 12) return false;
  const leap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
  const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1];
  if (day < 1 || day > days) return false;
  const hh = +m[4], mi = +m[5], sec = +m[6];
  if (hh > 23 || mi > 59 || sec > 60) return false;
  const off = m[8];
  let offMin = 0;
  if (off !== 'Z' && off !== 'z') {
    const oh = +off.slice(1, 3), om = +off.slice(4, 6);
    if (oh > 23 || om > 59) return false;
    offMin = (off[0] === '+' ? 1 : -1) * (oh * 60 + om);
  }
  // RFC 3339 keeps second 60 for the leap second, which is 23:59:60 in UTC
  // whichever offset the string is written in.
  if (sec === 60) return ((hh * 60 + mi - offMin) % 1440 + 1440) % 1440 === 1439;
  return true;
}

const DATE_TIME_PICKED = [
  ['2026-08-31T12:00:00Z', true],
  ['2026-08-31t12:00:00z', true],
  ['2026-08-31T12:00:00.123456Z', true],
  ['2026-08-31T12:00:00+02:00', true],
  ['2026-08-31T12:00:00-05:30', true],
  ['2024-02-29T00:00:00Z', true],
  ['2000-02-29T00:00:00Z', true],
  // The leap second, which the shape-only reference used to refuse
  ['1998-12-31T23:59:60Z', true],
  ['1998-12-31T15:59:60.123-08:00', true],
  ['2026-12-31T12:00:60Z', false],
  ['2026-12-31T23:59:61Z', false],
  // Accepted before, because Date.parse rolls these over rather than refusing
  ['2026-02-29T00:00:00Z', false],
  ['1900-02-29T00:00:00Z', false],
  ['2026-02-30T00:00:00Z', false],
  ['2026-12-31T24:00:00Z', false],
  // Refused before and now
  ['2026-13-01T00:00:00Z', false],
  ['2026-00-10T00:00:00Z', false],
  ['2026-12-31T23:60:00Z', false],
  ['2026-12-31T23:59:60Z', true],
  ['2026-08-31T12:00:00+24:00', false],
  ['2026-08-31T12:00:00+02:60', false],
  ['2026-08-31T12:00:00', false],
  ['2026-08-31 12:00:00Z', false],
  ['2026-08-31T12:00:00.Z', false],
  ['2026-08-31T12:00:00ZZ', false],
  ['2026-08-31T12:00:00+0200', false],
  ['2026-8-31T12:00:00Z', false],
  ['', false],
];

for (const [value, expected] of DATE_TIME_PICKED) {
  assert.strictEqual(F.dateTime(value), expected, `date-time picked: ${JSON.stringify(value)}`);
  assert.strictEqual(referenceDateTime(value), expected, `date-time reference: ${JSON.stringify(value)}`);
}

{
  const dtAlphabet = '0123456789-:.TtZz+ ';
  let n = 0;
  for (let i = 0; i < 300000; i++) {
    const len = [20, 19, 21, 24, 25, 29][i % 6];
    let v = '';
    for (let j = 0; j < len; j++) v += dtAlphabet[Math.floor(rnd() * dtAlphabet.length)];
    // Mostly-shaped strings, so the fuzz spends its time near the boundary
    if (i % 3 === 0) {
      const y = 1800 + Math.floor(rnd() * 400);
      const mo = String(Math.floor(rnd() * 14)).padStart(2, '0');
      const d = String(Math.floor(rnd() * 33)).padStart(2, '0');
      const h = String(Math.floor(rnd() * 26)).padStart(2, '0');
      const mi = String(Math.floor(rnd() * 62)).padStart(2, '0');
      const se = String(Math.floor(rnd() * 62)).padStart(2, '0');
      const tail = ['Z', 'z', '+02:00', '-05:30', '+25:00', '+02:61', '', '.5Z'][Math.floor(rnd() * 8)];
      v = `${y}-${mo}-${d}T${h}:${mi}:${se}${tail}`;
    }
    if (F.dateTime(v) !== referenceDateTime(v)) {
      n++;
      if (n < 4) console.log(`  mismatch date-time: ${JSON.stringify(v)} new=${F.dateTime(v)} ref=${referenceDateTime(v)}`);
    }
  }
  assert.strictEqual(n, 0, `date-time: ${n} fuzz mismatches`);

  const fn = new Function('v', F.dateTimeSource('v', true) + ';return true');
  for (const [value, expected] of DATE_TIME_PICKED) {
    assert.strictEqual(fn(value), expected, `date-time source form: ${JSON.stringify(value)}`);
  }
  console.log('ok: date-time single-pass agrees with RFC 3339');
}


// ipv6 is checked against Node's own validator, which is an implementation
// nobody here wrote. It differs on one point by design: it accepts a zone
// identifier ("fe80::1%eth0"), which RFC 4291 addresses do not carry and the
// official suite refuses, so those strings are compared against the suite's
// answer instead.
{
  const net = require('net');
  const oracle = (v) => (v.indexOf('%') !== -1 ? false : net.isIPv6(v));

  const PICKED_V6 = [
    '::1', '::', '2001:db8::1', '1:2:3:4:5:6:7:8', '::ffff:192.168.1.1',
    '1:2:3:4:5:6:1.2.3.4', '::1.2.3.4', 'abcd::', '1::',
    // Refused: a group over four digits, two runs of "::", a short address
    // with no "::", a broken IPv4 tail, a trailing single colon
    '12345::1', '1::2::3', '1:2:3:4:5:6:7', '::ffff:1.2.3.4.5', '::1:',
    ':', ':::', '', 'not:an:ip', '1:2:3:4:5:6:7:8:9',
  ];
  for (const v of PICKED_V6) {
    assert.strictEqual(F.ipv6(v), oracle(v), `ipv6 picked: ${JSON.stringify(v)}`);
  }
  assert.strictEqual(F.ipv6('fe80::1%eth0'), false, 'a zone id is not part of the address');

  // The suite's own corpus, which is where the disagreement between the two
  // engines showed up: one accepted an IPv4 tail and the other did not.
  const suite = require('./suite-loader').formatCases('draft2020-12', 'ipv6');
  assert.ok(suite.length > 0, 'the suite has ipv6 format-assertion cases');
  for (const group of suite) {
    for (const t of group.tests) {
      if (typeof t.data !== 'string') continue;
      assert.strictEqual(F.ipv6(t.data), t.valid, `ipv6 suite: ${JSON.stringify(t.data)} (${t.description})`);
    }
  }

  const alphabet = '0123456789abcdefABCDEF:.%xg';
  let n = 0;
  for (let i = 0; i < 300000; i++) {
    const len = 1 + Math.floor(rnd() * 24);
    let v = '';
    for (let j = 0; j < len; j++) v += alphabet[Math.floor(rnd() * alphabet.length)];
    if (F.ipv6(v) !== oracle(v)) {
      n++;
      if (n < 4) console.log(`  mismatch ipv6: ${JSON.stringify(v)} new=${F.ipv6(v)} node=${oracle(v)}`);
    }
  }
  assert.strictEqual(n, 0, `ipv6: ${n} fuzz mismatches against net.isIPv6`);

  const fn = new Function('v', F.ipv6Source('v', true) + ';return true');
  for (const v of PICKED_V6) assert.strictEqual(fn(v), F.ipv6(v), `ipv6 source form: ${JSON.stringify(v)}`);
  console.log('ok: ipv6 single-pass agrees with net.isIPv6');
}

// hostname keeps the answers of the expression it replaces, exactly, except
// that since 1.64.0 an `xn--` label must also be an A-label (lib/idna.js,
// tests/test_idna.js): `xn--hello-txk` decodes to a label that starts with a
// spacing combining mark.
{
  const oldHostname = (v) => v.length > 0 && v.length <= 253 &&
    /^[a-zA-Z0-9]([a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(\.[a-zA-Z0-9]([a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)*$/.test(v);

  const PICKED_HOST = [
    'example.com', 'sub.example.com', 'a', 'a-b.c-d.e', 'xn--hello-txk',
    '-leading.com', 'trailing-.com', 'double..dot', '.leading.dot', 'trailing.dot.',
    'a'.repeat(63), 'a'.repeat(64), 'a'.repeat(63) + '.com', 'a'.repeat(300),
    'UPPER.Case', 'has_underscore.com', 'has space.com', '', 'a..b',
  ];
  for (const v of PICKED_HOST) {
    const want = v === 'xn--hello-txk' ? false : oldHostname(v);
    assert.strictEqual(F.hostname(v), want, `hostname picked: ${JSON.stringify(v)}`);
  }

  const alphabet = 'abzAZ09-._';
  let n = 0;
  for (let i = 0; i < 300000; i++) {
    const len = 1 + Math.floor(rnd() * 14);
    let v = '';
    for (let j = 0; j < len; j++) v += alphabet[Math.floor(rnd() * alphabet.length)];
    if (F.hostname(v) !== oldHostname(v)) {
      n++;
      if (n < 4) console.log(`  mismatch hostname: ${JSON.stringify(v)} new=${F.hostname(v)} old=${oldHostname(v)}`);
    }
  }
  assert.strictEqual(n, 0, `hostname: ${n} fuzz mismatches`);

  // The plain scan, which the email check's domain reads, keeps the old
  // answers; the generated `hostname` check answers as the function.
  const fn = new Function('v', F.hostnameRangeSource('v', '0', 'v.length') + ';return true');
  for (const v of PICKED_HOST) assert.strictEqual(fn(v), oldHostname(v), `hostname scan source form: ${JSON.stringify(v)}`);
  const idna = require('../lib/idna').__ataIdna();
  const fi = new Function('_idna', 'v', F.hostnameIdnaSource('v', true, '_idna') + ';return true');
  for (const v of PICKED_HOST) assert.strictEqual(fi(idna, v), F.hostname(v), `hostname source form: ${JSON.stringify(v)}`);
  console.log('ok: hostname single-pass agrees with the regular expression');
}


// uri reads a scheme from the front and then scans once for the characters a
// URI may hold. The reference spells out RFC 3986: the unreserved set, the
// delimiters, and "%" only when two hex digits follow. The expression this
// replaced looked for whitespace and control characters alone, so it called a
// backslash, a quote, an angle bracket and a lone percent sign valid.
{
  const oldUri = (v) => {
    if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(v)) return false;
    const rest = v.slice(v.indexOf(':') + 1);
    if (!/^(?:[A-Za-z0-9\-._~:/?#[\]@!$&'()*+,;=]|%[0-9A-Fa-f]{2})*$/.test(rest)) return false;
    // authority: a bracketed host must close, a port is digits, and an
    // unbracketed host may hold at most one colon
    const m = /^\/\/([^/?#]*)/.exec(rest);
    if (m) {
      const auth = m[1];
      const at = auth.lastIndexOf('@');
      if (at !== -1 && /[[\]]/.test(auth.slice(0, at))) return false;
      const hp = at === -1 ? auth : auth.slice(at + 1);
      if (hp.startsWith('[')) {
        const close = hp.indexOf(']');
        if (close === -1) return false;
        const tail = hp.slice(close + 1);
        if (tail !== '' && !/^:[0-9]*$/.test(tail)) return false;
      } else {
        const first = hp.indexOf(':');
        if (first !== -1) {
          if (hp.indexOf(':', first + 1) !== -1) return false;
          if (!/^[0-9]*$/.test(hp.slice(first + 1))) return false;
        }
      }
    }
    return true;
  };

  const PICKED_URI = [
    'https://example.com', 'urn:isbn:0451450523', 'a:', 'ab+c-d.e:x', 'A:',
    '1abc:x', 'no-colon', '://x', 'http://a b', 'x:\u0001', '', '/path/to',
    'mailto:someone@example.com', 'HTTP://EXAMPLE.COM',
  ];
  for (const v of PICKED_URI) {
    assert.strictEqual(F.uri(v), oldUri(v), `uri picked: ${JSON.stringify(v)}`);
  }

  const alphabet = 'abzAZ09+-.:/?#%_ \t\u0001\u007f\u00e9\\"<>^`{|}[]@';
  let n = 0;
  for (let i = 0; i < 300000; i++) {
    const len = 1 + Math.floor(rnd() * 14);
    let v = '';
    for (let j = 0; j < len; j++) v += alphabet[Math.floor(rnd() * alphabet.length)];
    if (F.uri(v) !== oldUri(v)) {
      n++;
      if (n < 4) console.log(`  mismatch uri: ${JSON.stringify(v)} new=${F.uri(v)} old=${oldUri(v)}`);
    }
  }
  assert.strictEqual(n, 0, `uri: ${n} fuzz mismatches`);

  const fn = new Function('v', F.uriSource('v', true) + ';return true');
  for (const v of PICKED_URI) assert.strictEqual(fn(v), F.uri(v), `uri source form: ${JSON.stringify(v)}`);
  console.log('ok: uri single-pass agrees with the regular expressions');
}

console.log('ok: formats single pass');
