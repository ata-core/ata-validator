'use strict';

// Characters three formats took that their grammars leave out:
// - uri-template (RFC 6570 section 2.1): " < > \ ^ ` | in a literal.
// - idn-email (RFC 5321 section 4.1.2 with RFC 6531): anything but atext and
//   non-ASCII in an unquoted local part, anything unescaped in a quoted one,
//   ASCII but letters, digits and inner hyphens in a domain label, and a label
//   that starts with a combining mark (RFC 5891 section 4.2.3.2).
// - iri and iri-reference (RFC 3987): a private-use character outside the
//   query.
// Held on every path scripts/gate.js knows, the code generation entry points,
// the kernels, the 2.0 features, the readers of text and the JSON buffer, and
// for each character of the ASCII range against the grammar written out here.

const assert = require('node:assert');
const path = require('node:path');
const gate = require('../scripts/gate.js');
const { Validator } = require('..');
const formatChecks = require('../lib/formats').formatChecks();
const compiler = require('../lib/js-compiler');

const PU = [0xe000, 0xf8ff, 0xf0000, 0xffffd, 0x100000, 0x10fffd].map((c) => String.fromCodePoint(c));
const NEAR = [0xa0, 0xd7ff, 0xf900, 0x10000, 0xefffd].map((c) => String.fromCodePoint(c));
const CASES = {
  'uri-template': {
    yes: ['', "a'b", 'a%41b', 'a/b?c=d&e[0]=~x:y;z@$!*()+,', 'http://e.com/{a}/{+b,c:3}', '\ud83d\ude00', '\ue000', '\u0080'],
    no: [...'"<>\\^`|'].flatMap((c) => [c, `a${c}b`, `{a}${c}`, `${c}{a}`]).concat(['a b', 'a\tb', '\u007f', '}', '{', '{}']),
  },
  'idn-email': {
    yes: ['a@b', 'a.b@c.d', "!#$%&'*+-/=?^_`{|}~@x", 'δοκ.ιμή@example.com', '"δοκ ιμή"@example.com', '"δοκ@ιμή"@example.com', '"a\\"b"@c', '"a\\\\"@c', '""@c', 'δοκιμή@테스트', 'a@x--y', 'a@e\u0301', 'a@[127.0.0.1]', '실례@실례.테스트', 'a@xn--9n2bp8q.xn--9t4b11yi5a', '\ud83d\ude00@x'],
    no: ['', '@', 'a', '@b', 'a@', '.a@b', 'a.@b', 'a..b@c', 'δοκ ιμή@example.com', 'δοκιμή@δοκιμή@example.com', 'δοκ,ιμή@example.com', 'δοκιμή(σχόλιο)@example.com', 'δοκ"ιμή@example.com', 'δοκ\tιμή@example.com', '"a@b', '"@b', 'a"@b', '"a"b@c', '"a"b"@c', '"a\\"@c', '"a\tb"@c', '"a\\\u00e9"@c', '"a"@', '"a"@b c', '"a"@-b', 'a@\u0300b', 'a@b.\u0300c', 'a@\u{1e8d0}b', 'a@b c', 'a@b,c', 'a@b_c', 'a@b(c)', 'a@-b', 'a@b-', 'a@b.-c', 'a@b-.c', 'a@.b', 'a@b.', 'a@b..c', 'a@[]', 'a@[1 2]', 'a@b\n', 'a@b\r', 'a\\b@c'],
  },
  iri: {
    yes: [...PU.map((c) => `http://x/?q=${c}`), ...PU.map((c) => `x:?${c}#a`), ...NEAR.map((c) => `http://${c}/${c}?${c}#${c}`), 'http://x/\u{1f600}#\u{1f600}'],
    no: PU.flatMap((c) => [`http://x/#q=${c}`, `http://x/?a#${c}`, `http://x/${c}`, `http://${c}/`, `http://${c}@x/`, `x:${c}`, `http://x/${c}?q`]),
  },
  'iri-reference': {
    yes: [...PU.map((c) => `?q=${c}`), ...PU.map((c) => `a/b?${c}/`), ...NEAR.map((c) => `${c}/${c}?${c}#${c}`), '//é/é'],
    no: PU.flatMap((c) => [`#q=${c}`, `?a#${c}`, c, `a/${c}`, `/${c}`, `//${c}`]),
  },
};

