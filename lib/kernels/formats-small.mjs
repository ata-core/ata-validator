// The uri, uri-reference and email formats as regular expressions, for a
// bundle where bytes count more than nanoseconds: the table backend's plans
// (lib/ir/table.mjs) name these. They accept exactly what the scanners in
// ./formats.mjs accept (_uri, _urif, generated from lib/js-compiler.js),
// RFC 3986 as the current engine reads it; tests/test_formats_small.js holds
// the two to the same answers on every string of up to five characters over
// an alphabet that covers each character class, on generated and mutated
// URIs and addresses, and on the official suite's format tests.
//
// Each expression is built inside a call marked pure: a bundler keeps a
// `new RegExp(a + b)` it cannot prove free of effects, and a page that used
// only the email check carried the two URI expressions as well. V4 and
// LABEL are in a file of their own (./format-parts.mjs).
import { V4, LABEL } from './format-parts.mjs'

// U: unreserved and sub-delims; X: a percent-encoded octet.
const U = "A-Za-z0-9\\-._~!$&'()*+,;="
const X = '%[0-9A-Fa-f]{2}'
// An IP literal: IPv6 (the same expression as the email check's), with a zone
// (%25 and at least one character), or IPvFuture.
const H = '[0-9A-Fa-f]{1,4}'
// How many groups precede the "]" or "%" that ends the address: T(n) fails
// where there are n or more. It counts from a hex digit, so it stands only
// before the forms that start with a group.
const T = (n) => '(?!(?:[0-9A-Fa-f.]+(?::+|(?=[\\]%]))){' + n + '})'
const G = H + '(?::' + H + ')*'
// Eight groups, or six and a dotted IPv4 address, or fewer with one "::"
// standing for at least one group (the IPv4 address counts as two). An address
// that starts with "::" has its own form, where the groups after it are counted
// by the repetition itself (at most seven, or five and the IPv4 address): the
// lookahead never saw them, and nine groups after "::" used to pass. It comes
// before the lookahead forms, so "::1" is matched without one.
const IP6 = '(?:(?:' + H + ':){7}' + H + '|(?:' + H + ':){6}' + V4 + '|::(?:(?:' + H + '(?::' + H + '){0,6})?|(?:' + H + ':){0,5}' + V4 + ')|' + T(8) + G + '::(?:' + G + ')?|' + T(7) + G + '::(?:' + H + ':)*' + V4 + ')'
const LIT = '\\[(?:' + IP6 + '(?:%25(?:[' + U + ']|' + X + ')+)?|[vV][0-9A-Fa-f]+\\.[' + U + ':]+)\\]'
// authority: userinfo@ once, then an IP literal or a reg-name, then a port.
const AUTH = '(?:(?:[' + U + ':]|' + X + ')*@)?(?:' + LIT + '|(?:[' + U + ']|' + X + ')*)(?::[0-9]*)?'
const PATH = '(?:[' + U + ':@/]|' + X + ')*'
const TAIL = '(?:\\?(?:[' + U + ':@/?]|' + X + ')*)?(?:#(?:[' + U + ':@/?]|' + X + ')*)?$'
const SCHEME = '[A-Za-z][A-Za-z0-9+.\\-]*:'
// uri: a scheme, then an authority and a path that is empty or starts with
// "/", or a path that does not start with "//".
const URI = /* @__PURE__ */ (() => new RegExp('^' + SCHEME + '(?://' + AUTH + '(?:/' + PATH + ')?|(?!//)' + PATH + ')' + TAIL))()
// uri-reference: a uri, or a relative reference whose first segment, when the
// path does not start with "/", has no ":".
const REF = /* @__PURE__ */ (() => new RegExp('^(?:' + SCHEME + '(?://' + AUTH + '(?:/' + PATH + ')?|(?!//)' + PATH + ')|//' + AUTH + '(?:/' + PATH + ')?|/(?!/)' + PATH + '|(?:[' + U + '@]|' + X + ')+(?:/' + PATH + ')?|)' + TAIL))()
export const fmt_uri_s = (s) => URI.test(s)
export const fmt_uri_reference_s = (s) => REF.test(s)

// email: the address split at its last "@"; the local part (at most 64
// characters) a dot-atom or a quoted string, the domain (at most 253) a
// hostname of labels of 1 to 63 letters, digits and inner hyphens, or an
// IPv4 or "IPv6:" literal. The dot-atom's characters are the scanner's mask.
const A = "[!#$%&'*+\\-/0-9=?A-Z^_`a-z{|}~]"
const LOCAL = /* @__PURE__ */ (() => new RegExp('^(?:' + A + '+(?:\\.' + A + '+)*|"(?:[ !#-\\[\\]-~]|\\\\[ -~])*")$'))()
// The hostname comes first of the two: V8 keeps the first registers of an
// expression in machine registers, the counted repetitions take them in the
// order they are written, and with the address literal first (it has more of
// them since the "::" form was added) the label's own counter fell outside
// and a long hostname read 3% slower.
const DOMAIN = /* @__PURE__ */ (() => new RegExp('^(?:' + LABEL + '(?:\\.' + LABEL + ')*|\\[(?:[iI][pP][vV]6:' + IP6 + '|' + V4 + ')\\])$'))()
export const fmt_email_s = (s) => { const a = s.lastIndexOf('@'); return a > 0 && a <= 64 && s.length - a <= 254 && LOCAL.test(s.slice(0, a)) && DOMAIN.test(s.slice(a + 1)) }
