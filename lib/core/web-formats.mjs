// The format checks the browser and worker entry (lib/core/entry.mjs) carries
// itself, so that a schema with a common format is never refused: email, uri,
// date-time, date, time, uuid, ipv4 and hostname. Every other format is a
// piece the page registers, or that load() fetches.
//
// Each is an expression and at most a few comparisons, not the scanner of its
// piece (lib/features/format<Name>.js), for the bytes: they answer what the
// pieces answer (tests/test_web_formats.mjs holds them to it). A registered
// piece's check replaces the one here.
//
// email and uri are the expressions of lib/kernels/formats-small.mjs, which
// build-time modules already take. date, time and date-time share two strings
// and two functions: `day` the calendar (a month outside 1 to 12 finds no
// length, which fails the comparison), `clock` the ranges and the leap
// second, which is only 23:59:60 in UTC. The captures are strings: the
// comparisons coerce them, an addition needs the unary plus written there.
// A hostname with hyphens third and fourth in a label (xn--) is IDNA2008's to
// answer, looked for on each such name until found, as lib/idna.browser.js
// does; without it such a name is rejected.
import { fmt_email_s, fmt_uri_s } from '../kernels/formats-small.mjs'

const D = '(\\d{4})-(\\d\\d)-(\\d\\d)'
const C = '(\\d\\d):(\\d\\d):(\\d\\d)(?:\\.\\d+)?(?:[zZ]|([+-])(\\d\\d):(\\d\\d))'
const DATE = /* @__PURE__ */ (() => new RegExp('^' + D + '$'))()
const TIME = /* @__PURE__ */ (() => new RegExp('^' + C + '$'))()
const BOTH = /* @__PURE__ */ (() => new RegExp('^' + D + '[tT]' + C + '$'))()
const day = (y, m, d) => d > 0 && d <= (m == 2 && y % 4 == 0 && (y % 100 != 0 || y % 400 == 0) ? 29 : [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][m - 1])
const clock = (h, m, s, sign, oh, om) => h < 24 && m < 60 && s < 61 && (!sign || (oh < 24 && om < 60)) && (s < 60 || ((h * 60 + +m - (sign ? (sign + 1) * (oh * 60 + +om) : 0)) % 1440 + 1440) % 1440 == 1439)
const UUID = /^[0-9a-fA-F]{8}(?:-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}$/
const IPV4 = /^(?:(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.){3}(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)$/
const HOST = /^(?=.{1,253}$)[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)*$/
const RESERVED = /(?:^|\.)[^.]{2}--/
let idna = null

export const common = Object.freeze({
  email: fmt_email_s,
  uri: fmt_uri_s,
  'date-time': (s) => { const m = BOTH.exec(s); return !!m && day(m[1], m[2], m[3]) && clock(m[4], m[5], m[6], m[7], m[8], m[9]) },
  date: (s) => { const m = DATE.exec(s); return !!m && day(m[1], m[2], m[3]) },
  time: (s) => { const m = TIME.exec(s); return !!m && clock(m[1], m[2], m[3], m[4], m[5], m[6]) },
  uuid: (s) => UUID.test(s),
  ipv4: (s) => IPV4.test(s),
  hostname: (s) => { if (!HOST.test(s)) return false; if (!RESERVED.test(s)) return true; if (idna === null) { const f = globalThis[Symbol.for('ata-validator.idna')]; if (typeof f == 'function') idna = f() } return idna !== null && idna.hostnameLabels(s) },
})
