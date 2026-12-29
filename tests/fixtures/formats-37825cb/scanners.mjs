// The email, ipv4, ipv6, hostname (as the email check reads it) and uri-family
// scanners of lib/formats.js and lib/uri-core.js as they were at 37825cb, cut
// from their generated ES module copies, for tests/test_formats_reference.js.
// Do not edit: this is the reference the current checks are held to.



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


const IPV4 = /^(?:(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.){3}(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)$/;
function ipv4 (s) {
  return IPV4.test(s);
}


function isDigit (c) { return c >= 48 && c <= 57; }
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
const IPV6_FULL = /^(?:[0-9A-Fa-f]{1,4}:){7}[0-9A-Fa-f]{1,4}$/;
function ipv6 (s) {
  const n = s.length;
  if (n >= 15 && IPV6_FULL.test(s)) return true;
  if (n < 2 || n > 45) return false;
  let end = n;
  let groups = 0;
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


const URI_FAST = /^[A-Za-z][A-Za-z0-9+.\-]*:(?:\/\/[!$&-.0-9;=A-Z_a-z~]*(?::[0-9]*)?(?:[\/?][!$&-;=?-Z_a-z~]*)?|(?!\/\/)[!$&-;=?-Z_a-z~]*)(?:#[!$&-;=?-Z_a-z~]*)?$/;


function __ataUri (ip6) {
  const C = new Uint8Array(128);
  for (let i = 48; i < 58; i++) C[i] = 3;
  for (let i = 65; i < 91; i++) C[i] = 3;
  for (let i = 97; i < 123; i++) C[i] = 3;
  C[43] = 3; C[45] = 3; C[46] = 3;
  C[95] = 1; C[126] = 1;
  C[33] = 1; C[36] = 1; C[38] = 1; C[39] = 1; C[40] = 1; C[41] = 1; C[42] = 1; C[44] = 1; C[59] = 1; C[61] = 1;
  const H = new Uint8Array(128);
  for (let i = 48; i < 58; i++) H[i] = 1;
  for (let i = 65; i < 71; i++) H[i] = 1;
  for (let i = 97; i < 103; i++) H[i] = 1;
  function pct (s, i) {
    const a = s.charCodeAt(i + 1), b = s.charCodeAt(i + 2);
    return a < 128 && b < 128 && H[a] === 1 && H[b] === 1;
  }
  const P = new Uint8Array(128);
  for (let i = 0; i < 128; i++) P[i] = C[i] & 1;
  P[58] = 1; P[64] = 1; P[47] = 1;
  const Q = new Uint8Array(P);
  Q[63] = 1;
  const S = new Uint8Array(P);
  S[58] = 0;
  function literal (s, from, to) {
    if (from >= to) return false;
    const f = s.charCodeAt(from);
    if (f === 118 || f === 86) {
      let i = from + 1, h = 0;
      for (; i < to; i++) { const c = s.charCodeAt(i); if (c < 128 && H[c] === 1) h++; else break; }
      if (h === 0 || s.charCodeAt(i) !== 46 || i + 1 >= to) return false;
      for (i++; i < to; i++) { const c = s.charCodeAt(i); if (!(c < 128 && ((C[c] & 1) === 1 || c === 58))) return false; }
      return true;
    }
    let z = -1;
    for (let i = from; i < to; i++) if (s.charCodeAt(i) === 37) { z = i; break; }
    if (z === -1) return ip6(s.slice(from, to));
    if (s.charCodeAt(z + 1) !== 50 || s.charCodeAt(z + 2) !== 53 || z + 3 >= to) return false;
    for (let i = z + 3; i < to; i++) {
      const c = s.charCodeAt(i);
      if (c === 37) { if (!pct(s, i)) return false; i += 2; continue; }
      if (!(c < 128 && (C[c] & 1) === 1)) return false;
    }
    return ip6(s.slice(from, z));
  }
  return function (s, mode) {
    const n = s.length;
    const wide = (mode & 2) !== 0;
    if ((mode & 1) === 0 && !(s.charCodeAt(0) === 47 && s.charCodeAt(1) === 47)) {
      let k = 0;
      for (; k < n; k++) { const c = s.charCodeAt(k); if (c > 127 || S[c] === 0) break; }
      if (k === n) return true;
    }
    let i = 0, c = s.charCodeAt(0), scheme = false;
    if ((c >= 65 && c <= 90) || (c >= 97 && c <= 122)) {
      let j = 1;
      while (j < n) { c = s.charCodeAt(j); if (c === 58 || c > 127 || (C[c] & 2) === 0) break; j++; }
      if (j < n && c === 58) { scheme = true; i = j + 1; }
    }
    if (!scheme && (mode & 1) !== 0) return false;
    let auth = false;
    if (s.charCodeAt(i) === 47 && s.charCodeAt(i + 1) === 47) {
      auth = true;
      const st = i + 2;
      let end = n, at = -1, br = false, brAt = false, colon = -1;
      for (let k = st; k < n; k++) {
        c = s.charCodeAt(k);
        if (c === 47 || c === 63 || c === 35) { end = k; break; }
        if (c < 128) {
          if ((C[c] & 1) === 1) continue;
          if (c === 37) { if (!pct(s, k)) return false; k += 2; continue; }
          if (c === 58) { if (colon === -1) colon = k; continue; }
          if (c === 64) { if (at !== -1) return false; at = k; brAt = br; colon = -1; continue; }
          if (c === 91 || c === 93) { br = true; continue; }
          return false;
        }
        if (!wide) return false;
      }
      if (brAt) return false;
      const hs = at === -1 ? st : at + 1;
      if (s.charCodeAt(hs) === 91) {
        let close = -1;
        for (let k = hs + 1; k < end; k++) if (s.charCodeAt(k) === 93) { close = k; break; }
        if (close === -1 || !literal(s, hs + 1, close)) return false;
        if (close + 1 < end) {
          if (s.charCodeAt(close + 1) !== 58) return false;
          for (let k = close + 2; k < end; k++) { c = s.charCodeAt(k); if (c < 48 || c > 57) return false; }
        }
      } else {
        if (br) return false;
        if (colon !== -1) for (let k = colon + 1; k < end; k++) { c = s.charCodeAt(k); if (c < 48 || c > 57) return false; }
      }
      i = end;
    }
    if (!scheme && !auth && s.charCodeAt(i) !== 47) {
      for (; i < n; i++) {
        c = s.charCodeAt(i);
        if (c === 47 || c === 63 || c === 35) break;
        if (c === 58) return false;
        if (c === 37) { if (!pct(s, i)) return false; i += 2; continue; }
        if (c < 128 ? P[c] === 0 : !wide) return false;
      }
    }
    for (; i < n; i++) {
      c = s.charCodeAt(i);
      if (c < 128 ? P[c] === 0 : !wide) {
        if (c === 63 || c === 35) break;
        if (c === 37) { const a = s.charCodeAt(i + 1), b = s.charCodeAt(i + 2); if (!(a < 128 && b < 128 && H[a] === 1 && H[b] === 1)) return false; i += 2; continue; }
        return false;
      }
    }
    if (i >= n) return true;
    if (c === 63) {
      for (i++; i < n; i++) {
        c = s.charCodeAt(i);
        if (c < 128 ? Q[c] === 0 : !wide) {
          if (c === 35) break;
          if (c === 37) { if (!pct(s, i)) return false; i += 2; continue; }
          return false;
        }
      }
      if (i >= n) return true;
    }
    for (i++; i < n; i++) {
      c = s.charCodeAt(i);
      if (c < 128 ? Q[c] === 0 : !wide) {
        if (c === 37) { if (!pct(s, i)) return false; i += 2; continue; }
        return false;
      }
    }
    return true;
  };
}



const EMAIL_LOCAL = new Uint8Array(128);
for (let i = 48; i <= 57; i++) EMAIL_LOCAL[i] = 1; // digits
for (let i = 97; i <= 122; i++) EMAIL_LOCAL[i] = 1; // a-z
for (let i = 65; i <= 90; i++) EMAIL_LOCAL[i] = 1; // A-Z
for (let i = 35; i <= 39; i++) EMAIL_LOCAL[i] = 1; // # $ % & '
for (let i = 94; i <= 96; i++) EMAIL_LOCAL[i] = 1; // ^ _ `
for (let i = 123; i <= 126; i++) EMAIL_LOCAL[i] = 1; // { | } ~
for (const c of [46, 33, 42, 43, 45, 47, 61, 63]) EMAIL_LOCAL[c] = 1; // . ! * + - / = ?
function email(s) {
  const n = s.length;
  if (n < 3) return false;
  let at;
  if (s.charCodeAt(0) === 34) {
    at = s.lastIndexOf('@');
    if (at < 2 || at === n - 1 || at > 64) return false;
    if (s.charCodeAt(at - 1) !== 34) return false;
    for (let i = 1; i < at - 1; i++) {
      const c = s.charCodeAt(i);
      if (c === 92) { const q = s.charCodeAt(i + 1); if (q < 32 || q > 126 || i + 1 >= at - 1) return false; i++; continue; }
      if (c < 32 || c > 126 || c === 34) return false;
    }
  } else {
    if (s.charCodeAt(0) === 46) return false; // a leading dot is not a mailbox
    at = -1;
    let afterDot = false;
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
    if ((s.charCodeAt(at + 2) | 32) === 105 && (s.charCodeAt(at + 3) | 32) === 112 && (s.charCodeAt(at + 4) | 32) === 118 && s.charCodeAt(at + 5) === 54 && s.charCodeAt(at + 6) === 58) return ipv6(s.slice(at + 7, n - 1));
    return ipv4(s.slice(at + 2, n - 1));
  }
  return hostname(s, at + 1, n);
}

function idna () { throw new Error('the reference reads no IDNA: the email check passes a range') }
const _uriWalk = __ataUri(ipv6);
function uri (s) { return URI_FAST.test(s) || _uriWalk(s, 1); }
function uriReference (s) { return _uriWalk(s, 0); }
function iri (s) { return URI_FAST.test(s) || _uriWalk(s, 3); }
function iriReference (s) { return _uriWalk(s, 2); }
export { email, hostname, ipv4, ipv6, uri, uriReference, iri, iriReference };