const need = (f, what) => { assert.ok(typeof f === 'function', `${what} takes the schema`); return f; };
const VALID = Object.freeze({ valid: true, errors: Object.freeze([]) });
const DIRECT = {
  'lib/formats.js': (s) => formatChecks[s.format],
  codegen: (s) => need(compiler.compileToJSCodegen(s), 'compileToJSCodegen'),
  'codegen with errors': (s) => { const f = need(compiler.compileToJSCodegenWithErrors(s), 'compileToJSCodegenWithErrors'); return (d) => f(d).valid; },
  combined: (s) => { const f = need(compiler.compileToJSCombined(s, VALID), 'compileToJSCombined'); return (d) => f(d).valid; },
  'first call': (s) => (d) => new Validator(s).isValidObject(d),
  buffer: (s) => { const v = new Validator(s); return (d) => v.isValid(Buffer.from(JSON.stringify(d))); },
};

(async () => {
  await gate.loadIr();
  const K = await import('../lib/kernels/index.mjs');
  DIRECT.kernel = (s) => need(K['fmt_' + s.format.replace(/-/g, '_')], 'the kernel');
  let n = 0;
  const used = new Set();
  for (const [format, { yes, no }] of Object.entries(CASES)) {
    const docs = [...yes.map((d) => [d, true]), ...no.map((d) => [d, false])];
    const hold = (name, f) => { used.add(name); for (const [d, want] of docs) { n++; assert.strictEqual(f(d), want, `${name}: ${format} on ${JSON.stringify(d)}`); } };
    for (const schema of [{ format }, { type: 'string', format }]) {
      for (const [name, build] of Object.entries(DIRECT)) hold(name, build(schema));
      for (const [name, p] of Object.entries(gate.PATHS)) {
        if (/formats (off|given)/.test(name)) continue;
        const e = await p.build({ ...schema }, undefined, name);
        if (e !== null) hold(name, (d) => { const a = e.validate(d).valid; return e.isValid && e.isValid(d) !== a ? 'validate and isValid differ' : a; });
      }
    }
  }
  assert.ok(used.size > 45, `${used.size} paths took the formats`);

  // Every ASCII character, in the places the grammars name.
  const alnum = (c) => /[0-9A-Za-z]/.test(c);
  for (let i = 0; i < 128; i++) {
    const c = String.fromCharCode(i);
    const at = (format, d, want) => { n++; assert.strictEqual(formatChecks[format](d), want, `${format} on ${JSON.stringify(d)}`); };
    // %x21 / %x23-24 / %x26-3B / %x3D / %x3F-5B / %x5D / %x5F / %x61-7A / %x7E
    at('uri-template', `a${c}b`, alnum(c) || "!#$&'()*+,-./:;=?@[]_~".includes(c));
    at('idn-email', `é${c}b@c`, alnum(c) || ".!#$%&'*+-/=?^_`{|}~".includes(c));
    at('idn-email', `"é${c}b"@c`, i >= 32 && i < 127 && c !== '"'); // a backslash here escapes the b
    at('idn-email', `"é\\${c}b"@c`, i >= 32 && i < 127);
    at('idn-email', `a@é${c}b`, alnum(c) || c === '.' || c === '-');
  }
  // Long strings: linear, and within the length idn-email reads its
  // expression's stack holds, on V8 and, where bun is found, JavaScriptCore.
  const long = (x, y = '') => x.repeat(Math.floor((99990 - y.length) / x.length)) + y;
  for (const [format, d, want] of [
    ['idn-email', long('a-', 'a@b'), true], ['idn-email', long('a.', 'a@b'), true], ['idn-email', long('a.'), false], ['idn-email', long('a'), false],
    ['idn-email', 'b@' + long('a.', 'a'), true], ['idn-email', 'b@' + long('a-', 'a'), true], ['idn-email', 'b@' + long('a.', 'a!'), false], ['idn-email', '"' + long('\\"', '"@b'), true], ['idn-email', '"' + long('a'), false],
    ['uri-template', long('a'), true], ['uri-template', long('a', ' '), false], ['uri-template', long('%41'), true], ['uri-template', long('{a}'), true], ['uri-template', long('{a}', '<'), false], ['uri-template', `{${long('a.', 'a')}}`, true], ['uri-template', `{${long('a,', 'a')}`, false],
    ['idn-email', 'a'.repeat(1e5) + '@b', false], ['uri-template', 'a%41{a}'.repeat(1e6), true],
  ]) {
    n++;
    const t = process.hrtime.bigint();
    assert.strictEqual(formatChecks[format](d), want, `${format} on ${d.slice(0, 8)} repeated`);
    assert.ok(process.hrtime.bigint() - t < 2000000000n, `${format} reads ${d.slice(0, 8)} repeated in linear time`);
  }
  gate.cleanup();
  console.log(`ok: uri-template, idn-email, iri and iri-reference refuse what their grammars leave out, ${n} answers over ${used.size} paths`);
})().catch((e) => { console.error(e); process.exitCode = 1; });
