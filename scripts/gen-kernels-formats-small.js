'use strict'
// Writes lib/kernels/formats-small.mjs: the uri, uri-reference and email
// checks as regular expressions, for a bundle where bytes count more than
// nanoseconds. The expressions are composed here, from the readable parts
// below, and written out as literals: a bundler drops a literal no export
// names, where it kept the top-level string constants an expression was built
// from (`a + b` of two names), so an email-only page carried the uri parts.
// tests/test_kernels_formats_small_sync.js holds the file to this script.
//
// All three are written with the `i` flag and every class in lower case,
// which makes them shorter and lets gzip share their parts on a page that
// carries more than one. Without the `u` flag a character matches a class
// under `i` only through its upper-case form, and no character past ASCII has
// an ASCII one there, so each class still holds exactly the ASCII letters it
// held in both cases. With `u` it would not: the Kelvin sign and the long s
// fold into `[a-z]`. tests/test_formats_reference.js holds the three to
// the answers they gave before this was written.
//
// node scripts/gen-kernels-formats-small.js [--check]; required from a test it checks.
const fs = require('node:fs')
const path = require('node:path')

// A dotted IPv4 address. An octet is 250 to 255, or 200 to 249, 100 to 199,
// 10 to 99 or a digit.
const OCT = '(?:25[0-5]|(?:2[0-4]|1\\d|[1-9])?\\d)'
const V4 = '(?:' + OCT + '\\.){3}' + OCT

// An IPv6 address: eight groups (or six and a dotted IPv4 address), or fewer
// with one "::" standing for at least one group (the IPv4 address counts as
// two). The address ends at a "]" or, in a uri, at the "%" of a zone. An
// address that starts with "::" has its own form, where the groups after it
// are counted by the repetition itself (at most seven, or five and the IPv4
// address). The others are counted by a lookahead before them: T(n) fails
// where n groups, each followed by colons or by the end, are ahead. The forms
// are tried in this order for speed: an address with an IPv4 tail matched by a
// form without one first, or counted by a lookahead before the plain forms,
// read up to twice as slow.
const H = '[a-f\\d]{1,4}'
const G = H + '(?::' + H + ')*'
const T = (n, end) => '(?!(?:[a-f\\d.]+(?::+|(?=' + end + '))){' + n + '})'
const IP6 = (end) => '(?:' + H + ':){6}(?:' + H + ':' + H + '|' + V4 + ')|::(?:(?:' + H + '(?::' + H + '){0,6})?|(?:' + H + ':){0,5}' + V4 + ')|' + T(8, end) + G + '::(?:' + G + ')?|' + T(7, end) + G + '::(?:' + H + ':)*' + V4

// ---- uri and uri-reference -------------------------------------------------
// U: unreserved and sub-delims; X: a percent-encoded octet.
const U = "a-z\\d\\-._~!$&'()*+,;="
const X = '%[a-f\\d]{2}'
// An IP literal: IPv6, with a zone (%25 and at least one character), or
// IPvFuture.
const LIT = '\\[(?:(?:' + IP6('[\\]%]') + ')(?:%25(?:[' + U + ']|' + X + ')+)?|v[a-f\\d]+\\.[' + U + ':]+)\\]'
// authority: userinfo@ once, then an IP literal or a reg-name, then a port.
const AUTH = '(?:(?:[' + U + ':]|' + X + ')*@)?(?:' + LIT + '|(?:[' + U + ']|' + X + ')*)(?::\\d*)?'
const PATH = '(?:[' + U + ':@/]|' + X + ')*'
const TAIL = '(?:\\?(?:[' + U + ':@/?]|' + X + ')*)?(?:#(?:[' + U + ':@/?]|' + X + ')*)?$'
const SCHEME = '[a-z][a-z\\d+.\\-]*:'
// uri: a scheme, then an authority and a path that is empty or starts with
// "/", or a path that does not start with "//".
const URI = '^' + SCHEME + '(?://' + AUTH + '(?:/' + PATH + ')?|(?!//)' + PATH + ')' + TAIL
// uri-reference: a uri, or a relative reference whose first segment, when the
// path does not start with "/", has no ":".
const REF = '^(?:' + SCHEME + '(?://' + AUTH + '(?:/' + PATH + ')?|(?!//)' + PATH + ')|//' + AUTH + '(?:/' + PATH + ')?|/(?!/)' + PATH + '|(?:[' + U + '@]|' + X + ')+(?:/' + PATH + ')?|)' + TAIL

