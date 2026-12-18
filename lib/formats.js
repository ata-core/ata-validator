'use strict';

// Format predicates that read the string once, with no regular expression
// and no allocation. Each has a twin that emits the same check as source for
// the code generator; tests/test_formats_single_pass.js holds the two
// together and fuzzes both against the regular-expression forms they replaced.
// Measured, interleaved medians: date 45.7 to 14.2 ns, ipv4 54.5 to 27.1 ns,
// uuid 85 to 35 ns with the class tables below.

function isDigit (c) { return c >= 48 && c <= 57; }

// Two digits at a known place as a number, or a negative number when either
// is not a digit: each is one when neither it nor nine minus it is negative,
// so the sign of the four ored is one test for both.
function pair (s, i) {
  const a = s.charCodeAt(i) - 48, b = s.charCodeAt(i + 1) - 48;
  return (a | b | (9 - a) | (9 - b)) < 0 ? -1 : a * 10 + b;
}

// A date is four such pairs at known places, tested together, and the year
// is looked at only for 29 February. The loop this replaces branched on
// every character: 19.5 to 11 ns.
function date (s) {
  if (s.length !== 10 || s.charCodeAt(4) !== 45 || s.charCodeAt(7) !== 45) return false;
  const c = pair(s, 0), y = pair(s, 2), m = pair(s, 5), d = pair(s, 8);
  if ((c | y | m | d) < 0 || m < 1 || m > 12 || d < 1) return false;
  if (d <= (m === 2 ? 28 : m === 4 || m === 6 || m === 9 || m === 11 ? 30 : 31)) return true;
  return m === 2 && d === 29 && (y & 3) === 0 && (y !== 0 || (c & 3) === 0);
}

// RFC 3339 date-time, read once. The form this replaces ran a regular
// expression for the shape and then `Date.parse` for the calendar, which
// builds a date object to answer a question about the string. Everything the
// parse rejected is checked here directly: month, the day count for that month
// in that year, and the ranges of the clock and the offset.
function dateTime (s) {
  const n = s.length;
  // The shortest accepted form is 2026-08-31T12:00:00Z
  if (n < 20) return false;
  // Separators sit at known indices, so they are read directly rather than
  // asked for at every step of a scan. Each remaining digit is turned into
  // its value once and checked as one unsigned compare, which also gives the
  // field its number without a second read.
  if (s.charCodeAt(4) !== 45 || s.charCodeAt(7) !== 45) return false;
  const sep = s.charCodeAt(10);
  if (sep !== 84 && sep !== 116) return false;
  if (s.charCodeAt(13) !== 58 || s.charCodeAt(16) !== 58) return false;

  // Seven pairs of digits at known places, tested together (see pair).
  const cc = pair(s, 0), yy = pair(s, 2), month = pair(s, 5), day = pair(s, 8);
  const hh = pair(s, 11), mi = pair(s, 14), sec = pair(s, 17);
  if ((cc | yy | month | day | hh | mi | sec) < 0) return false;
  if (month < 1 || month > 12 || day < 1 || hh > 23 || mi > 59 || sec > 60) return false;
  if (day > (month === 2 ? 28 : month === 4 || month === 6 || month === 9 || month === 11 ? 30 : 31) &&
    !(month === 2 && day === 29 && (yy & 3) === 0 && (yy !== 0 || (cc & 3) === 0))) return false;

  let i = 19;
  if (s.charCodeAt(i) === 46) {
    i++;
    const start = i;
    while (i < n) {
      const c = s.charCodeAt(i);
      if (c < 48 || c > 57) break;
      i++;
    }
    // A fraction that runs to the end has no zone. Refused here, before the
    // zone is read at the end of the string: that read gives NaN and refuses
    // too, but V8 deoptimises on the first read past the end.
    if (i === start || i === n) return false;
  }

  const c = s.charCodeAt(i);
  let offMin = 0;
  if (c === 90 || c === 122) {
    if (i !== n - 1) return false;
  } else {
    if (c !== 43 && c !== 45) return false;
    if (n - i !== 6) return false;
    if (s.charCodeAt(i + 3) !== 58) return false;
    const oh = pair(s, i + 1), om = pair(s, i + 4);
    if ((oh | om) < 0 || oh > 23 || om > 59) return false;
    offMin = (c === 43 ? 1 : -1) * (oh * 60 + om);
  }
  // Same rule as time(): second 60 is the leap second and exists only at
  // 23:59:60 UTC, whatever offset the string is written in.
  if (sec === 60) {
    const utc = ((hh * 60 + mi - offMin) % 1440 + 1440) % 1440;
    if (utc !== 1439) return false;
  }
  return true;
}

