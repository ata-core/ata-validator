'use strict';
// The uuid, date and date-time checks against the ones a written module
// called at 761a422 (tests/fixtures/formats-761a422): every copy of each check
// (the kernels, lib/formats.js, lib/formats-full.js, the features, the code
// generator's inline form) gives the answer the fixture gives, on every code
// unit at every position of a set of base strings, every field value past its
// range, every year on February 28 to 30, second 60 against offsets, lengths,
// and random edits, then the official suite's format tests. The generator has
// a fixed seed. By default the code units are 0 to 0x2FF and the ends of the
// surrogate ranges; FORMATS_REF_FULL=1 runs all 65,536 at every position.
//
// node tests/test_formats_reference_dates.js
const assert = require('assert');
const suite = require('./suite-loader');

const FULL = process.env.FORMATS_REF_FULL === '1';
const UNITS = FULL ? Array.from({ length: 0x10000 }, (_, i) => i) : Array.from({ length: 0x300 }, (_, i) => i).concat([0xd800, 0xdbff, 0xdc00, 0xdfff, 0xff10, 0xff21, 0xfeff, 0xffff]);

(async () => {
  const ref = await import('./fixtures/formats-761a422/scanners.mjs');
  const kern = await import('../lib/kernels/formats.mjs');
  const fjs = require('../lib/formats.js').formatChecks();
  const full = require('../lib/formats-full.js').formatChecks();
  const fgroup = require('../lib/features/formats.js').formats.checks;
  const mgroup = (await import('../lib/features/formats.mjs')).formats.checks;
  const one = async (name, key) => [(await import(`../lib/features/${name}.mjs`))[name].checks[key], require(`../lib/features/${name}.js`)[name].checks[key]];
  const { FORMAT_CODEGEN } = require('../lib/js-compiler.js')._internal;
  const inline = (name) => new Function('s', FORMAT_CODEGEN[name]('s', true) + ';return true');

  const SETS = {
    uuid: [ref.fmt_uuid, kern.fmt_uuid, fjs.uuid, full.uuid, fgroup.uuid, mgroup.uuid, ...await one('formatUuid', 'uuid'), inline('uuid')],
    date: [ref.fmt_date, kern.fmt_date, fjs.date, full.date, fgroup.date, mgroup.date, ...await one('formatDate', 'date'), inline('date')],
    'date-time': [ref.fmt_date_time, kern.fmt_date_time, fjs['date-time'], full['date-time'], fgroup['date-time'], mgroup['date-time'], ...await one('formatDateTime', 'date-time'), inline('date-time')],
  };
  for (const [k, fns] of Object.entries(SETS)) fns.forEach((f, i) => assert.strictEqual(typeof f, 'function', `${k}: check ${i} is missing`));
  const counts = {}; const trues = {};
  const same = (set, s) => {
    const fns = SETS[set]; const want = fns[0](s);
    for (let i = 1; i < fns.length; i++) {
      const got = fns[i](s);
      if (got !== want) assert.fail(`${set}: ${JSON.stringify(s)} is ${got} in check ${i} and ${want} at 761a422`);
    }
    counts[set] = (counts[set] || 0) + 1; if (want) trues[set] = (trues[set] || 0) + 1;
  };
  let seed = 20261209;
  const rnd = (n) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return (seed >>> 12) % n; };
  const p2 = (n) => String(n).padStart(2, '0');
  const units = (base, each) => { for (let p = 0; p < base.length; p++) { const l = base.slice(0, p), r = base.slice(p + 1); for (const c of UNITS) each(l + String.fromCharCode(c) + r); } };

  // ---- uuid ----------------------------------------------------------------
  const uu = (s) => same('uuid', s);
  for (const b of ['c6f3a1c1-d18e-4c2f-92d2-fb9f9eeb82fc', '00000000-0000-0000-0000-000000000000', 'FFFFFFFF-FFFF-FFFF-FFFF-FFFFFFFFFFFF', '0123456789abcdef0123456789abcdef0123', '------------------------------------', 'A987FBC9-4BED-3078-CF07-9141BA07C9F3']) units(b, uu);
  for (let n = 0; n <= 80; n++) { uu('a'.repeat(n)); uu('-'.repeat(n)); let s = ''; for (let i = 0; i < n; i++) s += i === 8 || i === 13 || i === 18 || i === 23 ? '-' : 'f'; uu(s); }
  {
    const al = '0123456789abcdefABCDEF', odd = ['-', 'g', 'G', '@', '`', '/', ':', ' ', '\u0000', 'é', 'İ', 'ſ', 'K', '\ud800', '\udc00', '￿', '{', '}', '０', 'ａ', '!', '#'];
    const mk = () => { let s = ''; for (let i = 0; i < 36; i++) s += i === 8 || i === 13 || i === 18 || i === 23 ? '-' : al[rnd(al.length)]; return s; };
    for (let k = 0; k < 100000; k++) {
      const s = mk(); uu(s);
      const j = rnd(37), c = rnd(3) ? odd[rnd(odd.length)] : String.fromCharCode(rnd(128));
      uu(s.slice(0, j) + c + s.slice(j)); uu(s.slice(0, j) + s.slice(j + 1)); uu(s.slice(0, j) + c + s.slice(j + 1));
      uu('{' + s + '}'); uu('urn:uuid:' + s); uu(s + '\n'); uu(' ' + s); uu(s.toUpperCase()); uu(s.replace(/-/g, ''));
    }
  }

  // ---- date ----------------------------------------------------------------
  const da = (s) => same('date', s);
  for (const b of ['2026-07-10', '2024-02-29', '0000-01-01', '9999-12-31']) units(b, da);
  for (let y = 0; y <= 9999; y++) { const ys = String(y).padStart(4, '0'); for (let m = 0; m <= 13; m++) for (const d of [0, 1, 28, 29, 30, 31, 32, 39]) da(`${ys}-${p2(m)}-${p2(d)}`); }
  for (const y of ['0000', '1900', '2000', '2023', '2024', '2100']) for (let m = 0; m <= 99; m++) for (let d = 0; d <= 99; d++) da(`${y}-${p2(m)}-${p2(d)}`);
  for (let n = 0; n <= 24; n++) { da('2026-07-10T12:24:18.000Z'.slice(0, n)); da('1'.repeat(n)); da('2026-07-10' + ' '.repeat(n)); }
  {
    const odd = ['-', '/', '.', ' ', '0', '9', 'a', '٠', '０', '\ud800', '+', 'T'];
    for (let k = 0; k < 100000; k++) { const s = `${String(rnd(10000)).padStart(4, '0')}-${p2(rnd(14))}-${p2(rnd(33))}`; da(s); const j = rnd(11), c = odd[rnd(odd.length)]; da(s.slice(0, j) + c + s.slice(j)); da(s.slice(0, j) + s.slice(j + 1)); da(s.slice(0, j) + c + s.slice(j + 1)); }
  }

  // ---- date-time -----------------------------------------------------------
  const dt = (s) => same('date-time', s);
  const bases = ['2026-07-10T12:24:18.000Z', '2026-07-10T12:24:18Z', '2024-02-29t23:59:60z', '1999-12-31T23:59:60+00:00', '2026-07-10T12:24:18.5-07:30', '0000-01-01T00:00:00.0+23:59', '2026-11-30T19:59:60-04:00', '2026-07-10T12:24:18.000', '2026-07-10T12:24:18.'];
  for (const b of bases) units(b, dt);
  for (const y of ['0000', '0004', '0100', '0400', '1900', '1996', '2000', '2023', '2024', '2100', '9999']) for (let m = 0; m <= 13; m++) for (let d = 0; d <= 32; d++) for (const t of ['T00:00:00Z', 't23:59:59.9+01:00']) dt(`${y}-${p2(m)}-${p2(d)}${t}`);
  for (let y = 0; y <= 9999; y++) for (const d of ['28', '29', '30']) dt(String(y).padStart(4, '0') + '-02-' + d + 'T12:00:00Z');
  for (let h = 0; h <= 29; h++) for (let m = 0; m <= 69; m++) for (let s = 0; s <= 69; s++) dt(`2026-07-10T${p2(h)}:${p2(m)}:${p2(s)}Z`);
  for (let h = 0; h < 24; h++) for (let m = 0; m < 60; m += (h === 23 || h === 0 ? 1 : 7)) for (let oh = 0; oh <= 24; oh++) for (const om of [0, 1, 15, 30, 59, 60]) for (const sg of '+-') dt(`2026-12-31T${p2(h)}:${p2(m)}:60${sg}${p2(oh)}:${p2(om)}`);
  for (let h = 0; h < 24; h++) for (let m = 0; m < 60; m++) for (const z of ['Z', 'z', '.5Z', '+00:00', '-00:00']) dt(`2026-12-31T${p2(h)}:${p2(m)}:60${z}`);
  {
    const fr = ['', '.', '.0', '.000', '.123456789012345678901234567890', ',5', '.5.5', '.-1', '. 5', '.' + '7'.repeat(180)];
    const zn = ['Z', 'z', '', '+00:00', '-23:59', '+24:00', '+00:60', '+0000', '+00', '+00:0', '+00:000', 'Z ', ' Z', 'ZZ', '+aa:00', '−01:00', '+01:00Z', 'z+01:00'];
    for (const f of fr) for (const z of zn) for (const sec of ['18', '60', '59']) for (const hm of ['12:24', '23:59', '00:59']) dt(`2026-07-10T${hm}:${sec}${f}${z}`);
    for (const b of bases) for (let n = 0; n <= b.length + 2; n++) { dt(b.slice(0, n)); dt(b.slice(n)); dt(b + 'x'.repeat(n)); dt(' '.repeat(n) + b); }
    const odd = ['-', ':', '.', 'T', 't', 'Z', 'z', '+', ' ', '0', '9', '/', 'a', '\u0000', 'é', '٠', '０', '\ud800', '￿', '6', '2', '3'];
    const valid = () => `${String(rnd(10000)).padStart(4, '0')}-${p2(1 + rnd(12))}-${p2(1 + rnd(31))}${'Tt'[rnd(2)]}${p2(rnd(24))}:${p2(rnd(60))}:${p2(rnd(61))}${rnd(2) ? '.' + String(rnd(1000)) : ''}${rnd(2) ? 'Zz'[rnd(2)] : '+-'[rnd(2)] + p2(rnd(24)) + ':' + p2(rnd(60))}`;
    for (let k = 0; k < 150000; k++) {
      const s = valid(); dt(s);
      const j = rnd(s.length + 1), c = rnd(4) ? odd[rnd(odd.length)] : String.fromCharCode(rnd(128));
      dt(s.slice(0, j) + c + s.slice(j)); dt(s.slice(0, j) + s.slice(j + 1)); dt(s.slice(0, j) + c + s.slice(j + 1));
      const j2 = rnd(s.length); dt(s.slice(0, j2) + String.fromCharCode(48 + rnd(10)) + s.slice(j2 + 1));
    }
  }

  // ---- the official suite, every dialect ----------------------------------
  if (suite.HAVE_SUITE) {
    for (const d of Object.keys(suite.DIALECTS)) for (const f of ['uuid', 'date', 'date-time', 'time']) {
      for (const g of suite.formatCases(d, f)) for (const t of g.tests) if (typeof t.data === 'string') { uu(t.data); da(t.data); dt(t.data); }
    }
  } else console.log('skip: the official suite is not checked out');

  const line = Object.keys(counts).map((k) => `${k} ${counts[k]} (${trues[k] || 0} true)`).join(', ');
  console.log(`ok: the uuid, date and date-time checks give the answers of 761a422 on every string${FULL ? ' (every code unit)' : ''}: ${line}`);
})().catch((e) => { console.error(e); process.exit(1); });