// ---- email -----------------------------------------------------------------
// The address split at its last "@": the local part (at most 64 characters) a
// dot-atom or a quoted string, the domain (at most 253) a hostname of labels
// of 1 to 63 letters, digits and inner hyphens, or an IPv4 or "IPv6:" literal.
// The dot-atom's characters are the scanner's mask, written as ranges. Two
// expressions and not one over the whole address: one is 16 bytes smaller on
// a page, but where the domain fails late it backtracks through the local
// part, and an address with a dotted 64-character local part read 1.19 times
// as long as before (1.10 on a valid one with the local part made atomic).
const A = "[!#-'*+\\-/-9=?^-~]"
const LABEL = '[a-z\\d](?:[-a-z\\d]{0,61}[a-z\\d])?'
const LOCAL = '^(?:' + A + '+(?:\\.' + A + '+)*|"(?:[ !#-\\[\\]-~]|\\\\[ -~])*")$'
const domain = lit => '(?:' + LABEL + '(?:\\.' + LABEL + ')*|\\[(?:' + lit + ')\\])'
const DOMAIN = '^' + domain('ipv6:(?:' + IP6('\\]') + ')|' + V4) + '$'

// For the single address expression the dotted quad is written once, at the
// end, shared by the bare IPv4 literal and every IPv6 form with a quad; the
// forms without one come before it. The order is for size: a literal with a
// quad fails the first alternative before it is read, and reads slower
// than with a quad in each form: measured on Node 20 to 26, up to 1.22 times
// for a valid literal and 1.29 for a refused one. ADDRESS alone uses these; IP6 above,
// for a uri and for DOMAIN, keeps its order for speed.
// QUAD: four octets, each with a dot after it that the word boundary allows
// only before another octet. Sound only where "]" follows, as it does here.
const QUAD = '(?:' + OCT + '\\.?\\b){4}'
// tooMany(n) fails where more than n groups, separated by one or more colons,
// are ahead: one hex digit shows that a group starts. A quad starts with a
// digit and counts as two groups, so at most five hex groups stand before it
// where "::" occurs.
const tooMany = n => '(?!:*(?:' + H + ':+){' + n + '}[a-f\\d])'
// The groups up to and with "::", none included.
const upTo = '(?:(?:' + H + ':)+|:):'
const ipv6 = '(?:' + H + ':){7}' + H + '|' + tooMany(7) + upTo + '(?:(?:' + H + ':)*' + H + ')?'
const beforeQuad = '(?:' + H + ':){6}|' + tooMany(6) + upTo + '(?:' + H + ':)*'
const literal = 'ipv6:(?:' + ipv6 + ')|(?:ipv6:(?:' + beforeQuad + '))?' + QUAD
// The lookahead bounds both parts at the last @, even in a quoted address.
const ADDRESS = '^(?=.{1,64}@[^@]{1,253}$)' + LOCAL.slice(1, -1) + '@' + domain(literal) + '$'
const lit = (src) => { const re = new RegExp(src, 'i'); return '/' + re.source + '/' + re.flags }
const text = `// Generated by scripts/gen-kernels-formats-small.js. Do not edit.
// The uri, uri-reference and email formats as regular expressions, for a
// bundle where bytes count more than nanoseconds: the table backend's plans
// and the module writer's smallFormats name these. They accept exactly what
// the scanners in ./formats.mjs accept; tests/test_formats_small.js holds the
// two to the same answers. Each is a literal, so a bundler drops the ones a
// page does not name.
const URI = ${lit(URI)}
const REF = ${lit(REF)}
export const fmt_uri_s = (s) => URI.test(s)
export const fmt_uri_reference_s = (s) => REF.test(s)
// email: a local part of at most 64 characters, a dot-atom or a quoted
// string, "@", and a domain of at most 253, a hostname or an IPv4 or "IPv6:"
// literal.
export const fmt_email_b_full = ${lit(ADDRESS)}
// In a short alphanumeric address each label and the local part fit.
// The two are exported for a compact module that asks at one place, which
// writes fmt_email_b's body there (lib/ir/emit.mjs).
export const fmt_email_b_short = /^[a-z\\d]+@[a-z\\d]+\\.[a-z\\d]+$/i
export const fmt_email_b = (s) => s.length <= 64 && fmt_email_b_short.test(s) || fmt_email_b_full.test(s)
const LOCAL = ${lit(LOCAL)}
const DOMAIN = ${lit(DOMAIN)}
export const fmt_email_s = (s) => { const a = s.lastIndexOf('@'); return a > 0 && a <= 64 && s.length - a <= 254 && LOCAL.test(s.slice(0, a)) && DOMAIN.test(s.slice(a + 1)) }
`
const out = path.join(__dirname, '..', 'lib', 'kernels', 'formats-small.mjs')
if (process.argv.includes('--check') || require.main !== module) {
  if (fs.readFileSync(out, 'utf8') !== text) { console.error('lib/kernels/formats-small.mjs is not what scripts/gen-kernels-formats-small.js writes'); process.exit(1) }
  console.log('ok: lib/kernels/formats-small.mjs is in sync')
} else fs.writeFileSync(out, text)