// Four decimal octets, no leading zeros, no empty octets, nothing else.
// Also used for the dotted tail of an IPv4-mapped IPv6 address, which is why
// the work is done over a range rather than a whole string: taking a slice for
// it would allocate on a path that exists to avoid allocating.
// Four dotted decimal octets, 0 to 255, no leading zeros: the same language
// ipv4Range walks, as one regular expression. The engine answers a dotted quad
// in about 12 ns where the walk takes 17, for the reason `uri` above found:
// its character-class loop beats a charCodeAt loop. ipv4Range stays for the
// embedded form inside an IPv6 address, where the octets are a slice.
// tests/test_ipv4_regex.js holds the two to the same answers.
const IPV4 = /^(?:(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.){3}(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)$/;

function ipv4 (s) {
  return IPV4.test(s);
}

function ipv4Range (s, from, to) {
  const n = to - from;
  if (n < 7 || n > 15) return false;
  let octets = 0, value = 0, digits = 0;
  for (let i = from; i <= to; i++) {
    const c = i < to ? s.charCodeAt(i) : 46;
    if (c === 46) {
      if (digits === 0 || value > 255) return false;
      octets++; value = 0; digits = 0;
      if (octets > 4) return false;
    } else if (isDigit(c)) {
      if (digits === 1 && value === 0) return false;
      value = value * 10 + (c - 48); digits++;
      if (digits > 3) return false;
    } else return false;
  }
  return octets === 4;
}

// RFC 4291 address: up to eight groups of one to four hex digits, at most one
// run of "::" standing in for the zero groups, and an optional dotted IPv4
// tail in the last position, which counts as two groups. The forms this
// replaces were a character-class test plus two `split(':')` calls, which
// allocated twice and accepted things like "12345::1"; they also disagreed
// with each other about an IPv4 tail. Answers match Node's own `net.isIPv6`,
// which the test uses as its oracle.
// Eight groups of one to four hex digits and nothing else: the uncompressed
// form, which is always a valid address. The walk below takes 64 ns on one;
// this answers in about 30, and anything it does not match, compressed forms
// and embedded IPv4 included, goes to the walk as before. It is only tried from
// 15 characters, the shortest string it can match, so a short rejection does
// not pay for it. tests/test_ipv6_fast_path.js holds the subset relation.
const IPV6_FULL = /^(?:[0-9A-Fa-f]{1,4}:){7}[0-9A-Fa-f]{1,4}$/;

function ipv6 (s) {
  const n = s.length;
  if (n >= 15 && IPV6_FULL.test(s)) return true;
  if (n < 2 || n > 45) return false;

  let end = n;
  let groups = 0;
  // A dot can only belong to a trailing IPv4 address, which fills two groups.
  const dot = s.indexOf('.');
  if (dot !== -1) {
    const lastColon = s.lastIndexOf(':', dot);
    if (lastColon === -1) return false;
    if (!ipv4Range(s, lastColon + 1, n)) return false;
    end = lastColon + 1;   // keep the colon: the group scan ends on it
    groups = 2;
  }

  let compressed = false;
  let digits = 0;
  let i = 0;

  if (s.charCodeAt(0) === 58 && s.charCodeAt(1) !== 58) return false;

  while (i < end) {
    const c = s.charCodeAt(i);
    if (c === 58) {
      if (digits > 0) { groups++; digits = 0; }
      if (i + 1 < n && s.charCodeAt(i + 1) === 58) {
        if (compressed) return false;
        compressed = true;
        i += 2;
        if (i < n && s.charCodeAt(i) === 58) return false;
        continue;
      }
      i++;
      // A single colon must have something on both sides, and the group scan
      // ending on a colon only happens when an IPv4 tail follows it.
      if (i === end && end === n) return false;
      continue;
    }
    if (isDigit(c) || (c >= 97 && c <= 102) || (c >= 65 && c <= 70)) {
      if (++digits > 4) return false;
      i++;
      continue;
    }
    return false;
  }
  if (digits > 0) groups++;

  if (groups > 8) return false;
  return compressed ? groups < 8 : groups === 8;
}

// IDNA2008 (lib/idna.js), built on first use: only an `idn-hostname`, or a
// hostname with an `xn--` label, reads it.
let _idna = null;
const idna = () => _idna || (_idna = require('./idna').__ataIdna());

// Labels of letters, digits and hyphens, each 1 to 63 characters, none
// starting or ending with a hyphen, joined by single dots, 253 characters at
// most. Same answers as the expression it replaces, read once.
// A label with hyphens in its third and fourth places is set aside on the way
// and, for a whole name, held to IDNA2008 at the end: an `xn--` label must
// be an A-label, so `xn--X` and Punycode that decodes to a disallowed
// character are refused (RFC 5890, 5891), where any letters and hyphens
// passed. Every other name pays one comparison on each hyphen.
// `from` and `to` let a caller check a hostname inside a larger string, which is
// how the email check reads its domain half without slicing it out; that
// reading keeps the letters-digits-hyphens rule of RFC 5321 alone.
const HOST_CHAR = new Uint8Array(128);
for (let i = 48; i < 123; i++) HOST_CHAR[i] = i < 58 || (i > 64 && i < 91) || i > 96 ? 1 : 0;
function hostname (s, from, to) {
  let i = from === undefined ? 0 : from;
  const n = to === undefined ? s.length : to;
  let len = 0, p = 46, r = false; // p starts as a dot, so a leading hyphen is refused like a leading dot
  if (n === i || n - i > 253) return false;
  for (; i < n; i++) {
    const c = s.charCodeAt(i);
    if (c > 127 || HOST_CHAR[c] === 0) {
      if (c === 46) { if (len === 0 || p === 45) return false; len = -1; }
      else if (c !== 45 || len === 0) return false;
      else if (p === 45 && len === 3) r = true;
    }
    if (++len > 63) return false;
    p = c;
  }
  return len > 0 && p !== 45 && (!r || from !== undefined || idna().hostnameLabels(s));
}

// `idn-hostname`: lib/idna.js.
function idnHostname (s) { return idna().idnHostname(s); }

// The shape almost every URI in a document has, as one regular expression: a
// scheme, then either "//" and a host with no userinfo, port, brackets or
// percent escapes, or no authority at all, then a tail of characters RFC 3986
// allows, again without "%". Everything it accepts the walk below accepts too,
// and it answers the common case in about 25 ns where the walk takes 43 on a
// 34-character URL, because the engine scans a character class faster than a
// charCodeAt loop does. Anything it declines, the walk decides as before.
//
// The two branches after the colon are exclusive on purpose. With the "//"
// group merely optional, "http://[::1" could skip it and match "//[::1" as a
// path, accepting a string the walk rejects for its unclosed bracket.
// tests/test_uri_fast_path.js holds the subset relation.
const URI_FAST = /^[A-Za-z][A-Za-z0-9+.\-]*:(?:\/\/[!$&-.0-9;=A-Z_a-z~]*(?::[0-9]*)?(?:[\/?][!$&-;=?-Z_a-z~]*)?|(?!\/\/)[!$&-;=?-Z_a-z~]*)(?:#[!$&-;=?-Z_a-z~]*)?$/;

// The walk behind the expression, shared with the code generator
// (lib/uri-core.js). An IRI is a URI that also admits non-ASCII, so the
// expression answers its common shapes too and anything else goes to the
// walk. A reference goes straight to the walk, which opens with a scan for
// the plain shapes.
const _uriWalk = require('./uri-core').__ataUri(ipv6);
function uri (s) { return URI_FAST.test(s) || _uriWalk(s, 1); }
function uriReference (s) { return _uriWalk(s, 0); }
function iri (s) { return URI_FAST.test(s) || _uriWalk(s, 3); }
function iriReference (s) { return _uriWalk(s, 2); }

// The characters a URI cannot hold: C0 controls, space, DEL, and the rest of
// Unicode whitespace. Asking for that set directly costs more than it looks:
// `\s` pulls in the engine's Unicode machinery for eleven code points spread
// across the BMP. Asking instead whether anything at all sits outside printable
// ASCII is a one-byte character class, which the engine scans at its own speed
// and which no ordinary URI ever trips. Only a string that does trip it pays
// for the loop that decides the exact set, and that loop was measured slower
// than the engine on the common case, which is why it is not the first answer.
const NON_PRINTABLE = /[^\u0021-\u007e]/;

// RFC 3986 allows these ASCII characters in a URI and nothing else: the
// unreserved set, the delimiters, and "%" when it introduces two hex digits.
// The printable characters missing from that list are the ones this rejects:
// " < > \ ^ ` { | }, plus everything below 0x21 and above 0x7e. The old check
// only looked for whitespace and non-printables, so a backslash or a lone
// percent sign passed as a URI.
// An internationalised mailbox differs from a mailbox only in admitting
// non-ASCII on both sides. The separator stays the ASCII "@": a fullwidth one
// is a character in the local part, not a separator.
function idnEmail (s) {
  const at = s.lastIndexOf('@');
  if (at <= 0 || at === s.length - 1) return false;
  const local = s.slice(0, at);
  const domain = s.slice(at + 1);
  if (local.charCodeAt(0) === 34) {
    return local.length >= 2 && local.charCodeAt(local.length - 1) === 34 && domain.length > 0;
  }
  if (local.charCodeAt(0) === 46 || local.charCodeAt(local.length - 1) === 46) return false;
  if (local.indexOf('..') !== -1) return false;
  if (domain.charCodeAt(0) === 91) {
    return domain.charCodeAt(domain.length - 1) === 93 && domain.length > 2;
  }
  if (domain.charCodeAt(0) === 46 || domain.charCodeAt(domain.length - 1) === 46) return false;
  if (domain.indexOf('..') !== -1) return false;
  // No label starts or ends with a hyphen (RFC 5321 sub-domain, as for
  // `hostname`): with the dots checked above, that is a hyphen at either end
  // or next to a dot.
  if (domain.charCodeAt(0) === 45 || domain.charCodeAt(domain.length - 1) === 45 || domain.indexOf('-.') !== -1 || domain.indexOf('.-') !== -1) return false;
  for (let i = 0; i < domain.length; i++) {
    const c = domain.charCodeAt(i);
    if (c <= 32 || c === 127 || c === 64) return false;
  }
  return true;
}

function noReserved (s, from) {
  if (!NON_PRINTABLE.test(s)) return true;
  const n = s.length;
  for (let i = from; i < n; i++) {
    const c = s.charCodeAt(i);
    if (c > 32 && c < 127) continue;
    if (c <= 32 || c === 127) return false;
    if (c === 160 || c === 5760 || (c >= 8192 && c <= 8202) || c === 8232 ||
      c === 8233 || c === 8239 || c === 8287 || c === 12288 || c === 65279) return false;
  }
  return true;
}

// 8-4-4-4-12 hexadecimal digits. Two tables: the class of a character (1 a
// hex digit in either case, 2 a hyphen, 0 anything else, including anything
// past ASCII, which indexes past the table and reads as undefined) and the
// class each of the 36 positions wants. The loop ORs the mismatches and
// decides once at the end, so no character costs a branch: 85 to 35 ns on
// the order body's ids against the earlier per-run loops with two compares a
// character.
const UUID_HEX = new Uint8Array(128);
for (let i = 48; i < 58; i++) UUID_HEX[i] = 1;
for (let i = 97; i < 103; i++) UUID_HEX[i] = 1;
for (let i = 65; i < 71; i++) UUID_HEX[i] = 1;

// The four hyphens compared, then the thirty-two hex digits four at a time
// from the eight places a run of four starts, anded into one flag: no branch
// per character (a character past the table reads undefined, which ands to
// 0). 36 to 31 ns against the loop over two tables this replaces. Generated
// code reads all thirty-two in one expression (uuidHelperSource, 27 ns);
// here, in every bundle whether or not a schema names a uuid, the shorter
// form is kept.
const UUID_RUNS = new Uint8Array([0, 4, 9, 14, 19, 24, 28, 32]);
function uuid (s) {
  if (s.length !== 36) return false;
  if (s.charCodeAt(8) !== 45 || s.charCodeAt(13) !== 45 || s.charCodeAt(18) !== 45 || s.charCodeAt(23) !== 45) return false;
  let k = 1;
  for (let j = 0; j < 8; j++) {
    const i = UUID_RUNS[j];
    k &= UUID_HEX[s.charCodeAt(i)] & UUID_HEX[s.charCodeAt(i + 1)] & UUID_HEX[s.charCodeAt(i + 2)] & UUID_HEX[s.charCodeAt(i + 3)];
  }
  return k === 1;
}

// RFC 3339 full-time: HH:MM:SS, an optional fraction, an optional offset.
// Every position is known in advance, so the check reads fixed indices and
// compares digits as numbers instead of running a state machine over the
// string. The zone letter is accepted in either case, which is what the
// interpreter and the date-time check already did.
function time (s) {
  const n = s.length;
  if (n < 8) return false;
  const h1 = s.charCodeAt(0) - 48, h2 = s.charCodeAt(1) - 48;
  if ((h1 >>> 0) > 9 || (h2 >>> 0) > 9 || h1 * 10 + h2 > 23) return false;
  if (s.charCodeAt(2) !== 58 || s.charCodeAt(5) !== 58) return false;
  const m1 = s.charCodeAt(3) - 48, m2 = s.charCodeAt(4) - 48;
  if ((m1 >>> 0) > 5 || (m2 >>> 0) > 9) return false;
  // Seconds reach 60 for the leap second, which the offset check below pins
  // to 23:59:60 UTC; anything past that is not a clock reading.
  const c1 = s.charCodeAt(6) - 48, c2 = s.charCodeAt(7) - 48;
  if ((c1 >>> 0) > 6 || (c2 >>> 0) > 9 || c1 * 10 + c2 > 60) return false;
  let i = 8;
  if (i < n && s.charCodeAt(i) === 46) {
    i++;
    const start = i;
    while (i < n) {
      const c = s.charCodeAt(i) - 48;
      if ((c >>> 0) > 9) break;
      i++;
    }
    if (i === start) return false;
  }
  // RFC 3339 full-time requires an offset; a bare wall clock is not a time.
  if (i === n) return false;
  const hh = h1 * 10 + h2, mm = m1 * 10 + m2, ss = c1 * 10 + c2;
  const z = s.charCodeAt(i);
  let offMin = 0;
  if (z === 90 || z === 122) {
    if (i !== n - 1) return false;
  } else {
    if (z !== 43 && z !== 45) return false;
    if (n - i !== 6 || s.charCodeAt(i + 3) !== 58) return false;
    for (let k = 1; k <= 5; k++) {
      if (k === 3) continue;
      if ((s.charCodeAt(i + k) - 48 >>> 0) > 9) return false;
    }
    const oh = (s.charCodeAt(i + 1) - 48) * 10 + (s.charCodeAt(i + 2) - 48);
    const om = (s.charCodeAt(i + 4) - 48) * 10 + (s.charCodeAt(i + 5) - 48);
    if (oh > 23 || om > 59) return false;
    offMin = (z === 43 ? 1 : -1) * (oh * 60 + om);
  }
  // Second 60 exists only as the leap second, which is 23:59:60 in UTC. Any
  // other clock reading with :60 is not a time.
  if (ss === 60) {
    const utc = ((hh * 60 + mm - offMin) % 1440 + 1440) % 1440;
    if (utc !== 23 * 60 + 59) return false;
  }
  return true;
}

// Anything without a control character or whitespace.
// --- RFC 6901 JSON pointers -------------------------------------------------
// A pointer is empty or a run of "/"-prefixed tokens, and the only escape is
// "~" followed by 0 or 1. Everything else, including "#", is not a pointer:
// the fragment form belongs to a URI, not to this format.
function jsonPointer(s) {
  if (s === '') return true;
  if (s.charCodeAt(0) !== 47) return false; // '/'
  for (let i = 0; i < s.length; i++) {
    if (s.charCodeAt(i) !== 126) continue; // '~'
    const n = s.charCodeAt(i + 1);
    if (n !== 48 && n !== 49) return false; // '0' | '1'
  }
  return true;
}

// A relative pointer is a non-negative integer without leading zeros, then
// either "#" or a JSON pointer.
function relativeJsonPointer(s) {
  let i = 0;
  while (i < s.length) {
    const c = s.charCodeAt(i);
    if (c < 48 || c > 57) break;
    i++;
  }
  if (i === 0) return false;
  if (i > 1 && s.charCodeAt(0) === 48) return false; // leading zero
  const rest = s.slice(i);
  if (rest === '#') return true;
  return jsonPointer(rest);
}

// --- RFC 6570 URI templates -------------------------------------------------
// Everything outside braces must be a literal, and each "{...}" must hold one
// expression: an optional operator, then a comma-separated list of varspecs,
// each a possibly dotted name of varchars with an optional ":n" prefix length
// or "*" explode.
const URI_TEMPLATE_EXPR = /^(?:[+#./;?&=,!@|]?)(?:[A-Za-z0-9_]|%[0-9A-Fa-f]{2})+(?:\.(?:[A-Za-z0-9_]|%[0-9A-Fa-f]{2})+)*(?::[1-9][0-9]{0,3}|\*)?(?:,(?:[A-Za-z0-9_]|%[0-9A-Fa-f]{2})+(?:\.(?:[A-Za-z0-9_]|%[0-9A-Fa-f]{2})+)*(?::[1-9][0-9]{0,3}|\*)?)*$/;
function isHexCode (c) { return (c >= 48 && c <= 57) || (c >= 97 && c <= 102) || (c >= 65 && c <= 70); }
function uriTemplate(s) {
  let i = 0;
  while (i < s.length) {
    const c = s.charCodeAt(i);
    if (c === 125) return false; // '}' with no opening brace
    // A literal excludes the controls, the space and DEL, and a "%" in it
    // introduces two hex digits.
    if (c !== 123 && (c <= 32 || c === 127)) return false;
    if (c === 37) {
      const h1 = s.charCodeAt(i + 1), h2 = s.charCodeAt(i + 2);
      if (!(h1 <= 127) || !(h2 <= 127) || !isHexCode(h1) || !isHexCode(h2)) return false;
      i += 3; continue;
    }
    if (c !== 123) { i++; continue; } // not '{'
    const end = s.indexOf('}', i + 1);
    if (end === -1) return false;
    const expr = s.slice(i + 1, end);
    if (expr === '' || expr.indexOf('{') !== -1) return false;
    if (!URI_TEMPLATE_EXPR.test(expr)) return false;
    i = end + 1;
  }
  return true;
}
// The same table treatment the rest of this file uses for character classes, and
// no slicing: the two halves are read in place by offset. The version that split
// the string at the '@' and tested each local character against a chain of ten
// comparisons cost 3.2x the hostname check it contains, and that one function was
// the only measured place ata validated slower than the default validator.
// The table: printable ASCII but the specials of RFC 5322 (atext and the dot).
const EMAIL_LOCAL = new Uint8Array(128).fill(1, 33, 127);
for (const c of '"(),:;<>@[\\]') EMAIL_LOCAL[c.charCodeAt(0)] = 0;

// One forward pass over the string. '@' is not a local-part character, so in an
// unquoted address the first one is the separator, and the local part can be
// checked on the way to finding it. The version that called lastIndexOf first
// read the string backwards before reading it forwards twice.
function email(s) {
  const n = s.length;
  if (n < 3) return false;
  let at;
  if (s.charCodeAt(0) === 34) {
    // A quoted local part may contain '@', so it needs the last one. Rare enough
    // to keep the extra scan rather than complicate the common path.
    at = s.lastIndexOf('@');
    if (at < 2 || at === n - 1 || at > 64) return false;
    if (s.charCodeAt(at - 1) !== 34) return false;
    // Inside the quotes: printable ASCII other than the quote and the
    // backslash, or a backslash followed by one printable ASCII character
    // (RFC 5321 quoted-pairSMTP); "\©" is not a quoted pair.
    for (let i = 1; i < at - 1; i++) {
      const c = s.charCodeAt(i);
      if (c === 92) { const q = s.charCodeAt(i + 1); if (q < 32 || q > 126 || i + 1 >= at - 1) return false; i++; continue; }
      if (c < 32 || c > 126 || c === 34) return false;
    }
  } else {
    if (s.charCodeAt(0) === 46) return false; // a leading dot is not a mailbox
    at = -1;
    let afterDot = false;
    // An "@" past the 65th character is refused below either way, so the
    // local part is read no further than that.
    const lim = n < 65 ? n : 65;
    for (let i = 0; i < lim; i++) {
      const c = s.charCodeAt(i);
      if (c === 64) { at = i; break; }
      if (c > 127 || EMAIL_LOCAL[c] === 0) return false;
      if (c === 46) {
        if (afterDot) return false; // a doubled dot is not one either
        afterDot = true;
      } else {
        afterDot = false;
      }
    }
    if (at <= 0 || at === n - 1 || at > 64) return false;
    if (s.charCodeAt(at - 1) === 46) return false;
  }
  if (s.charCodeAt(at + 1) === 91) { // '['
    if (s.charCodeAt(n - 1) !== 93 || n - at - 1 <= 2) return false;
    // IPv6 literals are tagged, in any case; anything else in brackets is an
    // IPv4 address. `| 32` lowers an ASCII letter and leaves "6" and ":".
    if ((s.charCodeAt(at + 2) | 32) === 105 && (s.charCodeAt(at + 3) | 32) === 112 && (s.charCodeAt(at + 4) | 32) === 118 && s.charCodeAt(at + 5) === 54 && s.charCodeAt(at + 6) === 58) return ipv6(s.slice(at + 7, n - 1));
    return ipv4(s.slice(at + 2, n - 1));
  }
  return hostname(s, at + 1, n);
}

// `url`: the WHATWG URL Standard's answer, a string the platform parses with no
// base. JSON Schema defines no such format, so it is held to the platform and
// not to RFC 3986, which is `uri`. The two expressions accept only: http or
// https, then a host that ends in a label of letters (so it is no IPv4
// address) and holds no "xn--" label, then the end or a "/", "?" or "#", after
// which the parser refuses nothing. The first reads the plain host; the second
// takes digits, single hyphens and a port of up to four digits as well. What
// neither accepts goes to the parser. tests/test_url_format.js holds both to it.
const URL_PLAIN = /^https?:\/\/[a-z]+(?:\.[a-z]+)*(?:[/?#]|$)/;
const URL_HOST = /^https?:\/\/(?:[a-z\d]+(?:-[a-z\d]+)*\.)*[a-z]+(?::\d{1,4})?(?:[/?#]|$)/;
function url (s) {
  if (URL_PLAIN.test(s) || URL_HOST.test(s)) return true;
  if (!s.includes(':')) return false;
  // A false from URL.canParse is asked again of the constructor: Node 20 and
  // 22 answer false for a URL with Latin-1 letters (https://münchen.de/ü)
  // once the call is optimised, about 2,400 to 3,000 calls in, where the
  // constructor parses it. Only a rejection pays for the second question.
  if (URL.canParse && URL.canParse(s)) return true;
  try { return !!new URL(s); } catch { return false; }
}

// RFC 3339 appendix A duration. The units form a chain rather than a set: a
// year may be followed by a month and a month by a day, and the same on the
// time side, so "P1Y2D" and "PT1H2S" are not durations. Weeks stand alone and
// no unit takes a fraction.
const DURATION_RE = /^P(?:\d+W|(?:\d+Y(?:\d+M(?:\d+D)?)?|\d+M(?:\d+D)?|\d+D)(?:T(?:\d+H(?:\d+M(?:\d+S)?)?|\d+M(?:\d+S)?|\d+S))?|T(?:\d+H(?:\d+M(?:\d+S)?)?|\d+M(?:\d+S)?|\d+S))$/;
function duration (s) { return DURATION_RE.test(s); }

// The built-in format checks by name, built on first use. The interpreted
// engine and the tier-0 verdict (lib/tier0.js) read the same table, so the two
// cannot answer differently for a format.
let _checks = null;
function formatChecks () {
  return _checks || (_checks = {
    email,
    date,
    'date-time': dateTime,
    time,
    duration,
    uuid,
    uri,
    url,
    'uri-reference': uriReference,
    ipv4,
    ipv6,
    hostname,
    regex: (s) => { try { new RegExp(s, 'u'); return true; } catch { return false; } },
    'json-pointer': jsonPointer,
    'relative-json-pointer': relativeJsonPointer,
    'uri-template': uriTemplate,
    iri,
    'iri-reference': iriReference,
    'idn-email': idnEmail,
    'idn-hostname': idnHostname,
  });
}

// A format's check for the interpreted engine and tier 0: the caller's own,
// else the built-in one, own properties only. v1 `time` takes no leap second;
// where time() passes, a 6 at index 6 is second 60.
function formatFor (f, userFormats, v1) {
  const own = Object.prototype.hasOwnProperty;
  const table = formatChecks();
  return typeof f !== 'string' ? null
    : userFormats && own.call(userFormats, f) && typeof userFormats[f] === 'function' ? userFormats[f]
    : v1 && f === 'time' ? (s) => time(s) && s[6] !== '6'
    : own.call(table, f) && typeof table[f] === 'function' ? table[f] : null;
}

module.exports = { formatChecks, formatFor, url, URL_PLAIN, URL_HOST, IPV4, DURATION_RE, IPV6_FULL, ipv4Range, URI_FAST, date, ipv4, dateTime, ipv6, hostname, uri, uriReference, uriWalk: _uriWalk, uuid, time, noReserved, jsonPointer, relativeJsonPointer, uriTemplate, email, duration, iri, iriReference, idnEmail, idnHostname, URI_TEMPLATE_EXPR };
