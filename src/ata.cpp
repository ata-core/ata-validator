#include "ata.h"

// mimalloc: faster new/delete for small allocations.
//
// ATA_NO_MIMALLOC opts out. A toolchain can ship the headers while providing
// its own operator new/delete over the same allocator, and including this one
// on top of that is a duplicate-symbol link error rather than a speedup.
// Emscripten with -sMALLOC=mimalloc is the case that prompted the flag.
#if !defined(ATA_NO_MIMALLOC) && __has_include(<mimalloc-new-delete.h>)
#include <mimalloc-new-delete.h>
#endif

#include <algorithm>
#include <atomic>
#include <bit>
#include <charconv>
#include <cmath>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#ifndef ATA_NO_RE2
#include <re2/re2.h>

// RE2 logs every unparseable pattern to stderr by default. A pattern outside
// RE2's subset (lookahead, backreferences) is an expected input here, not a
// fault: construction is probed, ok() is checked, and the JavaScript engines
// answer for the pattern instead. Handled cases should not print.
static const re2::RE2::Options& ata_quiet_re2_options() {
  static const re2::RE2::Options opts = [] {
    re2::RE2::Options o;
    o.set_log_errors(false);
    return o;
  }();
  return opts;
}
#endif
#include <set>
#include <unordered_map>

#ifdef _WIN32
#include <windows.h>
#include <sysinfoapi.h>
#else
#include <unistd.h>
#endif

// MSVC implementation by Pavel P (https://gist.github.com/pps83/3210a2f980fd02bb2ba2e5a1fc4a2ef0)
#if defined(_MSC_VER) && !defined(__clang__)
#include <intrin.h>
#ifndef __builtin_popcount
#define __builtin_popcount __popcnt
#endif
#endif // defined(_MSC_VER) && !defined(__clang__)

#include "simdjson.h"

#if defined(__aarch64__) || defined(_M_ARM64)
#include <arm_neon.h>
#define ATA_SCAN_NEON 1
#elif defined(__SSE2__) || defined(_M_X64)
#include <emmintrin.h>
#define ATA_SCAN_SSE2 1
#endif

// --- Fast format validators (no std::regex) ---

static bool is_digit(char c) { return c >= '0' && c <= '9'; }
static bool is_alpha(char c) {
  return (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z');
}
static bool is_alnum(char c) { return is_alpha(c) || is_digit(c); }
static bool is_hex(char c) {
  return is_digit(c) || (c >= 'a' && c <= 'f') || (c >= 'A' && c <= 'F');
}

// Character tables for the format checks, built at compile time.
struct fmt_tables {
  uint8_t C[256] = {}, H[256] = {}, P[256] = {}, Q[256] = {}, E[256] = {};
  constexpr fmt_tables() {
    for (int i = 48; i < 58; ++i) C[i] = 3;
    for (int i = 65; i < 91; ++i) C[i] = 3;
    for (int i = 97; i < 123; ++i) C[i] = 3;
    C[43] = 3; C[45] = 3; C[46] = 3; C[95] = 1; C[126] = 1;
    C[33] = 1; C[36] = 1; C[38] = 1; C[39] = 1; C[40] = 1; C[41] = 1; C[42] = 1; C[44] = 1; C[59] = 1; C[61] = 1;
    for (int i = 48; i < 58; ++i) H[i] = 1;
    for (int i = 65; i < 71; ++i) H[i] = 1;
    for (int i = 97; i < 103; ++i) H[i] = 1;
    for (int i = 0; i < 128; ++i) P[i] = C[i] & 1;
    P[58] = 1; P[64] = 1; P[47] = 1;
    for (int i = 0; i < 128; ++i) Q[i] = P[i];
    Q[63] = 1;
    for (int i = 48; i <= 57; ++i) E[i] = 1;
    for (int i = 97; i <= 122; ++i) E[i] = 1;
    for (int i = 65; i <= 90; ++i) E[i] = 1;
    for (int i = 35; i <= 39; ++i) E[i] = 1;
    for (int i = 94; i <= 96; ++i) E[i] = 1;
    for (int i = 123; i <= 126; ++i) E[i] = 1;
    E[46] = 1; E[33] = 1; E[42] = 1; E[43] = 1; E[45] = 1; E[47] = 1; E[61] = 1; E[63] = 1;
  }
};
static constexpr fmt_tables FT{};

// The checks below follow lib/formats.js rule for rule, so the buffer path
// answers as validate() does; tests/test_native_formats.js holds the two to
// the same answers on the official suite's strings and mutations of them.
// They were looser: a date of 2020-02-30, an address with a doubled dot or a
// bad domain, a URI with a non-ASCII host, an IPv4 octet with a leading zero.
static int days_in_month(int y, int m) {
  if (m == 2) return ((y % 4 == 0 && y % 100 != 0) || y % 400 == 0) ? 29 : 28;
  return (m == 4 || m == 6 || m == 9 || m == 11) ? 30 : 31;
}

static bool fast_check_date(std::string_view s) {
  if (s.size() != 10) return false;
  for (int i = 0; i < 10; ++i) {
    if (i == 4 || i == 7) { if (s[i] != '-') return false; }
    else if (!is_digit(s[i])) return false;
  }
  int y = (s[0] - '0') * 1000 + (s[1] - '0') * 100 + (s[2] - '0') * 10 + (s[3] - '0');
  int m = (s[5] - '0') * 10 + (s[6] - '0');
  int d = (s[8] - '0') * 10 + (s[9] - '0');
  if (m < 1 || m > 12 || d < 1) return false;
  return d <= days_in_month(y, m);
}

static bool fast_check_time(std::string_view s) {
  // HH:MM:SS[.frac][Z|+HH:MM]
  if (s.size() < 8) return false;
  if (!is_digit(s[0]) || !is_digit(s[1]) || s[2] != ':' ||
      !is_digit(s[3]) || !is_digit(s[4]) || s[5] != ':' ||
      !is_digit(s[6]) || !is_digit(s[7]))
    return false;
  return true;
}

static bool fast_check_datetime(std::string_view s) {
  if (s.size() < 19) return false;
  if (!fast_check_date(s.substr(0, 10))) return false;
  if (s[10] != 'T' && s[10] != 't' && s[10] != ' ') return false;
  return fast_check_time(s.substr(11));
}

static bool fast_check_ipv4(std::string_view s) {
  const size_t n = s.size();
  if (n < 7 || n > 15) return false;
  int octets = 0, value = 0, digits = 0;
  for (size_t i = 0; i <= n; ++i) {
    char c = i < n ? s[i] : '.';
    if (c == '.') {
      if (digits == 0 || value > 255) return false;
      ++octets; value = 0; digits = 0;
      if (octets > 4) return false;
    } else if (is_digit(c)) {
      if (digits == 1 && value == 0) return false;  // a leading zero
      value = value * 10 + (c - '0');
      if (++digits > 3) return false;
    } else {
      return false;
    }
  }
  return octets == 4;
}

// RFC 4291: up to eight groups of one to four hex digits, at most one "::"
// standing in for the zero groups, an optional dotted IPv4 tail counting as
// two groups. The same rules as lib/formats.js, which the test holds it to;
// the check it replaces accepted any string with a colon in it.
static bool fast_check_ipv6(std::string_view s) {
  const size_t n = s.size();
  if (n < 2 || n > 45) return false;
  size_t end = n;
  int groups = 0;
  size_t dot = s.find('.');
  if (dot != std::string_view::npos) {
    size_t last_colon = s.rfind(':', dot);
    if (last_colon == std::string_view::npos) return false;
    if (!fast_check_ipv4(s.substr(last_colon + 1))) return false;
    end = last_colon + 1;  // keep the colon: the group scan ends on it
    groups = 2;
  }
  bool compressed = false;
  int digits = 0;
  size_t i = 0;
  if (s[0] == ':' && s[1] != ':') return false;
  while (i < end) {
    char c = s[i];
    if (c == ':') {
      if (digits > 0) { groups++; digits = 0; }
      if (i + 1 < n && s[i + 1] == ':') {
        if (compressed) return false;
        compressed = true;
        i += 2;
        if (i < n && s[i] == ':') return false;
        continue;
      }
      i++;
      if (i == end && end == n) return false;
      continue;
    }
    if (is_digit(c) || (c >= 'a' && c <= 'f') || (c >= 'A' && c <= 'F')) {
      if (++digits > 4) return false;
      i++;
      continue;
    }
    return false;
  }
  if (digits > 0) groups++;
  if (groups > 8) return false;
  return compressed ? groups < 8 : groups == 8;
}

// lib/uri-core.js's walk with mode 1 (a scheme is required, nothing past
// ASCII). Out-of-range reads give 256, which no table admits, as the JS
// side's NaN does not either.
static bool fast_check_uri(std::string_view s) {
  const fmt_tables& t = FT;
  const size_t n = s.size();
  auto at = [&](size_t i) -> int { return i < n ? static_cast<unsigned char>(s[i]) : 256; };
  auto pct = [&](size_t i) { int a = at(i + 1), b = at(i + 2); return a < 128 && b < 128 && t.H[a] && t.H[b]; };
  auto literal = [&](size_t from, size_t to) -> bool {
    if (from >= to) return false;
    int f = at(from);
    if (f == 'v' || f == 'V') {
      size_t i = from + 1; int h = 0;
      for (; i < to; ++i) { int c = at(i); if (c < 128 && t.H[c]) ++h; else break; }
      if (h == 0 || at(i) != '.' || i + 1 >= to) return false;
      for (++i; i < to; ++i) { int c = at(i); if (!(c < 128 && ((t.C[c] & 1) || c == ':'))) return false; }
      return true;
    }
    size_t z = to;
    for (size_t i = from; i < to; ++i) if (at(i) == '%') { z = i; break; }
    if (z == to) return fast_check_ipv6(s.substr(from, to - from));
    if (at(z + 1) != '2' || at(z + 2) != '5' || z + 3 >= to) return false;
    for (size_t i = z + 3; i < to; ++i) {
      int c = at(i);
      if (c == '%') { if (!pct(i)) return false; i += 2; continue; }
      if (!(c < 128 && (t.C[c] & 1))) return false;
    }
    return fast_check_ipv6(s.substr(from, z - from));
  };
  size_t i = 0;
  int c = at(0);
  bool scheme = false;
  if ((c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z')) {
    size_t j = 1;
    while (j < n) { c = at(j); if (c == ':' || c > 127 || (t.C[c] & 2) == 0) break; ++j; }
    if (j < n && c == ':') { scheme = true; i = j + 1; }
  }
  if (!scheme) return false;
  if (at(i) == '/' && at(i + 1) == '/') {
    const size_t st = i + 2;
    size_t end = n; long atpos = -1, colon = -1; bool br = false, brAt = false;
    for (size_t k = st; k < n; ++k) {
      c = at(k);
      if (c == '/' || c == '?' || c == '#') { end = k; break; }
      if (c < 128) {
        if (t.C[c] & 1) continue;
        if (c == '%') { if (!pct(k)) return false; k += 2; continue; }
        if (c == ':') { if (colon == -1) colon = (long)k; continue; }
        if (c == '@') { if (atpos != -1) return false; atpos = (long)k; brAt = br; colon = -1; continue; }
        if (c == '[' || c == ']') { br = true; continue; }
        return false;
      }
      return false;  // not wide: nothing past ASCII
    }
    if (brAt) return false;
    size_t hs = atpos == -1 ? st : (size_t)atpos + 1;
    if (at(hs) == '[') {
      size_t close = end;
      for (size_t k = hs + 1; k < end; ++k) if (at(k) == ']') { close = k; break; }
      if (close == end || !literal(hs + 1, close)) return false;
      if (close + 1 < end) {
        if (at(close + 1) != ':') return false;
        for (size_t k = close + 2; k < end; ++k) { c = at(k); if (c < '0' || c > '9') return false; }
      }
    } else {
      if (br) return false;
      if (colon != -1) for (size_t k = (size_t)colon + 1; k < end; ++k) { c = at(k); if (c < '0' || c > '9') return false; }
    }
    i = end;
  }
  for (; i < n; ++i) {
    c = at(i);
    if (c < 128 ? t.P[c] == 0 : true) {
      if (c == '?' || c == '#') break;
      if (c == '%') { if (!pct(i)) return false; i += 2; continue; }
      return false;
    }
  }
  if (i >= n) return true;
  if (c == '?') {
    for (++i; i < n; ++i) {
      c = at(i);
      if (c < 128 ? t.Q[c] == 0 : true) {
        if (c == '#') break;
        if (c == '%') { if (!pct(i)) return false; i += 2; continue; }
        return false;
      }
    }
    if (i >= n) return true;
  }
  for (++i; i < n; ++i) {
    c = at(i);
    if (c < 128 ? t.Q[c] == 0 : true) {
      if (c == '%') { if (!pct(i)) return false; i += 2; continue; }
      return false;
    }
  }
  return true;
}

static bool fast_check_uuid(std::string_view s) {
  // 8-4-4-4-12
  if (s.size() != 36) return false;
  for (size_t i = 0; i < 36; ++i) {
    if (i == 8 || i == 13 || i == 18 || i == 23) {
      if (s[i] != '-') return false;
    } else {
      if (!is_hex(s[i])) return false;
    }
  }
  return true;
}

static bool fast_check_hostname(std::string_view s) {
  if (s.empty() || s.size() > 253) return false;
  size_t label = 0;
  char prev = '.';  // so a leading hyphen is refused like a leading dot
  for (char c : s) {
    if (c == '.') {
      if (label == 0 || prev == '-') return false;
      label = 0; prev = c; continue;
    }
    if (!is_alnum(c) && c != '-') return false;
    if (c == '-' && prev == '.') return false;
    if (++label > 63) return false;
    prev = c;
  }
  return label != 0 && prev != '-';
}

static bool fast_check_email(std::string_view s) {
  const uint8_t* L = FT.E;
  const size_t n = s.size();
  if (n < 3) return false;
  size_t at;
  if (s[0] == '"') {
    size_t p = s.rfind('@');
    if (p == std::string_view::npos || p < 2 || p == n - 1 || p > 64) return false;
    at = p;
    if (s[at - 1] != '"') return false;
    for (size_t i = 1; i < at - 1; ++i) {
      unsigned char c = static_cast<unsigned char>(s[i]);
      if (c == '\\') {
        unsigned char q = i + 1 < n ? static_cast<unsigned char>(s[i + 1]) : 0;
        if (q < 32 || q > 126 || i + 1 >= at - 1) return false;
        ++i; continue;
      }
      if (c < 32 || c > 126 || c == '"') return false;
    }
  } else {
    if (s[0] == '.') return false;
    long p = -1;
    bool after_dot = false;
    for (size_t i = 0; i < n; ++i) {
      unsigned char c = static_cast<unsigned char>(s[i]);
      if (c == '@') { p = (long)i; break; }
      if (c > 127 || L[c] == 0) return false;
      if (c == '.') { if (after_dot) return false; after_dot = true; }
      else after_dot = false;
    }
    if (p <= 0 || (size_t)p == n - 1 || p > 64) return false;
    at = (size_t)p;
    if (s[at - 1] == '.') return false;
  }
  if (s[at + 1] == '[') {
    if (s[n - 1] != ']' || n - at - 1 <= 2) return false;
    if (n > at + 6 && (s[at + 2] | 32) == 'i' && (s[at + 3] | 32) == 'p' && (s[at + 4] | 32) == 'v' &&
        s[at + 5] == '6' && s[at + 6] == ':')
      return fast_check_ipv6(s.substr(at + 7, n - 1 - (at + 7)));
    return fast_check_ipv4(s.substr(at + 2, n - 1 - (at + 2)));
  }
  return fast_check_hostname(s.substr(at + 1));
}

// Check format by pre-resolved numeric ID — no string comparisons.
static bool check_format_by_id(std::string_view sv, uint8_t fid) {
  switch (fid) {
    case 0: return fast_check_email(sv);
    case 1: return fast_check_date(sv);
    case 2: return fast_check_datetime(sv);
    case 3: return fast_check_time(sv);
    case 4: return fast_check_ipv4(sv);
    case 5: return fast_check_ipv6(sv);
    case 6: return fast_check_uri(sv);
    case 7: return fast_check_uuid(sv);
    case 8: return fast_check_hostname(sv);
    default: return true;  // unknown formats pass
  }
}

namespace ata {

using namespace simdjson;

// For a get() whose type was checked just before: the call cannot fail, and
// GCC does not accept a (void) cast as using a warn_unused_result value.
static inline void type_checked(simdjson::error_code) {}

// Numbers as JSON.parse reads them, which is what validate() sees: every JSON
// number is a double, big integers included, and an integer is a number with
// no fractional part however it is written, so "1.0" and "1e2" are integers.
// simdjson reports the written form instead (DOUBLE, or BIGINT past 64 bits),
// and taking that for the JSON Schema type rejected `{"id": 1.0}` against
// `type: "integer"` on the text paths while validate() accepted it.
static bool is_number_type(dom::element_type t) {
  return t == dom::element_type::INT64 || t == dom::element_type::UINT64 ||
         t == dom::element_type::DOUBLE || t == dom::element_type::BIGINT;
}

static double to_double(dom::element el) {
  switch (el.type()) {
    case dom::element_type::DOUBLE: { double v = 0; type_checked(el.get(v)); return v; }
    case dom::element_type::INT64:  { int64_t v = 0; type_checked(el.get(v)); return static_cast<double>(v); }
    case dom::element_type::UINT64: { uint64_t v = 0; type_checked(el.get(v)); return static_cast<double>(v); }
    case dom::element_type::BIGINT: {
      std::string_view digits;
      if (el.get_bigint().get(digits) != SUCCESS) return 0;
      return std::strtod(std::string(digits).c_str(), nullptr);
    }
    default: return 0;
  }
}

static bool is_integral(double d) { return std::isfinite(d) && std::floor(d) == d; }

static bool is_integer_value(dom::element el) {
  switch (el.type()) {
    case dom::element_type::INT64:
    case dom::element_type::UINT64:
    // Digits past the largest double are Infinity to JSON.parse, which is
    // not an integer and not a number of any type (value_type_mask).
    case dom::element_type::BIGINT: return std::isfinite(to_double(el));
    case dom::element_type::DOUBLE: return is_integral(to_double(el));
    default: return false;
  }
}

// multipleOf as validate() decides it (lib/multiple-of.js): the value is a
// multiple when dividing by the keyword's value gives a whole number, decided
// exactly on the two numbers' shortest round-trip decimals and not on a
// floating point quotient. Two safe integers use the integer remainder. A
// value that is not finite, or a divisor of 0, is not a multiple. The old test
// (a quotient within 1e-9 of a whole number) accepted 1e20 for 3 and
// 0.30000000000000004 for 0.1 and rejected 1e308 for 0.5, whose quotient
// overflows to infinity.
//
// A double is written with std::to_chars in scientific form, which gives at
// most 17 significant digits as `d.ddde+XX` (or `de+XX`), so the digits fit a
// uint64_t, and so does `rem * 10` below, because rem < the divisor's digits.
// Without the format argument a large integer can be written in fixed notation
// with up to 20 digits, and the accumulator would wrap.
static bool parse_decimal_double(double v, uint64_t& digits, int& exp10) {
  char buf[40];
  auto res = std::to_chars(buf, buf + sizeof(buf), std::abs(v), std::chars_format::scientific);
  if (res.ec != std::errc{}) return false;
  const char* p = buf;
  const char* end = res.ptr;
  uint64_t d = 0;
  int frac = 0;
  bool seen_dot = false;
  for (; p < end && *p != 'e'; p++) {
    if (*p == '.') { seen_dot = true; continue; }
    d = d * 10 + static_cast<uint64_t>(*p - '0');
    if (seen_dot) frac++;
  }
  int e = 0;
  if (p < end && *p == 'e') {
    p++;
    bool neg = false;
    if (p < end && (*p == '+' || *p == '-')) { neg = (*p == '-'); p++; }
    for (; p < end; p++) e = e * 10 + (*p - '0');
    if (neg) e = -e;
  }
  digits = d;
  exp10 = e - frac;
  return true;
}

static bool multiple_of_ok(double d, double m) {
  if (!std::isfinite(d) || !std::isfinite(m) || m == 0.0) return false;
  constexpr double kMaxSafe = 9007199254740991.0;
  if (std::abs(d) <= kMaxSafe && std::abs(m) <= kMaxSafe && std::floor(d) == d && std::floor(m) == m) {
    return static_cast<int64_t>(d) % static_cast<int64_t>(m) == 0;
  }
  uint64_t da = 0, db = 0;
  int ea = 0, eb = 0;
  if (!parse_decimal_double(d, da, ea) || !parse_decimal_double(m, db, eb) || db == 0) return false;
  if (da == 0) return true;
  if (ea >= eb) {
    // da * 10^(ea - eb) must be divisible by db.
    uint64_t rem = da % db;
    for (int i = ea - eb; i > 0 && rem != 0; i--) rem = (rem * 10) % db;
    return rem == 0;
  }
  // da must be divisible by db * 10^(eb - ea): by 10 that many times, then by db.
  for (int i = eb - ea; i > 0; i--) {
    if (da % 10 != 0) return false;
    da /= 10;
  }
  return da % db == 0;
}

bool is_multiple_of(double value, double divisor) { return multiple_of_ok(value, divisor); }

// One spelling per numeric value, so enum, const and uniqueItems compare the
// way JavaScript's === does: 1 and 1.0 are the same, and so are 0 and -0.
static std::string canonical_number(double d) {
  if (d == 0) d = 0;
  char buf[32];
  int n = std::snprintf(buf, sizeof buf, "%.17g", d);
  return std::string(buf, n > 0 ? static_cast<size_t>(n) : 0);
}

// A document these walkers cannot answer as validate() answers it: an object
// that holds a name twice where a walker reads it (JSON.parse keeps the last
// value; a walker reads every one, or counts every one), or a string simdjson
// refuses and JSON.parse reads (a surrogate escape outside a pair). A walker
// that meets one sets this and returns false; the binding reads it on the same
// thread right after the call and has the JS path answer that document.
// Cleared by that read, so it holds what the last verdict set. A stale one,
// left by a verdict nobody read, sends a document to the JS path, which
// gives the same answer.
thread_local bool tl_needs_js = false;
// How many times any thread has set it. The binding reads this, a plain
// global, before and after a verdict, and reads the thread_local (an out of
// line call on macOS) only when it moved, which a document very rarely makes
// it do. Moved by another thread, it costs one read that finds nothing set
// here, or a stale flag that sends a document to the JS path.
std::atomic<uint64_t> g_needs_js_marks{0};

// Set and read through these, out of line: a thread_local named in a walker
// had its address worked out on every call of that walker (a function call
// on macOS), and the on-demand walker is called once per object. That alone
// cost it about 10% on an 11 KB document.
#if defined(_MSC_VER)
#define ATA_NOINLINE __declspec(noinline)
#define ATA_ALWAYS_INLINE __forceinline
#else
#define ATA_NOINLINE __attribute__((noinline))
#define ATA_ALWAYS_INLINE inline __attribute__((always_inline))
#endif
// A lambda kept in its caller: the name search's steps were put out of line
// once they had more than one call site, a call for every sixteen bytes.
#if defined(__GNUC__) || defined(__clang__)
#define ATA_LAMBDA_INLINE __attribute__((always_inline))
#else
#define ATA_LAMBDA_INLINE
#endif
ATA_NOINLINE static void mark_needs_js() { tl_needs_js = true; g_needs_js_marks.fetch_add(1, std::memory_order_relaxed); }
ATA_NOINLINE static bool needs_js_now() { return tl_needs_js; }

// A document simdjson refuses that JSON.parse reads goes to the JS path: a
// string with a surrogate escape outside a pair (STRING_ERROR), and a number
// past the double range (NUMBER_ERROR), which JSON.parse reads. Other parse errors are errors
// to JSON.parse too, and a malformed number that lands here is refused there.
// So does a document nested past the parser's depth (DEPTH_ERROR, 1024
// levels), which JSON.parse reads: the verdict-only reader accepted one where
// the plan did not descend, and the parse that now confirms its acceptances
// would refuse it.
static void mark_if_js_reads(simdjson::error_code e) {
  if (e == simdjson::STRING_ERROR || e == simdjson::NUMBER_ERROR || e == simdjson::DEPTH_ERROR) mark_needs_js();
}

// A document that starts with the UTF-8 byte order mark is not JSON
// (RFC 8259, 8.1: a text must not begin with one) and JSON.parse refuses it.
// simdjson skips the mark and reads what follows, so both functions that hand
// a document to it ask this first: every verdict of the buffer paths comes
// through one of the two.
static inline bool starts_with_bom(const char* data, size_t length) {
  return length >= 3 && static_cast<unsigned char>(data[0]) == 0xEF &&
         static_cast<unsigned char>(data[1]) == 0xBB &&
         static_cast<unsigned char>(data[2]) == 0xBF;
}

// Read once per verdict by the binding (declared there, not in ata.h), and
// cleared as it is read.
bool take_needs_js() {
  if (!tl_needs_js) return false;
  tl_needs_js = false;
  return true;
}

// The names of an object, where a name outside a property list matters: a
// count bound, additionalProperties with a schema, the tree walker. Sixteen
// inline, so most objects allocate nothing; more on the heap. A name written
// with an escape is not compared: it makes the list answer "repeat", which
// leaves the document to the JS path, as rare as it is.
class name_list {
 public:
  // `raw`: the name as written in the text, which may hold an escape;
  // false for a name already unescaped (a DOM key).
  void add(std::string_view name, bool raw = true) {
    if (raw && name.find('\\') != std::string_view::npos) { escaped_ = true; return; }
    if (n_ < 16) { small_[n_++] = {name.data(), name.size()}; return; }
    if (big_.empty()) for (auto& x : small_) big_.emplace_back(x.p, x.n);
    big_.push_back(name);
    ++n_;
  }
  size_t size() const { return n_; }
  bool has_repeat() {
    if (escaped_) return true;
    if (n_ < 2) return false;
    if (n_ <= 16) {
      for (size_t i = 1; i < n_; ++i)
        for (size_t j = 0; j < i; ++j)
          if (small_[i].n == small_[j].n && std::memcmp(small_[i].p, small_[j].p, small_[i].n) == 0) return true;
      return false;
    }
    std::sort(big_.begin(), big_.end());
    for (size_t i = 1; i < big_.size(); ++i)
      if (big_[i] == big_[i - 1]) return true;
    return false;
  }
 private:
  struct span { const char* p; size_t n; };  // left uninitialized until added
  span small_[16];
  std::vector<std::string_view> big_;
  size_t n_ = 0;
  bool escaped_ = false;
};

// The first distinct names of an object, kept until there are `want` of
// them (a minimum count, at most 16): a minimum the count reaches is asked
// of the names only where fewer distinct ones were seen. A name with an
// escape (`raw`) is not kept, since it may be another written plainly.
struct name_span { const char* p; size_t n; };
struct distinct_names {
  name_span kept[16];  // left uninitialized; only `n` are read
  size_t n = 0, want;
  explicit distinct_names(uint64_t min) : want(static_cast<size_t>(std::min<uint64_t>(min, 16))) {}
  bool full() const { return n >= want; }
  void add(std::string_view k, bool raw) {
    if (raw && k.find('\\') != std::string_view::npos) return;
    for (size_t i = 0; i < n; ++i)
      if (kept[i].n == k.size() && std::memcmp(kept[i].p, k.data(), k.size()) == 0) return;
    kept[n++] = {k.data(), k.size()};
  }
};

// The same from names as the text holds them (a raw_json_string: the bytes
// after the opening quote), so no name's end is looked for: two names are
// distinct where they differ at a byte before either holds a backslash. One
// that may equal a kept one, through an escape, is not kept.
struct distinct_raw_names {
  const char* kept[16];  // left uninitialized; only `n` are read
  size_t n = 0, want;
  explicit distinct_raw_names(uint64_t min) : want(static_cast<size_t>(std::min<uint64_t>(min, 16))) {}
  bool full() const { return n >= want; }
  static bool differ(const char* a, const char* b) {
    for (size_t i = 0;; ++i) {
      if (a[i] == '\\' || b[i] == '\\') return false;  // may be the same name
      if (a[i] != b[i]) return true;
      if (a[i] == '"') return false;                    // the same name
    }
  }
  void add(const char* k) {
    for (size_t i = 0; i < n; ++i) if (!differ(kept[i], k)) return;
    kept[n++] = k;
  }
};

// A DOM object's count of names, from the tape where it fits there.
static inline uint64_t dom_count(dom::object o) {
  const size_t n = o.size();
  if (n < 0xFFFFFF) return n;  // saturated past that: counted
  uint64_t c = 0;
  for ([[maybe_unused]] auto kv : o) ++c;
  return c;
}

// Whether the first names of a DOM object hold `min` distinct ones, read
// only until they do: false for a minimum past 16, which the caller then
// asks of every name.
static inline bool dom_distinct_at_least(dom::object o, uint64_t min) {
  if (min == 2) {  // the common bound: the first two names
    auto it = o.begin();
    const std::string_view k0 = it.key();
    ++it;
    return k0 != it.key();
  }
  distinct_names d(min);
  if (d.full()) return true;
  for (auto [k, v] : o) { (void)v; d.add(k, false); if (d.full()) return d.n >= min; }
  return false;
}

// A value of `key` failed in a DOM walker: the object is left to the JS
// path if it holds the name more than once, since the value JSON.parse keeps
// may be another. Out of line, so the walker's loop keeps its shape.
ATA_NOINLINE static void dom_fail_repeat(dom::object o, std::string_view key) {
  int n = 0;
  for (auto [k, v] : o) { (void)v; if (k == key && ++n == 2) { mark_needs_js(); return; } }
}

// Whether a DOM object holds a name twice, name by name. Off the walkers'
// loops: asked only where a sketch says two names may be one, or where a
// maximum count is passed.
ATA_NOINLINE static bool dom_names_repeat(dom::object obj) {
  name_list names;
  for (auto [k, v] : obj) { (void)v; names.add(k, false); }
  return names.has_repeat();
}

ATA_NOINLINE static bool dom_repeat_deep(dom::element el) {
  dom::object o; dom::array a;
  if (el.get(o) == SUCCESS) {
    if (dom_names_repeat(o)) return true;
    for (auto [k, v] : o) { (void)k; if (dom_repeat_deep(v)) return true; }
  } else if (el.get(a) == SUCCESS) {
    for (auto v : a) if (dom_repeat_deep(v)) return true;
  }
  return false;
}

// The same for an on-demand object, read again from its start (below).
static bool od_names_repeat(simdjson::ondemand::object& obj);

// A count keyword (minLength, maxItems and the rest) as JSON.parse reads it.
// The schema reaches the engine through JSON.stringify, which writes 1e21 and
// above in exponent form, a DOUBLE that get(uint64_t) refuses, so the keyword
// was dropped and `minLength: 1e21` accepted every string. Any non-negative
// integral value is kept, clamped to the largest count.
static bool read_count(dom::element el, uint64_t& out) {
  if (!is_number_type(el.type())) return false;
  uint64_t u;
  if (el.get(u) == SUCCESS) { out = u; return true; }
  double d = to_double(el);
  if (!is_integral(d) || d < 0) return false;
  out = d >= 18446744073709551615.0 ? UINT64_MAX : static_cast<uint64_t>(d);
  return true;
}

// Canonical JSON: sort object keys for semantic equality comparison
// A member name as a JSON string. simdjson hands keys over unescaped, so a
// key written as "a\":1,\"b" arrives as the bytes a":1,"b; put between quotes
// as it is, the object {"a\":1,\"b": 2} read the same as {"a": 1, "b": 2}, and
// an enum or const of the second accepted the first. Escaping the quote, the
// backslash and the control characters makes the form one-to-one.
static void append_json_key(std::string& r, std::string_view k) {
  static const char hex[] = "0123456789abcdef";
  r += '"';
  for (char ch : k) {
    const unsigned char c = static_cast<unsigned char>(ch);
    if (c == '"' || c == '\\') { r += '\\'; r += ch; }
    else if (c < 0x20) { r += "\\u00"; r += hex[c >> 4]; r += hex[c & 15]; }
    else r += ch;
  }
  r += '"';
}

// The canonical text of a value: object names sorted, numbers in one form.
// `Mark`: a name twice in an object leaves the document to the JS path
// (JSON.parse keeps one, this form would keep both). uniqueItems asks for
// that, since a repeat can make two items read alike or apart; enum and const
// only ask on a mismatch (canonical_mismatch), since an object with a name
// twice never equals an entry.
template <bool Mark>
static std::string canonical_json_t(dom::element el) {
  switch (el.type()) {
    case dom::element_type::OBJECT: {
      dom::object obj; type_checked(el.get(obj));
      std::vector<std::pair<std::string_view, dom::element>> entries;
      for (auto [k, v] : obj) entries.push_back({k, v});
      std::sort(entries.begin(), entries.end(),
                [](const auto& a, const auto& b) { return a.first < b.first; });
      std::string r = "{";
      for (size_t i = 0; i < entries.size(); ++i) {
        if (i) {
          r += ',';
          if constexpr (Mark) { if (entries[i].first == entries[i - 1].first) mark_needs_js(); }
        }
        append_json_key(r, entries[i].first);
        r += ':';
        r += canonical_json_t<Mark>(entries[i].second);
      }
      r += '}';
      return r;
    }
    case dom::element_type::ARRAY: {
      dom::array arr; type_checked(el.get(arr));
      std::string r = "[";
      bool first = true;
      for (auto v : arr) {
        if (!first) r += ',';
        first = false;
        r += canonical_json_t<Mark>(v);
      }
      r += ']';
      return r;
    }
    default:
      if (is_number_type(el.type())) return canonical_number(to_double(el));
      return std::string(minify(el));
  }
}

static std::string canonical_json(dom::element el) { return canonical_json_t<false>(el); }
static std::string canonical_json_marked(dom::element el) { return canonical_json_t<true>(el); }

// Whether a value holds an object with a name twice, at any depth.
static bool dom_repeat_deep(dom::element el);
// An enum or const that did not match: a value holding a name twice is left
// to the JS path, where the copy JSON.parse keeps may match. Out of line.
ATA_NOINLINE static void canonical_mismatch(dom::element el) {
  const auto t = el.type();
  if ((t == dom::element_type::OBJECT || t == dom::element_type::ARRAY) && dom_repeat_deep(el)) mark_needs_js();
}

// JSON Schema type enum — avoids string comparisons on the hot path.
enum class json_type : uint8_t {
  string, number, integer, boolean, null_value, object, array
};

static json_type json_type_from_sv(std::string_view s) {
  if (s == "string")  return json_type::string;
  if (s == "number")  return json_type::number;
  if (s == "integer") return json_type::integer;
  if (s == "boolean") return json_type::boolean;
  if (s == "null")    return json_type::null_value;
  if (s == "object")  return json_type::object;
  if (s == "array")   return json_type::array;
  return json_type::string; // fallback
}

static const char* json_type_name(json_type t) {
  switch (t) {
    case json_type::string:     return "string";
    case json_type::number:     return "number";
    case json_type::integer:    return "integer";
    case json_type::boolean:    return "boolean";
    case json_type::null_value: return "null";
    case json_type::object:     return "object";
    case json_type::array:      return "array";
  }
  return "unknown";
}

// Bitmask for O(1) type checking: one bit per json_type value.
static uint8_t json_type_bit(json_type t) { return 1u << static_cast<uint8_t>(t); }

// Map dom::element_type to a json_type bitmask (number matches integer too).
static uint8_t element_type_mask(dom::element_type t) {
  switch (t) {
    case dom::element_type::STRING:     return json_type_bit(json_type::string);
    case dom::element_type::INT64:
    case dom::element_type::UINT64:     return json_type_bit(json_type::integer) | json_type_bit(json_type::number);
    case dom::element_type::DOUBLE:     return json_type_bit(json_type::number);
    case dom::element_type::BOOL:       return json_type_bit(json_type::boolean);
    case dom::element_type::NULL_VALUE: return json_type_bit(json_type::null_value);
    case dom::element_type::ARRAY:      return json_type_bit(json_type::array);
    case dom::element_type::OBJECT:     return json_type_bit(json_type::object);
    case dom::element_type::BIGINT:     return json_type_bit(json_type::integer) | json_type_bit(json_type::number);
  }
  return 0;
}

// The type bits of a value rather than of its written form: a double with no
// fractional part is an integer too.
static uint8_t value_type_mask(dom::element el) {
  auto t = el.type();
  if (t == dom::element_type::DOUBLE && is_integer_value(el))
    return json_type_bit(json_type::integer) | json_type_bit(json_type::number);
  // An integer too long for a double is Infinity to JSON.parse, and
  // validate() takes Infinity for no type at all. The bounds, multipleOf,
  // const, enum and uniqueItems read it through to_double, which gives the
  // same Infinity, so they answer as validate() does; a schema that does not
  // ask about the number accepts it.
  if (simdjson_unlikely(t == dom::element_type::BIGINT) && !is_integer_value(el)) return 0;
  return element_type_mask(t);
}

// Resolve format string to numeric ID at compile time.
static uint8_t format_id_from_string(const std::string& f) {
  if (f == "email")          return 0;
  if (f == "date")           return 1;
  if (f == "date-time")      return 2;
  if (f == "time")           return 3;
  if (f == "ipv4")           return 4;
  if (f == "ipv6")           return 5;
  if (f == "uri" || f == "uri-reference") return 6;
  if (f == "uuid")           return 7;
  if (f == "hostname")       return 8;
  return 255;
}

// Forward declarations
struct schema_node;
using schema_node_ptr = std::shared_ptr<schema_node>;

struct schema_node {
  // type constraint — bitmask for O(1) type checking
  uint8_t type_mask = 0;  // bit per json_type value

  // numeric
  std::optional<double> minimum;
  std::optional<double> maximum;
  std::optional<double> exclusive_minimum;
  std::optional<double> exclusive_maximum;
  std::optional<double> multiple_of;

  // string
  std::optional<uint64_t> min_length;
  std::optional<uint64_t> max_length;
  std::optional<std::string> pattern;
#ifndef ATA_NO_RE2
  std::shared_ptr<re2::RE2> compiled_pattern;  // cached compiled regex (RE2)
#endif

  // array
  std::optional<uint64_t> min_items;
  std::optional<uint64_t> max_items;
  bool unique_items = false;
  schema_node_ptr items_schema;
  std::vector<schema_node_ptr> prefix_items;
  schema_node_ptr contains_schema;
  std::optional<uint64_t> min_contains;
  std::optional<uint64_t> max_contains;

  // object
  std::unordered_map<std::string, schema_node_ptr> properties;
  std::vector<std::string> required;
  std::optional<bool> additional_properties_bool;
  schema_node_ptr additional_properties_schema;
  std::optional<uint64_t> min_properties;
  std::optional<uint64_t> max_properties;
  schema_node_ptr property_names_schema;
  std::unordered_map<std::string, std::vector<std::string>> dependent_required;
  std::unordered_map<std::string, schema_node_ptr> dependent_schemas;

  // patternProperties — each entry: (pattern_string, schema, compiled_regex)
  struct pattern_prop {
    std::string pattern;
    schema_node_ptr schema;
#ifndef ATA_NO_RE2
    std::shared_ptr<re2::RE2> compiled;
#endif
  };
  std::vector<pattern_prop> pattern_properties;

  // enum / const
  std::vector<std::string> enum_values_minified;  // pre-minified enum values
  bool has_enum = false;  // an `enum` keyword was present, even an empty one
  std::optional<std::string> const_value_raw;  // raw JSON value string

  // format
  std::optional<std::string> format;
  uint8_t format_id = 255;  // pre-resolved format ID (255 = unknown/pass)

  // composition
  std::vector<schema_node_ptr> all_of;
  std::vector<schema_node_ptr> any_of;
  std::vector<schema_node_ptr> one_of;
  schema_node_ptr not_schema;

  // conditional
  schema_node_ptr if_schema;
  schema_node_ptr then_schema;
  schema_node_ptr else_schema;

  // $ref
  std::string ref;
  std::string dynamic_ref;    // $dynamicRef value (e.g. "#items")
  std::string id;             // $id — resource boundary marker

  // $defs — stored on node for pointer navigation
  std::unordered_map<std::string, schema_node_ptr> defs;

  // boolean schema
  std::optional<bool> boolean_schema;

  // The properties again as a list, for the tree walker: up to
  // PROPERTY_LIST_MAX names are compared one by one, which costs less than
  // hashing the key. Last in the node, so that no other field moved.
  std::vector<std::pair<std::string, schema_node_ptr>> property_list;
};

// --- Codegen: flat bytecode plan ---
namespace cg {
enum class op : uint8_t {
  END=0, EXPECT_OBJECT, EXPECT_ARRAY, EXPECT_STRING, EXPECT_NUMBER,
  EXPECT_INTEGER, EXPECT_BOOLEAN, EXPECT_NULL, EXPECT_TYPE_MULTI,
  CHECK_MINIMUM, CHECK_MAXIMUM, CHECK_EX_MINIMUM, CHECK_EX_MAXIMUM,
  CHECK_MULTIPLE_OF, CHECK_MIN_LENGTH, CHECK_MAX_LENGTH, CHECK_PATTERN,
  CHECK_FORMAT, CHECK_MIN_ITEMS, CHECK_MAX_ITEMS, CHECK_UNIQUE_ITEMS,
  ARRAY_ITEMS, CHECK_REQUIRED, CHECK_MIN_PROPS, CHECK_MAX_PROPS,
  OBJ_PROPS_START, OBJ_PROP, OBJ_PROPS_END, CHECK_NO_ADDITIONAL,
  CHECK_ENUM_STR, CHECK_ENUM, CHECK_CONST, COMPOSITION,
  FAIL,  // rejects every value: a false schema, an empty enum
};
struct ins { op o; uint32_t a=0, b=0; };
struct plan {
  std::vector<ins> code;
  std::vector<double> doubles;
  std::vector<std::string> strings;
#ifndef ATA_NO_RE2
  std::vector<std::shared_ptr<re2::RE2>> regexes;
#endif
  std::vector<std::vector<std::string>> enum_sets;
  std::vector<uint8_t> type_masks;
  std::vector<uint8_t> format_ids;
  std::vector<std::vector<ins>> subs;
};
}  // namespace cg

// --- On-Demand validation plan ---
// Grouped checks per value type. Each value consumed exactly once.
// Built from schema_node at compile time, used by od_exec_plan at runtime.
struct od_plan {
  uint8_t type_mask = 0;

  // Numeric — bitmask for which checks to run + flat array of bounds
  enum num_flag : uint8_t {
    HAS_MIN = 1, HAS_MAX = 2, HAS_EX_MIN = 4, HAS_EX_MAX = 8, HAS_MUL = 16
  };
  uint8_t num_flags = 0;
  double num_min = 0, num_max = 0, num_ex_min = 0, num_ex_max = 0, num_mul = 0;

  // String — single value.get(sv) then all checks
  std::optional<uint64_t> min_length, max_length;
#ifndef ATA_NO_RE2
  re2::RE2* pattern = nullptr;        // borrowed pointer from schema_node
#endif
  // Inline digit pattern: ^[0-9]+$ / ^[0-9]{N}$ / ^[0-9]{N,M}$ / ^\d+$ etc.
  // When set, supersedes the RE2 pattern call.
  struct digit_pattern_t { uint32_t min_len; uint32_t max_len; };
  std::optional<digit_pattern_t> digit_pattern;
  uint8_t format_id = 255;            // 255 = no format check

  // Object — single iterate with merged required+property lookup
  // fast_kind allows the obj iterator to skip the recursive od_exec_plan call
  // (and its inner type().get() + switch) for primitive sub-plans, dispatching
  // straight to inline constraint code.
  enum class fast_kind : uint8_t {
    OTHER = 0,    // recurse via od_exec_plan
    INTEGER,      // value.get(int64)  + numeric range/multipleOf
    STRING,       // value.get(string) + length/pattern/format/enum
    BOOLEAN,      // value.get(bool)
    OBJECT,       // value.get(object) + nested obj iteration (skips type detect)
    ARRAY,        // value.get(array) + element iteration (skips type detect)
  };
  struct prop_entry {
    std::string key;
    int required_idx = -1;            // bit index for required tracking, or -1
    std::shared_ptr<od_plan> sub;     // property sub-plan, or nullptr
    fast_kind fk = fast_kind::OTHER;  // inline dispatch hint, set at compile time
    // Named by `properties`. An entry that is here only because `required`
    // names it is not declared, and additionalProperties: false refuses it.
    bool declared = false;
    // Not declared, in an object with additionalProperties: false. Set when
    // the plan is built, for the walk over the tokens (od_walk).
    bool refused = false;
    // The name as two 8-byte words with the bytes past its end masked off,
    // for names of 16 bytes or fewer (short): od_walk compares a name in the
    // document against these without a call.
    uint64_t kw[2] = {0, 0};
    uint64_t km[2] = {0, 0};
    bool short_key = false;
    // short, and with no backslash in it: text between two quotes in the
    // document that equals it byte for byte is this name, with no escape to
    // undo (od_walk_tokens).
    bool raw_key = false;
  };
  struct obj_plan {
    std::vector<prop_entry> entries;  // merged required + properties — single scan
    size_t required_count = 0;
    bool no_additional = false;
    std::optional<uint64_t> min_props, max_props;
    // Which loop od_exec_plan reads the object's fields with (od_fields): the
    // plain one, the one that also counts distinct names for a count bound,
    // the wide one for more than 64 entries, or one that only counts, for a
    // count bound with no properties listed and other names allowed.
    // Fixed at compile time, so the plain loop, nearly every object's,
    // carries no count state.
    uint8_t loop = 0;
  };
  std::shared_ptr<obj_plan> object;

  // Array — single iterate: items + count
  struct arr_plan {
    std::shared_ptr<od_plan> items;
    std::optional<uint64_t> min_items, max_items;
  };
  std::shared_ptr<arr_plan> array;

  // Enum: primitive-only set membership. Complex (object/array) enums fall back.
  struct enum_constraint {
    std::vector<std::string> strings;   // unescaped string values
    // A number is compared as the double JSON.parse makes of it, which is
    // what validate() compares: 9007199254740993 in a document is the
    // member 9007199254740992. `integers` holds the members written without
    // a fraction or an exponent, `doubles` the rest; kept apart only because
    // an enum of the first kind alone takes the integer read of a property.
    std::vector<double> integers;
    std::vector<double> doubles;
    bool has_null = false;
    bool has_true = false;
    bool has_false = false;
  };
  std::shared_ptr<enum_constraint> enum_check;

  // If false, schema uses unsupported features — must fall back to DOM path.
  bool supported = true;
};

using od_plan_ptr = std::shared_ptr<od_plan>;

struct compiled_schema {
  schema_node_ptr root;
  std::unordered_map<std::string, schema_node_ptr> defs;
  std::string raw_schema;
  std::string compile_error;  // non-empty if compilation failed
  dom::parser parser;          // used only at compile time
  cg::plan gen_plan;           // codegen validation plan
  bool use_ondemand = false;   // false: the text entry tries the codegen plan on the parsed tree
  od_plan_ptr od;              // On-Demand execution plan
  bool od_one_walk = false;    // the plan can be answered by od_walk (one pass over the tokens)
  // Set while documents under this schema are ones the walk does not answer
  // (nesting past what it follows, or a number alone that is an integer past
  // 64 bits): such a walk is wasted, and the document is read again by
  // od_exec_plan, or by the DOM parser when it is under 32 bytes. The low 24
  // bits count the calls that go straight there, the bits above them how
  // many walks in a row were wasted; each one doubles the count, and a walk
  // that answers clears both.
  //
  // So which route reads a document depends on the documents before it, on
  // this compiled schema: the binding keeps one per schema text, and every
  // validator made from that text shares it. The count is a guess about
  // cost and must never be one about the answer. Each route is held to
  // validate() on its own; they are separate code, and they have differed
  // (an enum member past 2^53 was compared as an integer on one and as a
  // double on the other, so a document's answer changed from call to call).
  // tests/test_buffer_same_answer_each_call.js interleaves the two. The
  // count is read and written without a lock: one lost between threads
  // costs a walk, or skips one.
  std::atomic<uint32_t> od_walk_wait{0};

  // anchor resolution
  std::unordered_map<std::string, schema_node_ptr> anchors;
  std::unordered_map<std::string,
    std::unordered_map<std::string, schema_node_ptr>> resource_dynamic_anchors;
  bool has_dynamic_refs = false;
  std::string current_resource_id;  // compile-time only

  // compile-time warnings (misplaced keywords, etc.)
  std::vector<schema_warning> warnings;
  std::string compile_path;  // current JSON pointer during compilation
};

// Thread-local persistent parsers — reused across all validate calls on the
// same thread.  Keeps internal buffers hot in cache and avoids re-allocation.
// Integers past 64 bits are kept as BIGINT elements instead of failing the
// parse: JSON.parse reads them as doubles, and a document carrying one is not
// malformed. Without this the native engine called such a document invalid,
// and a schema with `minimum: 1e20` failed to compile.
static dom::parser make_dom_parser() {
  dom::parser p;
  p.number_as_string(true);
  return p;
}
static dom::parser& tl_dom_parser() {
  thread_local dom::parser p = make_dom_parser();
  return p;
}
static dom::parser& tl_dom_key_parser() {
  thread_local dom::parser p = make_dom_parser();
  return p;
}
static simdjson::ondemand::parser& tl_od_parser() {
  thread_local simdjson::ondemand::parser p;
  return p;
};

// --- Schema compilation ---

static schema_node_ptr compile_node(dom::element el,
                                    compiled_schema& ctx);

static schema_node_ptr compile_node(dom::element el,
                                    compiled_schema& ctx) {
  auto node = std::make_shared<schema_node>();

  // Boolean schema
  if (el.is<bool>()) {
    bool bval = false;
    type_checked(el.get(bval));
    node->boolean_schema = bval;
    return node;
  }

  if (!el.is<dom::object>()) {
    return node;
  }

  dom::object obj;
  type_checked(el.get(obj));

  // $ref
  dom::element ref_el;
  if (obj["$ref"].get(ref_el) == SUCCESS) {
    std::string_view ref_sv;
    if (ref_el.get(ref_sv) == SUCCESS) {
      node->ref = std::string(ref_sv);
    }
  }

  // $id — must come before $anchor/$dynamicAnchor so current_resource_id is set
  std::string prev_resource = ctx.current_resource_id;
  {
    dom::element id_el;
    if (obj["$id"].get(id_el) == SUCCESS) {
      std::string_view sv;
      if (id_el.get(sv) == SUCCESS) {
        node->id = std::string(sv);
        ctx.current_resource_id = node->id;
        ctx.defs[node->id] = node;
      }
    }
  }

  // $anchor — register in flat anchor map
  {
    dom::element anchor_el;
    if (obj["$anchor"].get(anchor_el) == SUCCESS) {
      std::string_view sv;
      if (anchor_el.get(sv) == SUCCESS) {
        ctx.anchors[std::string(sv)] = node;
      }
    }
  }

  // $dynamicAnchor — register in both flat anchors and per-resource map
  {
    dom::element da_el;
    if (obj["$dynamicAnchor"].get(da_el) == SUCCESS) {
      std::string_view sv;
      if (da_el.get(sv) == SUCCESS) {
        std::string name(sv);
        ctx.anchors[name] = node;
        ctx.resource_dynamic_anchors[ctx.current_resource_id][name] = node;
      }
    }
  }

  // $dynamicRef
  {
    dom::element dr_el;
    if (obj["$dynamicRef"].get(dr_el) == SUCCESS) {
      std::string_view sv;
      if (dr_el.get(sv) == SUCCESS) {
        std::string dr_val(sv);
        // If the $dynamicRef starts with "#" (fragment-only) and we're inside
        // a non-root resource, qualify it with the current resource ID so
        // validation can resolve it correctly.
        if (!dr_val.empty() && dr_val[0] == '#' &&
            !ctx.current_resource_id.empty()) {
          dr_val = ctx.current_resource_id + dr_val;
        }
        node->dynamic_ref = dr_val;
        ctx.has_dynamic_refs = true;
      }
    }
  }

  // type
  dom::element type_el;
  if (obj["type"].get(type_el) == SUCCESS) {
    if (type_el.is<std::string_view>()) {
      std::string_view sv;
      type_checked(type_el.get(sv));
      node->type_mask |= json_type_bit(json_type_from_sv(sv));
    } else if (type_el.is<dom::array>()) {
      dom::array type_arr; type_checked(type_el.get(type_arr)); for (auto t : type_arr) {
        std::string_view sv;
        if (t.get(sv) == SUCCESS) {
          node->type_mask |= json_type_bit(json_type_from_sv(sv));
        }
      }
    }
  }

  // numeric constraints. A bound past 64 bits is a BIGINT element, which
  // get(double) refuses; to_double reads every numeric form, so the constraint
  // is kept rather than dropped.
  dom::element num_el;
  if (obj["minimum"].get(num_el) == SUCCESS && is_number_type(num_el.type())) {
    node->minimum = to_double(num_el);
  }
  if (obj["maximum"].get(num_el) == SUCCESS && is_number_type(num_el.type())) {
    node->maximum = to_double(num_el);
  }
  if (obj["exclusiveMinimum"].get(num_el) == SUCCESS && is_number_type(num_el.type())) {
    node->exclusive_minimum = to_double(num_el);
  }
  if (obj["exclusiveMaximum"].get(num_el) == SUCCESS && is_number_type(num_el.type())) {
    node->exclusive_maximum = to_double(num_el);
  }
  if (obj["multipleOf"].get(num_el) == SUCCESS && is_number_type(num_el.type())) {
    node->multiple_of = to_double(num_el);
  }

  // string constraints
  dom::element str_el;
  if (obj["minLength"].get(str_el) == SUCCESS) {
    uint64_t v;
    if (read_count(str_el, v)) node->min_length = v;
  }
  if (obj["maxLength"].get(str_el) == SUCCESS) {
    uint64_t v;
    if (read_count(str_el, v)) node->max_length = v;
  }
  if (obj["pattern"].get(str_el) == SUCCESS) {
    std::string_view sv;
    if (str_el.get(sv) == SUCCESS) {
      node->pattern = std::string(sv);
#ifdef ATA_NO_RE2
      ctx.compile_error = "pattern keyword requires RE2 support (built with ATA_NO_RE2)";
      return node;
#else
      auto re = std::make_shared<re2::RE2>(node->pattern.value(), ata_quiet_re2_options());
      if (re->ok()) {
        node->compiled_pattern = std::move(re);
      } else {
        // A pattern RE2 cannot take (lookaround, a backreference) must not
        // become "no pattern": the schema fails to compile here, and the
        // JavaScript engines, which do run it, keep the validator.
        ctx.compile_error = "pattern not supported by the native engine: " + node->pattern.value();
        return node;
      }
#endif
    }
  }

  // array constraints
  if (obj["minItems"].get(str_el) == SUCCESS) {
    uint64_t v;
    if (read_count(str_el, v)) node->min_items = v;
  }
  if (obj["maxItems"].get(str_el) == SUCCESS) {
    uint64_t v;
    if (read_count(str_el, v)) node->max_items = v;
  }
  dom::element ui_el;
  if (obj["uniqueItems"].get(ui_el) == SUCCESS) {
    bool v;
    if (ui_el.get(v) == SUCCESS) node->unique_items = v;
  }
  // prefixItems (Draft 2020-12)
  dom::element pi_el;
  if (obj["prefixItems"].get(pi_el) == SUCCESS && pi_el.is<dom::array>()) {
    dom::array pi_arr; type_checked(pi_el.get(pi_arr)); for (auto item : pi_arr) {
      node->prefix_items.push_back(compile_node(item, ctx));
    }
  }

  dom::element items_el;
  if (obj["items"].get(items_el) == SUCCESS) {
    node->items_schema = compile_node(items_el, ctx);
  }

  // contains
  dom::element contains_el;
  if (obj["contains"].get(contains_el) == SUCCESS) {
    node->contains_schema = compile_node(contains_el, ctx);
  }
  dom::element mc_el;
  if (obj["minContains"].get(mc_el) == SUCCESS) {
    uint64_t v;
    if (read_count(mc_el, v)) node->min_contains = v;
  }
  if (obj["maxContains"].get(mc_el) == SUCCESS) {
    uint64_t v;
    if (read_count(mc_el, v)) node->max_contains = v;
  }

  // object constraints
  dom::element props_el;
  if (obj["properties"].get(props_el) == SUCCESS && props_el.is<dom::object>()) {
    dom::object props_obj; type_checked(props_el.get(props_obj)); for (auto [key, val] : props_obj) {
      node->properties[std::string(key)] = compile_node(val, ctx);
    }
    node->property_list.assign(node->properties.begin(), node->properties.end());
  }

  dom::element req_el;
  if (obj["required"].get(req_el) == SUCCESS && req_el.is<dom::array>()) {
    dom::array req_arr; type_checked(req_el.get(req_arr)); for (auto r : req_arr) {
      std::string_view sv;
      if (r.get(sv) == SUCCESS) {
        node->required.emplace_back(sv);
      }
    }
  }

  dom::element ap_el;
  if (obj["additionalProperties"].get(ap_el) == SUCCESS) {
    if (ap_el.is<bool>()) {
      bool ap_bool = false; type_checked(ap_el.get(ap_bool)); node->additional_properties_bool = ap_bool;
    } else {
      node->additional_properties_schema = compile_node(ap_el, ctx);
    }
  }

  if (obj["minProperties"].get(str_el) == SUCCESS) {
    uint64_t v;
    if (read_count(str_el, v)) node->min_properties = v;
  }
  if (obj["maxProperties"].get(str_el) == SUCCESS) {
    uint64_t v;
    if (read_count(str_el, v)) node->max_properties = v;
  }

  // propertyNames
  dom::element pn_el;
  if (obj["propertyNames"].get(pn_el) == SUCCESS) {
    node->property_names_schema = compile_node(pn_el, ctx);
  }

  // dependentRequired
  dom::element dr_el;
  if (obj["dependentRequired"].get(dr_el) == SUCCESS &&
      dr_el.is<dom::object>()) {
    dom::object dr_obj; type_checked(dr_el.get(dr_obj)); for (auto [key, val] : dr_obj) {
      std::vector<std::string> deps;
      if (val.is<dom::array>()) {
        dom::array val_arr; type_checked(val.get(val_arr)); for (auto d : val_arr) {
          std::string_view sv;
          if (d.get(sv) == SUCCESS) deps.emplace_back(sv);
        }
      }
      node->dependent_required[std::string(key)] = std::move(deps);
    }
  }

  // dependentSchemas
  dom::element ds_el;
  if (obj["dependentSchemas"].get(ds_el) == SUCCESS &&
      ds_el.is<dom::object>()) {
    dom::object ds_obj; type_checked(ds_el.get(ds_obj)); for (auto [key, val] : ds_obj) {
      node->dependent_schemas[std::string(key)] = compile_node(val, ctx);
    }
  }

  // patternProperties — compile regex at schema compile time
  dom::element pp_el;
  if (obj["patternProperties"].get(pp_el) == SUCCESS &&
      pp_el.is<dom::object>()) {
#ifdef ATA_NO_RE2
    ctx.compile_error = "patternProperties keyword requires RE2 support (built with ATA_NO_RE2)";
    return node;
#else
    dom::object pp_obj; type_checked(pp_el.get(pp_obj));
    for (auto [key, val] : pp_obj) {
      schema_node::pattern_prop pp;
      pp.pattern = std::string(key);
      pp.schema = compile_node(val, ctx);
      auto re = std::make_shared<re2::RE2>(pp.pattern, ata_quiet_re2_options());
      if (re->ok()) {
        pp.compiled = std::move(re);
      } else {
        ctx.compile_error = "patternProperties pattern not supported by the native engine: " + pp.pattern;
        return node;
      }
      node->pattern_properties.push_back(std::move(pp));
    }
#endif
  }

  // format
  dom::element fmt_el;
  if (obj["format"].get(fmt_el) == SUCCESS) {
    std::string_view sv;
    if (fmt_el.get(sv) == SUCCESS) {
      node->format = std::string(sv);
      node->format_id = format_id_from_string(node->format.value());
    }
  }

  // enum — pre-minify each value at compile time
  dom::element enum_el;
  if (obj["enum"].get(enum_el) == SUCCESS) {
    if (enum_el.is<dom::array>()) {
      // An empty enum rejects every value; it must not read as "no enum".
      node->has_enum = true;
      dom::array enum_arr; type_checked(enum_el.get(enum_arr)); for (auto e : enum_arr) {
        node->enum_values_minified.push_back(canonical_json(e));
      }
    }
  }

  // const
  dom::element const_el;
  if (obj["const"].get(const_el) == SUCCESS) {
    node->const_value_raw = canonical_json(const_el);
  }

  // composition
  dom::element comp_el;
  if (obj["allOf"].get(comp_el) == SUCCESS && comp_el.is<dom::array>()) {
    dom::array comp_arr; type_checked(comp_el.get(comp_arr));
    for (auto s : comp_arr) {
      node->all_of.push_back(compile_node(s, ctx));
    }
  }
  if (obj["anyOf"].get(comp_el) == SUCCESS && comp_el.is<dom::array>()) {
    dom::array comp_arr2; type_checked(comp_el.get(comp_arr2));
    for (auto s : comp_arr2) {
      node->any_of.push_back(compile_node(s, ctx));
    }
  }
  if (obj["oneOf"].get(comp_el) == SUCCESS && comp_el.is<dom::array>()) {
    dom::array comp_arr3; type_checked(comp_el.get(comp_arr3));
    for (auto s : comp_arr3) {
      node->one_of.push_back(compile_node(s, ctx));
    }
  }
  dom::element not_el;
  if (obj["not"].get(not_el) == SUCCESS) {
    node->not_schema = compile_node(not_el, ctx);
  }

  // conditional
  dom::element if_el;
  if (obj["if"].get(if_el) == SUCCESS) {
    node->if_schema = compile_node(if_el, ctx);
  }
  dom::element then_el;
  if (obj["then"].get(then_el) == SUCCESS) {
    node->then_schema = compile_node(then_el, ctx);
  }
  dom::element else_el;
  if (obj["else"].get(else_el) == SUCCESS) {
    node->else_schema = compile_node(else_el, ctx);
  }

  // $defs / definitions
  dom::element defs_el;
  if (obj["$defs"].get(defs_el) == SUCCESS && defs_el.is<dom::object>()) {
    dom::object defs_obj; type_checked(defs_el.get(defs_obj)); for (auto [key, val] : defs_obj) {
      std::string def_path = "#/$defs/" + std::string(key);
      auto compiled = compile_node(val, ctx);
      ctx.defs[def_path] = compiled;
      node->defs[std::string(key)] = compiled;
    }
  }
  if (obj["definitions"].get(defs_el) == SUCCESS &&
      defs_el.is<dom::object>()) {
    dom::object defs_obj; type_checked(defs_el.get(defs_obj)); for (auto [key, val] : defs_obj) {
      std::string def_path = "#/definitions/" + std::string(key);
      auto compiled = compile_node(val, ctx);
      ctx.defs[def_path] = compiled;
      node->defs[std::string(key)] = compiled;
    }
  }

  // Warn about keywords used at the wrong type level.
  // Only check when an explicit "type" is declared (type_mask != 0).
  if (node->type_mask != 0) {
    const uint8_t array_bit = json_type_bit(json_type::array);
    const uint8_t string_bit = json_type_bit(json_type::string);
    const uint8_t number_bits = json_type_bit(json_type::number) |
                                json_type_bit(json_type::integer);
    const uint8_t object_bit = json_type_bit(json_type::object);

    auto warn = [&](const char* keyword, const char* expected_type) {
      ctx.warnings.push_back({
        ctx.compile_path,
        std::string(keyword) + " has no effect on type \"" +
        (node->type_mask & json_type_bit(json_type::string) ? "string" :
         node->type_mask & json_type_bit(json_type::boolean) ? "boolean" :
         node->type_mask & json_type_bit(json_type::number) ? "number" :
         node->type_mask & object_bit ? "object" :
         node->type_mask & array_bit ? "array" : "unknown") +
        "\", only applies to " + expected_type
      });
    };

    // Array keywords on non-array type
    if (!(node->type_mask & array_bit)) {
      if (node->min_items.has_value()) warn("minItems", "array");
      if (node->max_items.has_value()) warn("maxItems", "array");
      if (node->unique_items) warn("uniqueItems", "array");
      if (!node->prefix_items.empty()) warn("prefixItems", "array");
      if (node->items_schema) warn("items", "array");
      if (node->contains_schema) warn("contains", "array");
    }

    // String keywords on non-string type
    if (!(node->type_mask & string_bit)) {
      if (node->min_length.has_value()) warn("minLength", "string");
      if (node->max_length.has_value()) warn("maxLength", "string");
      if (node->pattern.has_value()) warn("pattern", "string");
    }

    // Numeric keywords on non-numeric type
    if (!(node->type_mask & number_bits)) {
      if (node->minimum.has_value()) warn("minimum", "number");
      if (node->maximum.has_value()) warn("maximum", "number");
      if (node->exclusive_minimum.has_value()) warn("exclusiveMinimum", "number");
      if (node->exclusive_maximum.has_value()) warn("exclusiveMaximum", "number");
      if (node->multiple_of.has_value()) warn("multipleOf", "number");
    }

    // Object keywords on non-object type
    if (!(node->type_mask & object_bit)) {
      if (!node->properties.empty()) warn("properties", "object");
      if (!node->required.empty()) warn("required", "object");
    }
  }

  ctx.current_resource_id = prev_resource;
  return node;
}

// --- Validation ---

using dynamic_scope_t = std::vector<const std::unordered_map<std::string, schema_node_ptr>*>;

// Decode a single JSON Pointer segment (percent-decode, then ~1->/, ~0->~)
static std::string decode_pointer_segment(const std::string& seg) {
  std::string pct;
  for (size_t i = 0; i < seg.size(); ++i) {
    if (seg[i] == '%' && i + 2 < seg.size()) {
      auto hex = [](char c) -> int {
        if (c >= '0' && c <= '9') return c - '0';
        if (c >= 'a' && c <= 'f') return 10 + c - 'a';
        if (c >= 'A' && c <= 'F') return 10 + c - 'A';
        return -1;
      };
      int hv = hex(seg[i+1]), lv = hex(seg[i+2]);
      if (hv >= 0 && lv >= 0) {
        pct += static_cast<char>(hv * 16 + lv);
        i += 2;
      } else {
        pct += seg[i];
      }
    } else {
      pct += seg[i];
    }
  }
  std::string out;
  for (size_t i = 0; i < pct.size(); ++i) {
    if (pct[i] == '~' && i + 1 < pct.size()) {
      if (pct[i + 1] == '1') { out += '/'; ++i; }
      else if (pct[i + 1] == '0') { out += '~'; ++i; }
      else out += pct[i];
    } else {
      out += pct[i];
    }
  }
  return out;
}

// An array-index segment of a JSON Pointer: decimal digits only, in range.
// std::stoul threw on anything else, and the exception left the C entry
// points as a process abort (a `$ref` of `#/allOf/abc` did it).
static bool parse_index_segment(const std::string& seg, size_t& out) {
  if (seg.empty() || seg.size() > 18) return false;
  size_t v = 0;
  for (char c : seg) {
    if (c < '0' || c > '9') return false;
    v = v * 10 + (size_t)(c - '0');
  }
  out = v;
  return true;
}

// Walk a JSON Pointer (without leading #) within a given schema node.
// Returns the resolved node, or nullptr if not found.
static schema_node_ptr walk_json_pointer(const schema_node_ptr& root_node,
                                          const std::string& pointer) {
  if (pointer.empty()) return root_node;

  std::vector<std::string> segments;
  size_t spos = 0;
  // pointer starts with "/" — skip leading slash
  if (!pointer.empty() && pointer[0] == '/') spos = 1;
  while (spos <= pointer.size()) {
    size_t snext = pointer.find('/', spos);
    segments.push_back(decode_pointer_segment(
        pointer.substr(spos, snext == std::string::npos ? snext : snext - spos)));
    spos = (snext == std::string::npos) ? pointer.size() + 1 : snext + 1;
  }

  schema_node_ptr current = root_node;
  for (size_t si = 0; si < segments.size() && current; ++si) {
    const auto& key = segments[si];
    if (key == "properties" && si + 1 < segments.size()) {
      const auto& prop_name = segments[++si];
      auto pit = current->properties.find(prop_name);
      if (pit != current->properties.end()) { current = pit->second; }
      else { return nullptr; }
    } else if (key == "items" && current->items_schema) {
      current = current->items_schema;
    } else if (key == "$defs" || key == "definitions") {
      if (si + 1 < segments.size()) {
        const auto& def_name = segments[++si];
        auto dit = current->defs.find(def_name);
        if (dit != current->defs.end()) { current = dit->second; }
        else { return nullptr; }
      } else { return nullptr; }
    } else if (key == "allOf" || key == "anyOf" || key == "oneOf") {
      if (si + 1 < segments.size()) {
        size_t idx; if (!parse_index_segment(segments[++si], idx)) return nullptr;
        auto& vec = (key == "allOf") ? current->all_of
                  : (key == "anyOf") ? current->any_of
                  : current->one_of;
        if (idx < vec.size()) { current = vec[idx]; }
        else { return nullptr; }
      } else { return nullptr; }
    } else if (key == "not" && current->not_schema) {
      current = current->not_schema;
    } else if (key == "if" && current->if_schema) {
      current = current->if_schema;
    } else if (key == "then" && current->then_schema) {
      current = current->then_schema;
    } else if (key == "else" && current->else_schema) {
      current = current->else_schema;
    } else if (key == "additionalProperties" &&
               current->additional_properties_schema) {
      current = current->additional_properties_schema;
    } else if (key == "prefixItems") {
      if (si + 1 < segments.size()) {
        size_t idx; if (!parse_index_segment(segments[++si], idx)) return nullptr;
        if (idx < current->prefix_items.size()) { current = current->prefix_items[idx]; }
        else { return nullptr; }
      } else { return nullptr; }
    } else if (key == "contains" && current->contains_schema) {
      current = current->contains_schema;
    } else if (key == "propertyNames" && current->property_names_schema) {
      current = current->property_names_schema;
    } else {
      return nullptr;
    }
  }
  return current;
}

// Find an anchor (non-pointer fragment) within a specific resource node by
// searching its sub-tree.  Used for resolving "base#anchor" references.
static schema_node_ptr find_anchor_in_resource(const compiled_schema& ctx,
                                                const std::string& resource_id,
                                                const std::string& anchor_name) {
  // Look up in per-resource dynamic anchors first
  auto rit = ctx.resource_dynamic_anchors.find(resource_id);
  if (rit != ctx.resource_dynamic_anchors.end()) {
    auto ait = rit->second.find(anchor_name);
    if (ait != rit->second.end()) return ait->second;
  }
  // Fallback to flat anchors (which includes $anchor entries)
  auto ait = ctx.anchors.find(anchor_name);
  if (ait != ctx.anchors.end()) return ait->second;
  return nullptr;
}

// The path given to validate_node by a caller that wants the verdict alone
// (is_valid_prepadded): no instance path is built on the way down and an
// error is recorded by its code, without the message. It is told by its
// address, so every call down the tree hands the same reference on. A caller
// that reads the errors (validate) passes its own path and gets them whole.
static const std::string kVerdictPath;
static constexpr size_t PROPERTY_LIST_MAX = 16;

// Where the errors of one branch (of anyOf, oneOf, not, if) go. A caller
// that reads errors gives each branch a vector of its own, as before. On a
// verdict call the branch writes onto the caller's vector and passed() takes
// its errors off again, so no vector is made per branch. passed() is asked
// once. If the caller's vector already held an error the branch may stop
// early and pass for nothing; the verdict is false either way, because that
// earlier error stays.
struct branch_errors {
  std::vector<validation_error> own;
  std::vector<validation_error>* shared;
  size_t before;
  branch_errors(bool verdict, std::vector<validation_error>& errors)
      : shared(verdict ? &errors : nullptr), before(errors.size()) {}
  std::vector<validation_error>& sink() { return shared ? *shared : own; }
  bool passed() {
    if (!shared) return own.empty();
    const bool ok = shared->size() == before;
    shared->erase(shared->begin() + static_cast<std::ptrdiff_t>(before), shared->end());
    return ok;
  }
};
#define ATA_ERR(vec, code, ...) \
  do { if (verdict) (vec).push_back(validation_error{code}); else (vec).push_back({code, __VA_ARGS__}); } while (0)

static void validate_node(const schema_node_ptr& node,
                           dom::element value,
                           const std::string& path,
                           const compiled_schema& ctx,
                           std::vector<validation_error>& errors,
                           bool all_errors = true,
                           dynamic_scope_t* dynamic_scope = nullptr);

// A child value walked under its own path, for a caller that reads the
// errors. Out of line, so that the walker itself holds no path strings: a
// verdict call builds none and passes its own path down.
ATA_NOINLINE static void validate_node_at(const schema_node_ptr& node, dom::element value,
                                          const std::string& path, std::string_view key,
                                          const compiled_schema& ctx,
                                          std::vector<validation_error>& errors,
                                          bool all_errors, dynamic_scope_t* dynamic_scope) {
  const std::string key_str(key);
  validate_node(node, value, path + "/" + key_str, ctx, errors, all_errors, dynamic_scope);
}
ATA_NOINLINE static void validate_node_at(const schema_node_ptr& node, dom::element value,
                                          const std::string& path, uint64_t index,
                                          const compiled_schema& ctx,
                                          std::vector<validation_error>& errors,
                                          bool all_errors, dynamic_scope_t* dynamic_scope) {
  validate_node(node, value, path + "/" + std::to_string(index), ctx, errors, all_errors, dynamic_scope);
}

// Fast boolean-only tree walker — no error collection, no string allocation.
// Uses [[likely]]/[[unlikely]] hints. Returns true if valid.
static bool validate_fast(const schema_node_ptr& node,
                           dom::element value,
                           const compiled_schema& ctx);

// Macro for early termination
#define ATA_CHECK_EARLY() if (!all_errors && !errors.empty()) return

// A property name as a JSON string literal, so that it can be parsed and
// validated as a string element. Putting the decoded name between quotes
// unescaped turned a name with a quote in it into different JSON, or into
// none, and the check was then skipped.
static std::string json_quote(std::string_view s) {
  std::string out;
  out.reserve(s.size() + 2);
  out += '"';
  for (unsigned char c : s) {
    switch (c) {
      case '"': out += "\\\""; break;
      case '\\': out += "\\\\"; break;
      case '\n': out += "\\n"; break;
      case '\r': out += "\\r"; break;
      case '\t': out += "\\t"; break;
      case '\b': out += "\\b"; break;
      case '\f': out += "\\f"; break;
      default:
        if (c < 0x20) {
          static const char hex[] = "0123456789abcdef";
          out += "\\u00"; out += hex[c >> 4]; out += hex[c & 15];
        } else {
          out += static_cast<char>(c);
        }
    }
  }
  out += '"';
  return out;
}

using et = dom::element_type;


// Use string_view to avoid allocations in hot path
static std::string_view type_of_sv(dom::element el) {
  switch (el.type()) {
    case et::STRING:    return "string";
    case et::INT64:
    case et::UINT64:
    case et::BIGINT:    return is_integer_value(el) ? "integer" : "number";
    case et::DOUBLE:    return is_integer_value(el) ? "integer" : "number";
    case et::BOOL:      return "boolean";
    case et::NULL_VALUE:return "null";
    case et::ARRAY:     return "array";
    case et::OBJECT:    return "object";
  }
  return "unknown";
}


// O(1) type check: test element's type bits against the schema's type_mask.
static bool type_matches_mask(dom::element el, uint8_t type_mask) {
  return (value_type_mask(el) & type_mask) != 0;
}



#ifdef ATA_SCAN_NEON
// Code points of UTF-8 on NEON: a byte above -65 as a signed byte is not a
// continuation byte, so it starts a code point. 64 bytes a step: four compares
// give -1 per such byte, subtracted into one byte counter (at most 4 a step)
// and widened into 16-bit lanes; those are summed out every 1,024 steps.
// Standalone, -O3, Apple M4 Pro, against the scalar loop below: 16 bytes 0.8
// against 2.5 ns, 64 bytes 1.7 against 9.2, 2,048 bytes 28.7 against 255 (and
// against simdutf::count_utf8 0.84 to 0.92 from 64 bytes up).
static uint64_t utf8_length_neon(std::string_view s) {
  const uint8_t* p = reinterpret_cast<const uint8_t*>(s.data());
  const size_t n = s.size();
  size_t i = 0;
  uint64_t count = 0;
  const int8x16_t lim = vdupq_n_s8(-65);
  auto starts = [&](size_t at) { return vcgtq_s8(vreinterpretq_s8_u8(vld1q_u8(p + at)), lim); };
  while (i + 64 <= n) {
    uint16x8_t wide = vdupq_n_u16(0);
    for (size_t steps = 0; i + 64 <= n && steps < 1024; i += 64, steps++) {
      uint8x16_t c = vsubq_u8(vsubq_u8(vdupq_n_u8(0), starts(i)), starts(i + 16));
      c = vsubq_u8(vsubq_u8(c, starts(i + 32)), starts(i + 48));
      wide = vpadalq_u8(wide, c);
    }
    count += vaddlvq_u16(wide);
  }
  if (i + 16 <= n) {
    uint8x16_t c = vdupq_n_u8(0);
    for (; i + 16 <= n; i += 16) c = vsubq_u8(c, starts(i));
    count += vaddlvq_u8(c);
  }
  for (; i < n; i++) count += static_cast<int8_t>(p[i]) > -65;
  return count;
}
#endif

// Count UTF-8 codepoints: the non-continuation bytes. On NEON from 16 bytes
// up the vector count above; below 16 bytes, and elsewhere, the scalar loop.
static uint64_t utf8_length(std::string_view s) {
#ifdef ATA_SCAN_NEON
  if (s.size() >= 16) return utf8_length_neon(s);
#endif
  uint64_t count = 0;
  for (size_t i = 0; i < s.size(); ++i) {
    // Continuation bytes are 10xxxxxx (0x80-0xBF)
    // Non-continuation bytes start codepoints
    count += ((static_cast<unsigned char>(s[i]) & 0xC0) != 0x80);
  }
  return count;
}

// Recursion depth guard — prevents stack overflow on self-referencing schemas
struct DepthGuard {
  static thread_local int depth;
  bool overflow;
  DepthGuard() : overflow(++depth > 100) {}
  ~DepthGuard() { --depth; }
};
thread_local int DepthGuard::depth = 0;

static void validate_node(const schema_node_ptr& node,
                           dom::element value,
                           const std::string& path,
                           const compiled_schema& ctx,
                           std::vector<validation_error>& errors,
                           bool all_errors,
                           dynamic_scope_t* dynamic_scope) {
  if (!node) return;
  const bool verdict = &path == &kVerdictPath;

  // Past the depth limit the walk stops, and the document is rejected rather
  // than the rest of it taken as valid: a recursive schema and data nested
  // fifty levels deep accepted a violation below that point.
  DepthGuard guard;
  if (guard.overflow) [[unlikely]] {
    ATA_ERR(errors, error_code::depth_exceeded, path,
                      "nested deeper than the native engine walks");
    return;
  }

  // Boolean schema
  if (node->boolean_schema.has_value()) {
    if (!node->boolean_schema.value()) {
      ATA_ERR(errors, error_code::type_mismatch, path,
                        "schema is false, no value is valid");
    }
    return;
  }

  // Dynamic scope tracking: push this resource's dynamic anchors
  bool pushed_scope = false;
  if (dynamic_scope && !node->id.empty()) {
    auto it = ctx.resource_dynamic_anchors.find(node->id);
    if (it != ctx.resource_dynamic_anchors.end()) {
      dynamic_scope->push_back(&it->second);
      pushed_scope = true;
    }
  }

  // $ref — Draft 2020-12: $ref is not a short-circuit, sibling keywords still apply
  bool ref_resolved = false;
  if (!node->ref.empty()) {
    // Self-reference: "#"
    if (node->ref == "#" && ctx.root) {
      validate_node(ctx.root, value, path, ctx, errors, all_errors, dynamic_scope);
      ref_resolved = true;
    }
    // Check for "base#fragment" pattern (e.g. "first#/$defs/stuff", "tree.json")
    if (!ref_resolved) {
      std::string base_uri;
      std::string fragment;
      size_t hash_pos = node->ref.find('#');
      if (hash_pos != std::string::npos) {
        base_uri = node->ref.substr(0, hash_pos);
        fragment = node->ref.substr(hash_pos + 1);
      } else {
        base_uri = node->ref;
      }

      // Helper: push base resource's dynamic anchors to scope, validate, pop
      auto validate_with_resource_scope = [&](const schema_node_ptr& target,
                                               const std::string& resource_id) {
        bool scope_pushed = false;
        if (dynamic_scope && !resource_id.empty()) {
          auto rit = ctx.resource_dynamic_anchors.find(resource_id);
          if (rit != ctx.resource_dynamic_anchors.end()) {
            dynamic_scope->push_back(&rit->second);
            scope_pushed = true;
          }
        }
        validate_node(target, value, path, ctx, errors, all_errors, dynamic_scope);
        if (scope_pushed) dynamic_scope->pop_back();
      };

      if (!base_uri.empty()) {
        // Resolve base URI to a resource via defs
        auto it = ctx.defs.find(base_uri);
        if (it != ctx.defs.end()) {
          schema_node_ptr target = it->second;
          if (!fragment.empty()) {
            if (fragment[0] == '/') {
              // JSON Pointer within the resource
              auto resolved = walk_json_pointer(target, fragment);
              if (resolved) {
                validate_with_resource_scope(resolved, base_uri);
                ref_resolved = true;
              }
            } else {
              // Anchor lookup within the resource
              auto resolved = find_anchor_in_resource(ctx, base_uri, fragment);
              if (resolved) {
                validate_with_resource_scope(resolved, base_uri);
                ref_resolved = true;
              }
            }
          } else {
            // No fragment, just the base resource (it pushes its own scope)
            validate_node(target, value, path, ctx, errors, all_errors, dynamic_scope);
            ref_resolved = true;
          }
        }
      } else if (!fragment.empty()) {
        // "#fragment" — no base URI
        if (fragment[0] == '/') {
          // JSON Pointer from root
          auto resolved = walk_json_pointer(ctx.root, fragment);
          if (resolved) {
            validate_node(resolved, value, path, ctx, errors, all_errors, dynamic_scope);
            ref_resolved = true;
          }
        } else {
          // Anchor lookup
          auto ait = ctx.anchors.find(fragment);
          if (ait != ctx.anchors.end()) {
            validate_node(ait->second, value, path, ctx, errors, all_errors, dynamic_scope);
            ref_resolved = true;
          }
        }
      }
    }
    // Fallback: try defs map directly (handles bare $id references like "list")
    if (!ref_resolved) {
      auto it = ctx.defs.find(node->ref);
      if (it != ctx.defs.end()) {
        validate_node(it->second, value, path, ctx, errors, all_errors, dynamic_scope);
        ref_resolved = true;
      }
    }
    // Fallback: relative URI resolution — match ref against defs keys by suffix
    if (!ref_resolved && !node->ref.empty() && node->ref[0] != '#') {
      std::string suffix = "/" + node->ref;
      for (const auto& [key, def_node] : ctx.defs) {
        if (key.size() >= suffix.size() &&
            key.compare(key.size() - suffix.size(), suffix.size(), suffix) == 0) {
          validate_node(def_node, value, path, ctx, errors, all_errors, dynamic_scope);
          ref_resolved = true;
          break;
        }
      }
    }
    if (!ref_resolved) {
      ATA_ERR(errors, error_code::ref_not_found, path,
                        "cannot resolve $ref: " + node->ref);
    }
  }

  // $dynamicRef — Draft 2020-12 dynamic scope resolution
  if (!node->dynamic_ref.empty()) {
    bool dref_resolved = false;

    // Parse the $dynamicRef value into base URI and fragment
    std::string dr_base;
    std::string dr_fragment;
    {
      size_t hash_pos = node->dynamic_ref.find('#');
      if (hash_pos != std::string::npos) {
        dr_base = node->dynamic_ref.substr(0, hash_pos);
        dr_fragment = node->dynamic_ref.substr(hash_pos + 1);
      } else {
        dr_base = node->dynamic_ref;
      }
    }

    // Helper: push base resource's dynamic anchors to scope temporarily
    auto push_resource_scope = [&](const std::string& resource_id) -> bool {
      if (dynamic_scope && !resource_id.empty()) {
        auto rit = ctx.resource_dynamic_anchors.find(resource_id);
        if (rit != ctx.resource_dynamic_anchors.end()) {
          dynamic_scope->push_back(&rit->second);
          return true;
        }
      }
      return false;
    };

    // If fragment is a JSON pointer (starts with /), resolve like $ref
    if (!dr_fragment.empty() && dr_fragment[0] == '/') {
      schema_node_ptr base_node = dr_base.empty() ? ctx.root : nullptr;
      if (!dr_base.empty()) {
        auto it = ctx.defs.find(dr_base);
        if (it != ctx.defs.end()) base_node = it->second;
      }
      if (base_node) {
        auto resolved = walk_json_pointer(base_node, dr_fragment);
        if (resolved) {
          bool dr_scope_pushed = push_resource_scope(dr_base);
          validate_node(resolved, value, path, ctx, errors, all_errors, dynamic_scope);
          if (dr_scope_pushed) dynamic_scope->pop_back();
          dref_resolved = true;
        }
      }
    }

    // If fragment is an anchor name (not a JSON pointer)
    if (!dref_resolved && !dr_fragment.empty() && dr_fragment[0] != '/') {
      std::string anchor_name = dr_fragment;

      // Initial resolution: find the anchor
      schema_node_ptr target = nullptr;

      if (!dr_base.empty()) {
        // Resolve base URI first, then find anchor in that resource
        auto it = ctx.defs.find(dr_base);
        if (it != ctx.defs.end()) {
          target = find_anchor_in_resource(ctx, dr_base, anchor_name);
        }
      } else {
        // No base URI — look up in flat anchors map
        auto ait = ctx.anchors.find(anchor_name);
        if (ait != ctx.anchors.end()) {
          target = ait->second;
        }
      }

      if (target) {
        // Check if the initially resolved target is itself a $dynamicAnchor
        // (the "bookend" requirement). Only do dynamic scope walk if the
        // initial target's resource has a $dynamicAnchor with this name.
        bool is_dynamic_at_initial = false;
        if (!dr_base.empty()) {
          // We resolved via a specific base URI
          auto rit = ctx.resource_dynamic_anchors.find(dr_base);
          if (rit != ctx.resource_dynamic_anchors.end() &&
              rit->second.count(anchor_name)) {
            is_dynamic_at_initial = true;
          }
        } else {
          // No base URI — check if ANY resource has this as $dynamicAnchor
          // and the target matches (i.e., the initially resolved node IS a
          // $dynamicAnchor node)
          for (const auto& [rid, rmap] : ctx.resource_dynamic_anchors) {
            auto ait2 = rmap.find(anchor_name);
            if (ait2 != rmap.end() && ait2->second == target) {
              is_dynamic_at_initial = true;
              break;
            }
          }
        }

        // Dynamic scope walk: find first override in dynamic scope
        if (is_dynamic_at_initial && dynamic_scope) {
          for (size_t i = 0; i < dynamic_scope->size(); ++i) {
            auto dit = (*dynamic_scope)[i]->find(anchor_name);
            if (dit != (*dynamic_scope)[i]->end()) {
              target = dit->second;
              break;
            }
          }
        }

        bool dr_scope_pushed = push_resource_scope(dr_base);
        validate_node(target, value, path, ctx, errors, all_errors, dynamic_scope);
        if (dr_scope_pushed) dynamic_scope->pop_back();
        dref_resolved = true;
      }
    }

    // Bare $dynamicRef without fragment (unusual, but handle it)
    if (!dref_resolved && dr_fragment.empty() && !dr_base.empty()) {
      auto it = ctx.defs.find(dr_base);
      if (it != ctx.defs.end()) {
        validate_node(it->second, value, path, ctx, errors, all_errors, dynamic_scope);
        dref_resolved = true;
      }
    }

    if (!dref_resolved) {
      ATA_ERR(errors, error_code::ref_not_found, path,
                        "cannot resolve $dynamicRef: " + node->dynamic_ref);
    }
  }

  // type
  if (node->type_mask) {
    if (!type_matches_mask(value, node->type_mask)) {
      if (verdict) {
        errors.push_back(validation_error{error_code::type_mismatch});
      } else {
        std::string expected;
        for (int b = 0; b < 7; ++b) {
          if (node->type_mask & (1u << b)) {
            if (!expected.empty()) expected += ", ";
            expected += json_type_name(static_cast<json_type>(b));
          }
        }
        std::string actual = std::string(type_of_sv(value));
        errors.push_back({error_code::type_mismatch, path,
                          "expected type " + expected + ", got " + actual,
                          expected, actual});
      }
      ATA_CHECK_EARLY();
    }
  }

  // enum — use pre-minified values (no re-parsing)
  if (node->has_enum) {
    std::string val_str = canonical_json(value);
    bool found = false;
    for (const auto& ev : node->enum_values_minified) {
      if (ev == val_str) {
        found = true;
        break;
      }
    }
    if (!found) {
      canonical_mismatch(value);
      ATA_ERR(errors, error_code::enum_mismatch, path,
                        "value not in enum");
    }
  }

  // const
  if (node->const_value_raw.has_value()) {
    std::string val_str = canonical_json(value);
    if (val_str != node->const_value_raw.value()) {
      canonical_mismatch(value);
      ATA_ERR(errors, error_code::const_mismatch, path,
                        "value does not match const");
      ATA_CHECK_EARLY();
    }
  }

  ATA_CHECK_EARLY();
  // Numeric validations
  auto vtype = value.type();
  if (is_number_type(vtype)) {
    double v = to_double(value);
    if (node->minimum.has_value() && v < node->minimum.value()) {
      ATA_ERR(errors, error_code::minimum_violation, path,
                        "value " + std::to_string(v) + " < minimum " +
                            std::to_string(node->minimum.value()));
    }
    if (node->maximum.has_value() && v > node->maximum.value()) {
      ATA_ERR(errors, error_code::maximum_violation, path,
                        "value " + std::to_string(v) + " > maximum " +
                            std::to_string(node->maximum.value()));
    }
    if (node->exclusive_minimum.has_value() &&
        v <= node->exclusive_minimum.value()) {
      ATA_ERR(errors, error_code::exclusive_minimum_violation, path,
                        "value must be > " +
                            std::to_string(node->exclusive_minimum.value()));
    }
    if (node->exclusive_maximum.has_value() &&
        v >= node->exclusive_maximum.value()) {
      ATA_ERR(errors, error_code::exclusive_maximum_violation, path,
                        "value must be < " +
                            std::to_string(node->exclusive_maximum.value()));
    }
    if (node->multiple_of.has_value()) {
      if (!multiple_of_ok(v, node->multiple_of.value())) {
        ATA_ERR(errors, error_code::multiple_of_violation, path,
                          "value not a multiple of " +
                              std::to_string(node->multiple_of.value()));
      }
    }
  }

  // String validations
  if (vtype == et::STRING) {
    std::string_view sv;
    type_checked(value.get(sv));
    uint64_t len = utf8_length(sv);

    if (node->min_length.has_value() && len < node->min_length.value()) {
      ATA_ERR(errors, error_code::min_length_violation, path,
                        "string length " + std::to_string(len) +
                            " < minLength " +
                            std::to_string(node->min_length.value()));
    }
    if (node->max_length.has_value() && len > node->max_length.value()) {
      ATA_ERR(errors, error_code::max_length_violation, path,
                        "string length " + std::to_string(len) +
                            " > maxLength " +
                            std::to_string(node->max_length.value()));
    }
#ifndef ATA_NO_RE2
    if (node->compiled_pattern) {
      if (!re2::RE2::PartialMatch(re2::StringPiece(sv.data(), sv.size()), *node->compiled_pattern)) {
        ATA_ERR(errors, error_code::pattern_mismatch, path,
                          "string does not match pattern: " +
                              node->pattern.value());
      }
    }
#endif

    if (node->format.has_value()) {
      if (!check_format_by_id(sv, node->format_id)) {
        ATA_ERR(errors, error_code::format_mismatch, path,
                          "string does not match format: " +
                              node->format.value());
      }
    }
  }

  // Array validations
  if (vtype == et::ARRAY) {
    dom::array arr; type_checked(value.get(arr));
    uint64_t arr_size = arr.size();
    if(arr_size == 0xFFFFFF) [[unlikely]]	{
      // Fallback for large arrays where size() saturates — count manually to avoid overflow
      arr_size = 0;
      for ([[maybe_unused]] auto _ : arr) ++arr_size;
    }

    if (node->min_items.has_value() && arr_size < node->min_items.value()) {
      ATA_ERR(errors, error_code::min_items_violation, path,
                        "array has " + std::to_string(arr_size) +
                            " items, minimum " +
                            std::to_string(node->min_items.value()));
    }
    if (node->max_items.has_value() && arr_size > node->max_items.value()) {
      ATA_ERR(errors, error_code::max_items_violation, path,
                        "array has " + std::to_string(arr_size) +
                            " items, maximum " +
                            std::to_string(node->max_items.value()));
    }

    if (node->unique_items) {
      bool has_dup = false;
      // Fast path: check if all items are the same simple type
      auto first_it = arr.begin();
      if (first_it != arr.end()) {
        auto first_type = (*first_it).type();
        bool all_same = true;
        for (auto item : arr) { if (item.type() != first_type) { all_same = false; break; } }
        if (all_same && first_type == et::STRING) {
          std::set<std::string_view> seen;
          for (auto item : arr) {
            std::string_view sv; type_checked(item.get(sv));
            if (!seen.insert(sv).second) { has_dup = true; break; }
          }
        } else if (all_same && is_number_type(first_type)) {
          std::set<double> seen;
          for (auto item : arr) {
            if (!seen.insert(to_double(item)).second) { has_dup = true; break; }
          }
        } else {
          std::set<std::string> seen;
          for (auto item : arr) {
            if (!seen.insert(canonical_json_marked(item)).second) { has_dup = true; break; }
          }
        }
      }
      if (has_dup) {
        ATA_ERR(errors, error_code::unique_items_violation, path,
                          "array contains duplicate items");
      }
    }

    // prefixItems + items (Draft 2020-12 semantics)
    {
      uint64_t idx = 0;
      for (auto item : arr) {
        // In first-error mode a failing item ends the walk here; every
        // further item was still visited and given an error with its own
        // copy of the path, memory a long key multiplied by the array.
        if (!all_errors && !errors.empty()) break;
        if (idx < node->prefix_items.size()) {
          if (verdict) validate_node(node->prefix_items[idx], item, path, ctx, errors, all_errors, dynamic_scope);
          else validate_node_at(node->prefix_items[idx], item, path, idx, ctx, errors, all_errors, dynamic_scope);
        } else if (node->items_schema) {
          if (verdict) validate_node(node->items_schema, item, path, ctx, errors, all_errors, dynamic_scope);
          else validate_node_at(node->items_schema, item, path, idx, ctx, errors, all_errors, dynamic_scope);
        }
        ++idx;
      }
    }

    // contains / minContains / maxContains
    if (node->contains_schema) {
      uint64_t match_count = 0;
      for (auto item : arr) {
        if (validate_fast(node->contains_schema, item, ctx)) ++match_count;
      }
      uint64_t min_c = node->min_contains.value_or(1);
      uint64_t max_c = node->max_contains.value_or(arr_size);
      if (match_count < min_c) {
        ATA_ERR(errors, error_code::min_items_violation, path,
                          "contains: " + std::to_string(match_count) +
                              " matches, minimum " + std::to_string(min_c));
      }
      if (match_count > max_c) {
        ATA_ERR(errors, error_code::max_items_violation, path,
                          "contains: " + std::to_string(match_count) +
                              " matches, maximum " + std::to_string(max_c));
      }
    }
  }

  // Object validations
  if (vtype == et::OBJECT) {
    dom::object obj; type_checked(value.get(obj));

    if (node->min_properties.has_value() || node->max_properties.has_value()) {
      // A name twice is counted twice here and once by JSON.parse: a minimum
      // the count reaches is asked of the first names, a maximum it passes of
      // every name.
      const uint64_t prop_count = dom_count(obj);
      if ((node->min_properties.has_value() && prop_count >= *node->min_properties &&
           !dom_distinct_at_least(obj, *node->min_properties)) ||
          (node->max_properties.has_value() && prop_count > *node->max_properties)) {
        if (dom_names_repeat(obj)) mark_needs_js();
      }
      if (node->min_properties.has_value() &&
          prop_count < node->min_properties.value()) {
        ATA_ERR(errors, error_code::min_properties_violation, path,
                          "object has " + std::to_string(prop_count) +
                              " properties, minimum " +
                              std::to_string(node->min_properties.value()));
      }
      if (node->max_properties.has_value() &&
          prop_count > node->max_properties.value()) {
        ATA_ERR(errors, error_code::max_properties_violation, path,
                          "object has " + std::to_string(prop_count) +
                              " properties, maximum " +
                              std::to_string(node->max_properties.value()));
      }
    }

    // required
    for (const auto& req : node->required) {
      dom::element dummy;
      if (obj[req].get(dummy) != SUCCESS) {
        ATA_ERR(errors, error_code::required_property_missing, path,
                          "missing required property: " + req);
      }
    }

    // properties + patternProperties + additionalProperties
    // JSON.parse keeps the last value of a name, and this reads each. While
    // every value passes that changes nothing; a value that fails is looked
    // for again in the rest of the object, and a later one leaves the
    // document to the JS path (tl_needs_js).
    const bool track_names = !node->properties.empty() || !node->pattern_properties.empty() ||
                             node->additional_properties_schema != nullptr;
    for (auto oit = obj.begin(); oit != obj.end(); ++oit) {
      if (!all_errors && !errors.empty()) break;
      std::string_view key = oit.key();
      dom::element val = oit.value();
      const size_t errors_before = errors.size();
      bool matched = false;
      // The value's own path is built only for a caller that reads the
      // errors (validate_node_at), as one concatenation: appending the parts
      // to a string kept for the name measured slower for that caller.
      const auto descend = [&](const schema_node_ptr& sub) ATA_LAMBDA_INLINE {
        if (verdict) validate_node(sub, val, path, ctx, errors, all_errors, dynamic_scope);
        else validate_node_at(sub, val, path, key, ctx, errors, all_errors, dynamic_scope);
      };

      // Check properties: a few names are compared one by one, which costs
      // less than hashing the key; many are looked up in the map.
      const schema_node_ptr* prop = nullptr;
      if (node->property_list.size() <= PROPERTY_LIST_MAX) {
        for (const auto& p : node->property_list) {
          if (p.first.size() == key.size() && std::memcmp(p.first.data(), key.data(), key.size()) == 0) { prop = &p.second; break; }
        }
      } else {
        auto it = node->properties.find(std::string(key));
        if (it != node->properties.end()) prop = &it->second;
      }
      if (prop) {
        descend(*prop);
        matched = true;
      }

      // Check patternProperties (use cached compiled regex)
      for (const auto& pp : node->pattern_properties) {
#ifndef ATA_NO_RE2
        if (pp.compiled && re2::RE2::PartialMatch(re2::StringPiece(key.data(), key.size()), *pp.compiled)) {
          descend(pp.schema);
          matched = true;
        }
#endif
      }

      // additionalProperties (only if not matched by properties or patternProperties)
      if (!matched) {
        if (node->additional_properties_bool.has_value() &&
            !node->additional_properties_bool.value()) {
          ATA_ERR(errors, error_code::additional_property_not_allowed, path,
               "additional property not allowed: " + std::string(key));
        } else if (node->additional_properties_schema) {
          descend(node->additional_properties_schema);
        }
      }
      if (track_names && errors.size() > errors_before) [[unlikely]] dom_fail_repeat(obj, key);
    }
    // propertyNames — validate key as string directly when possible
    if (node->property_names_schema) {
      auto pn = node->property_names_schema;
      if (pn->boolean_schema.has_value()) {
        // `propertyNames: false` admits no name at all; it read as a string
        // schema with no constraints and admitted every one.
        if (!*pn->boolean_schema) {
          for (auto [key, val] : obj) {
            ATA_ERR(errors, error_code::additional_property_not_allowed, path,
                              "propertyNames: no property name is allowed: " + std::string(key));
            if (!all_errors) break;
          }
        }
      } else {
      bool string_only = pn->ref.empty() && pn->all_of.empty() &&
          pn->any_of.empty() && pn->one_of.empty() && !pn->not_schema &&
          !pn->if_schema && pn->enum_values_minified.empty() &&
          !pn->const_value_raw.has_value();
      if (string_only) {
        // Fast path: validate string constraints on key directly
        for (auto [key, val] : obj) {
          std::string_view key_sv(key);
          if (pn->type_mask && !(pn->type_mask & json_type_bit(json_type::string))) {
            ATA_ERR(errors, error_code::type_mismatch, path,
                              "propertyNames: key is string but schema requires different type");
            continue;
          }
          uint64_t len = utf8_length(key_sv);
          if (pn->min_length.has_value() && len < pn->min_length.value()) {
            ATA_ERR(errors, error_code::min_length_violation, path,
                              "propertyNames: key too short: " + std::string(key_sv));
          }
          if (pn->max_length.has_value() && len > pn->max_length.value()) {
            ATA_ERR(errors, error_code::max_length_violation, path,
                              "propertyNames: key too long: " + std::string(key_sv));
          }
#ifndef ATA_NO_RE2
          if (pn->compiled_pattern) {
            if (!re2::RE2::PartialMatch(re2::StringPiece(key_sv.data(), key_sv.size()), *pn->compiled_pattern)) {
              ATA_ERR(errors, error_code::pattern_mismatch, path,
                                "propertyNames: key does not match pattern: " + std::string(key_sv));
            }
          }
#endif
          if (pn->format.has_value() && !check_format_by_id(key_sv, pn->format_id)) {
            ATA_ERR(errors, error_code::format_mismatch, path,
                              "propertyNames: key does not match format: " + std::string(key_sv));
          }
        }
      } else {
        // Fallback: parse key as JSON string element
        for (auto [key, val] : obj) {
          std::string key_json = json_quote(key);
          auto key_result = tl_dom_key_parser().parse(key_json);
          if (!key_result.error()) {
            validate_node(pn, key_result.value_unsafe(), path, ctx, errors, all_errors, dynamic_scope);
          } else {
            ATA_ERR(errors, error_code::invalid_json, path,
                              "propertyNames: property name could not be checked: " + std::string(key));
          }
          if (!all_errors && !errors.empty()) break;
        }
      }
      }
    }

    // dependentRequired
    for (const auto& [prop, deps] : node->dependent_required) {
      dom::element dummy;
      if (obj[prop].get(dummy) == SUCCESS) {
        for (const auto& dep : deps) {
          dom::element dep_dummy;
          if (obj[dep].get(dep_dummy) != SUCCESS) {
            ATA_ERR(errors, error_code::required_property_missing, path,
                              "property '" + prop + "' requires '" + dep +
                                  "' to be present");
          }
        }
      }
    }

    // dependentSchemas
    for (const auto& [prop, schema] : node->dependent_schemas) {
      dom::element dummy;
      if (obj[prop].get(dummy) == SUCCESS) {
        validate_node(schema, value, path, ctx, errors, all_errors, dynamic_scope);
      }
    }
  }

  // allOf
  if (!node->all_of.empty()) {
    for (const auto& sub : node->all_of) {
      if (verdict) { validate_node(sub, value, path, ctx, errors, all_errors, dynamic_scope); continue; }
      std::vector<validation_error> sub_errors;
      validate_node(sub, value, path, ctx, sub_errors, all_errors, dynamic_scope);
      if (!sub_errors.empty()) {
        ATA_ERR(errors, error_code::all_of_failed, path,
                          "allOf subschema failed");
        errors.insert(errors.end(), sub_errors.begin(), sub_errors.end());
      }
    }
  }

  // anyOf
  if (!node->any_of.empty()) {
    bool any_valid = false;
    for (const auto& sub : node->any_of) {
      branch_errors sub_errors(verdict, errors);
      validate_node(sub, value, path, ctx, sub_errors.sink(), all_errors, dynamic_scope);
      if (sub_errors.passed()) {
        any_valid = true;
        break;
      }
    }
    if (!any_valid) {
      ATA_ERR(errors, error_code::any_of_failed, path,
                        "no anyOf subschema matched");
    }
  }

  // oneOf
  if (!node->one_of.empty()) {
    int match_count = 0;
    for (const auto& sub : node->one_of) {
      branch_errors sub_errors(verdict, errors);
      validate_node(sub, value, path, ctx, sub_errors.sink(), all_errors, dynamic_scope);
      if (sub_errors.passed()) ++match_count;
    }
    if (match_count != 1) {
      ATA_ERR(errors, error_code::one_of_failed, path,
                        "expected exactly one oneOf match, got " +
                            std::to_string(match_count));
    }
  }

  // not
  if (node->not_schema) {
    branch_errors sub_errors(verdict, errors);
    validate_node(node->not_schema, value, path, ctx, sub_errors.sink(), all_errors, dynamic_scope);
    if (sub_errors.passed()) {
      ATA_ERR(errors, error_code::not_failed, path,
                        "value should not match 'not' schema");
    }
  }

  // if/then/else
  if (node->if_schema) {
    branch_errors if_errors(verdict, errors);
    validate_node(node->if_schema, value, path, ctx, if_errors.sink(), all_errors, dynamic_scope);
    if (if_errors.passed()) {
      // if passed → validate then
      if (node->then_schema) {
        validate_node(node->then_schema, value, path, ctx, errors, all_errors, dynamic_scope);
      }
    } else {
      // if failed → validate else
      if (node->else_schema) {
        validate_node(node->else_schema, value, path, ctx, errors, all_errors, dynamic_scope);
      }
    }
  }

  if (pushed_scope) dynamic_scope->pop_back();
}

// Fast boolean-only tree walker — stripped of all error collection.
// No std::string allocation, no path tracking, no error messages.
// Returns true if valid. Uses [[likely]]/[[unlikely]] branch hints.
static bool validate_fast(const schema_node_ptr& node,
                           dom::element value,
                           const compiled_schema& ctx) {
  if (!node) [[unlikely]] return true;

  // Rejected past the depth limit, as validate_node does.
  DepthGuard guard;
  if (guard.overflow) [[unlikely]] return false;

  if (node->boolean_schema.has_value()) [[unlikely]]
    return node->boolean_schema.value();

  // $dynamicRef — bail to tree walker
  if (!node->dynamic_ref.empty()) [[unlikely]] return false;

  // $ref
  if (!node->ref.empty()) [[unlikely]] {
    auto it = ctx.defs.find(node->ref);
    if (it != ctx.defs.end()) {
      if (!validate_fast(it->second, value, ctx)) return false;
    } else if (node->ref.size() > 1 && node->ref[0] == '#' && node->ref[1] != '/') {
      auto ait = ctx.anchors.find(node->ref.substr(1));
      if (ait != ctx.anchors.end()) {
        if (!validate_fast(ait->second, value, ctx)) return false;
      } else {
        return false;
      }
    } else if (node->ref == "#" && ctx.root) {
      if (!validate_fast(ctx.root, value, ctx)) return false;
    } else {
      return false;
    }
  }

  // type
  if (node->type_mask) {
    if (!type_matches_mask(value, node->type_mask)) [[unlikely]] return false;
  }

  // enum
  if (node->has_enum) {
    auto val_str = canonical_json(value);
    bool found = false;
    for (const auto& ev : node->enum_values_minified) {
      if (ev == val_str) { found = true; break; }
    }
    if (!found) [[unlikely]] { canonical_mismatch(value); return false; }
  }

  // const
  if (node->const_value_raw.has_value()) {
    if (canonical_json(value) != node->const_value_raw.value()) [[unlikely]] { canonical_mismatch(value); return false; }
  }

  auto vtype = value.type();

  // Numeric
  if (is_number_type(vtype)) {
    double v = to_double(value);
    if (node->minimum.has_value() && v < node->minimum.value()) return false;
    if (node->maximum.has_value() && v > node->maximum.value()) return false;
    if (node->exclusive_minimum.has_value() && v <= node->exclusive_minimum.value()) return false;
    if (node->exclusive_maximum.has_value() && v >= node->exclusive_maximum.value()) return false;
    if (node->multiple_of.has_value()) {
      if (!multiple_of_ok(v, node->multiple_of.value())) return false;
    }
  }

  // String
  if (vtype == et::STRING) {
    std::string_view sv;
    type_checked(value.get(sv));
    uint64_t len = utf8_length(sv);
    if (node->min_length.has_value() && len < node->min_length.value()) return false;
    if (node->max_length.has_value() && len > node->max_length.value()) return false;
#ifndef ATA_NO_RE2
    if (node->compiled_pattern) {
      if (!re2::RE2::PartialMatch(re2::StringPiece(sv.data(), sv.size()), *node->compiled_pattern))
        return false;
    }
#endif
    if (node->format.has_value() && !check_format_by_id(sv, node->format_id)) return false;
  }

  // Array
  if (vtype == et::ARRAY) {
    dom::array arr; type_checked(value.get(arr));
    uint64_t arr_size = arr.size();
    if(arr_size == 0xFFFFFF) [[unlikely]]	{
      // Fallback for large arrays where size() saturates — count manually to avoid overflow
      arr_size = 0;
      for ([[maybe_unused]] auto _ : arr) ++arr_size;
    }

    if (node->min_items.has_value() && arr_size < node->min_items.value()) return false;
    if (node->max_items.has_value() && arr_size > node->max_items.value()) return false;

    if (node->unique_items) {
      auto first_it = arr.begin();
      if (first_it != arr.end()) {
        auto first_type = (*first_it).type();
        bool all_same = true;
        for (auto item : arr) { if (item.type() != first_type) { all_same = false; break; } }
        if (all_same && first_type == et::STRING) {
          std::set<std::string_view> seen;
          for (auto item : arr) { std::string_view sv; type_checked(item.get(sv)); if (!seen.insert(sv).second) return false; }
        } else if (all_same && is_number_type(first_type)) {
          std::set<double> seen;
          for (auto item : arr) { if (!seen.insert(to_double(item)).second) return false; }
        } else {
          std::set<std::string> seen;
          for (auto item : arr) { if (!seen.insert(canonical_json_marked(item)).second) return false; }
        }
      }
    }

    { uint64_t idx = 0;
      for (auto item : arr) {
        if (idx < node->prefix_items.size()) {
          if (!validate_fast(node->prefix_items[idx], item, ctx)) return false;
        } else if (node->items_schema) {
          if (!validate_fast(node->items_schema, item, ctx)) return false;
        }
        ++idx;
      }
    }

    if (node->contains_schema) {
      uint64_t match_count = 0;
      for (auto item : arr) {
        if (validate_fast(node->contains_schema, item, ctx)) ++match_count;
      }
      uint64_t min_c = node->min_contains.value_or(1);
      uint64_t max_c = node->max_contains.value_or(arr_size);
      if (match_count < min_c || match_count > max_c) return false;
    }
  }

  // Object
  if (vtype == et::OBJECT) {
    dom::object obj; type_checked(value.get(obj));

    if (node->min_properties.has_value() || node->max_properties.has_value()) {
      uint64_t n = 0;
      for ([[maybe_unused]] auto _ : obj) ++n;
      if (node->min_properties.has_value() && n < node->min_properties.value()) return false;
      if (node->max_properties.has_value() && n > node->max_properties.value()) return false;
    }

    for (const auto& req : node->required) {
      dom::element d;
      if (obj[req].get(d) != SUCCESS) [[unlikely]] return false;
    }

    for (auto [key, val] : obj) {
      std::string_view key_sv(key);
      bool matched = false;

      auto it = node->properties.find(std::string(key_sv));
      if (it != node->properties.end()) {
        if (!validate_fast(it->second, val, ctx)) return false;
        matched = true;
      }

      for (const auto& pp : node->pattern_properties) {
#ifndef ATA_NO_RE2
        if (pp.compiled && re2::RE2::PartialMatch(
            re2::StringPiece(key_sv.data(), key_sv.size()), *pp.compiled)) {
          if (!validate_fast(pp.schema, val, ctx)) return false;
          matched = true;
        }
#endif
      }

      if (!matched) {
        if (node->additional_properties_bool.has_value() &&
            !node->additional_properties_bool.value()) return false;
        if (node->additional_properties_schema &&
            !validate_fast(node->additional_properties_schema, val, ctx)) return false;
      }
    }

    if (node->property_names_schema) {
      auto pn = node->property_names_schema;
      for (auto [key, val] : obj) {
        if (pn->boolean_schema.has_value()) { if (!*pn->boolean_schema) return false; continue; }
        auto kr = tl_dom_key_parser().parse(json_quote(key));
        if (kr.error() || !validate_fast(pn, kr.value_unsafe(), ctx)) return false;
      }
    }

    for (const auto& [prop, deps] : node->dependent_required) {
      dom::element d;
      if (obj[prop].get(d) == SUCCESS) {
        for (const auto& dep : deps) {
          dom::element dd;
          if (obj[dep].get(dd) != SUCCESS) return false;
        }
      }
    }

    for (const auto& [prop, schema] : node->dependent_schemas) {
      dom::element d;
      if (obj[prop].get(d) == SUCCESS) {
        if (!validate_fast(schema, value, ctx)) return false;
      }
    }
  }

  // allOf
  for (const auto& sub : node->all_of) {
    if (!validate_fast(sub, value, ctx)) return false;
  }

  // anyOf
  if (!node->any_of.empty()) {
    bool any = false;
    for (const auto& sub : node->any_of) {
      if (validate_fast(sub, value, ctx)) { any = true; break; }
    }
    if (!any) return false;
  }

  // oneOf
  if (!node->one_of.empty()) {
    int n = 0;
    for (const auto& sub : node->one_of) {
      if (validate_fast(sub, value, ctx)) ++n;
      if (n > 1) return false;
    }
    if (n != 1) return false;
  }

  // not
  if (node->not_schema) {
    if (validate_fast(node->not_schema, value, ctx)) return false;
  }

  // if/then/else
  if (node->if_schema) {
    if (validate_fast(node->if_schema, value, ctx)) {
      if (node->then_schema && !validate_fast(node->then_schema, value, ctx)) return false;
    } else {
      if (node->else_schema && !validate_fast(node->else_schema, value, ctx)) return false;
    }
  }

  return true;
}

// --- Codegen compiler ---
static void cg_compile(const schema_node* n, cg::plan& p,
                        std::vector<cg::ins>& out) {
  if (!n) return;
  if (n->boolean_schema.has_value()) {
    // A false schema rejects everything. It was lowered to EXPECT_NULL,
    // which accepted null.
    if (!*n->boolean_schema) out.push_back({cg::op::FAIL});
    return;
  }
  if (n->has_enum && n->enum_values_minified.empty()) { out.push_back({cg::op::FAIL}); return; }
  // Composition fallback. A count above what the 32-bit operand holds goes
  // the same way: narrowing it wrapped minItems 4294967296 to 0.
  auto wide = [](const std::optional<uint64_t>& o) { return o.has_value() && *o > 0xFFFFFFFFull; };
  if (!n->ref.empty() || !n->dynamic_ref.empty() || !n->all_of.empty() ||
      !n->any_of.empty() || !n->one_of.empty() || n->not_schema ||
      n->if_schema ||
      wide(n->min_length) || wide(n->max_length) || wide(n->min_items) ||
      wide(n->max_items) || wide(n->min_properties) || wide(n->max_properties)) {
    uintptr_t ptr = reinterpret_cast<uintptr_t>(n);
    out.push_back({cg::op::COMPOSITION, (uint32_t)(ptr & 0xFFFFFFFF),
                   (uint32_t)((ptr >> 32) & 0xFFFFFFFF)});
    return;
  }
  // Type
  if (n->type_mask) {
    int popcount = __builtin_popcount(n->type_mask);
    if (popcount == 1) {
      // Single type — emit specific opcode
      for (int b = 0; b < 7; ++b) {
        if (n->type_mask & (1u << b)) {
          switch (static_cast<json_type>(b)) {
            case json_type::object:     out.push_back({cg::op::EXPECT_OBJECT}); break;
            case json_type::array:      out.push_back({cg::op::EXPECT_ARRAY}); break;
            case json_type::string:     out.push_back({cg::op::EXPECT_STRING}); break;
            case json_type::number:     out.push_back({cg::op::EXPECT_NUMBER}); break;
            case json_type::integer:    out.push_back({cg::op::EXPECT_INTEGER}); break;
            case json_type::boolean:    out.push_back({cg::op::EXPECT_BOOLEAN}); break;
            case json_type::null_value: out.push_back({cg::op::EXPECT_NULL}); break;
          }
          break;
        }
      }
    } else {
      uint32_t i = (uint32_t)p.type_masks.size();
      p.type_masks.push_back(n->type_mask);
      out.push_back({cg::op::EXPECT_TYPE_MULTI, i});
    }
  }
  // Enum
  if (!n->enum_values_minified.empty()) {
    bool all_str = true;
    for (auto& e : n->enum_values_minified)
      if (e.empty() || e[0]!='"') { all_str=false; break; }
    uint32_t i = (uint32_t)p.enum_sets.size();
    p.enum_sets.push_back(n->enum_values_minified);
    out.push_back({all_str ? cg::op::CHECK_ENUM_STR : cg::op::CHECK_ENUM, i});
  }
  if (n->const_value_raw.has_value()) {
    uint32_t i=(uint32_t)p.strings.size();
    p.strings.push_back(*n->const_value_raw);
    out.push_back({cg::op::CHECK_CONST, i});
  }
  // Numeric
  if (n->minimum.has_value()) { uint32_t i=(uint32_t)p.doubles.size(); p.doubles.push_back(*n->minimum); out.push_back({cg::op::CHECK_MINIMUM,i}); }
  if (n->maximum.has_value()) { uint32_t i=(uint32_t)p.doubles.size(); p.doubles.push_back(*n->maximum); out.push_back({cg::op::CHECK_MAXIMUM,i}); }
  if (n->exclusive_minimum.has_value()) { uint32_t i=(uint32_t)p.doubles.size(); p.doubles.push_back(*n->exclusive_minimum); out.push_back({cg::op::CHECK_EX_MINIMUM,i}); }
  if (n->exclusive_maximum.has_value()) { uint32_t i=(uint32_t)p.doubles.size(); p.doubles.push_back(*n->exclusive_maximum); out.push_back({cg::op::CHECK_EX_MAXIMUM,i}); }
  if (n->multiple_of.has_value()) { uint32_t i=(uint32_t)p.doubles.size(); p.doubles.push_back(*n->multiple_of); out.push_back({cg::op::CHECK_MULTIPLE_OF,i}); }
  // String
  if (n->min_length.has_value()) out.push_back({cg::op::CHECK_MIN_LENGTH,(uint32_t)*n->min_length});
  if (n->max_length.has_value()) out.push_back({cg::op::CHECK_MAX_LENGTH,(uint32_t)*n->max_length});
#ifndef ATA_NO_RE2
  if (n->compiled_pattern) { uint32_t i=(uint32_t)p.regexes.size(); p.regexes.push_back(n->compiled_pattern); out.push_back({cg::op::CHECK_PATTERN,i}); }
#endif
  if (n->format.has_value()) {
    uint32_t i=(uint32_t)p.format_ids.size();
    p.format_ids.push_back(n->format_id);
    out.push_back({cg::op::CHECK_FORMAT,i});
  }
  // Array
  if (n->min_items.has_value()) out.push_back({cg::op::CHECK_MIN_ITEMS,(uint32_t)*n->min_items});
  if (n->max_items.has_value()) out.push_back({cg::op::CHECK_MAX_ITEMS,(uint32_t)*n->max_items});
  if (n->unique_items) out.push_back({cg::op::CHECK_UNIQUE_ITEMS});
  if (n->items_schema) {
    uint32_t si=(uint32_t)p.subs.size();
    p.subs.emplace_back();
    std::vector<cg::ins> sub_code;
    cg_compile(n->items_schema.get(), p, sub_code);
    sub_code.push_back({cg::op::END});
    p.subs[si] = std::move(sub_code);
    out.push_back({cg::op::ARRAY_ITEMS, si});
  }
  // Object
  for (auto& r : n->required) { uint32_t i=(uint32_t)p.strings.size(); p.strings.push_back(r); out.push_back({cg::op::CHECK_REQUIRED,i}); }
  if (n->min_properties.has_value()) out.push_back({cg::op::CHECK_MIN_PROPS,(uint32_t)*n->min_properties});
  if (n->max_properties.has_value()) out.push_back({cg::op::CHECK_MAX_PROPS,(uint32_t)*n->max_properties});
  // additional_properties_schema requires tree walker — bail out to COMPOSITION
  if (n->additional_properties_schema) {
    out.push_back({cg::op::COMPOSITION, 0, 0});
    return;
  }
  if (!n->properties.empty() || (n->additional_properties_bool.has_value() && !*n->additional_properties_bool)) {
    out.push_back({cg::op::OBJ_PROPS_START});
    if (n->additional_properties_bool.has_value() && !*n->additional_properties_bool)
      out.push_back({cg::op::CHECK_NO_ADDITIONAL});
    for (auto& [name, schema] : n->properties) {
      uint32_t ni=(uint32_t)p.strings.size(); p.strings.push_back(name);
      uint32_t si=(uint32_t)p.subs.size();
      p.subs.emplace_back();
      std::vector<cg::ins> sub_code;
      cg_compile(schema.get(), p, sub_code);
      sub_code.push_back({cg::op::END});
      p.subs[si] = std::move(sub_code);
      out.push_back({cg::op::OBJ_PROP, ni, si});
    }
    out.push_back({cg::op::OBJ_PROPS_END});
  }
}

// --- Codegen executor ---

// What is_valid_prepadded hands cg_exec as `undecidable`: the flag first,
// then the objects and names whose value failed, innermost first, so a
// rejection can ask each of them whether the name comes twice (JSON.parse
// keeps the last value, and another may pass). A store on the failing path
// costs the loop nothing measurable; a call there cost it several percent.
struct cg_io {
  bool undecidable = false;  // first: cg_exec is handed a pointer to it
  uint8_t n = 0;
  bool overflow = false;
  struct failed { dom::object o; std::string_view key; } at[8];
};

static bool cg_exec(const cg::plan& p, const std::vector<cg::ins>& code,
                     dom::element value, bool* undecidable = nullptr) {
  auto t = value.type();
  bool t_numeric = is_number_type(t);
  double t_dval = t_numeric ? to_double(value) : 0.0;
  for (size_t i=0; i<code.size(); ++i) {
    auto& c = code[i];
    switch(c.o) {
    case cg::op::END: return true;
    case cg::op::EXPECT_OBJECT: if(t!=et::OBJECT) return false; break;
    case cg::op::EXPECT_ARRAY: if(t!=et::ARRAY) return false; break;
    case cg::op::EXPECT_STRING: if(t!=et::STRING) return false; break;
    case cg::op::EXPECT_NUMBER: if(!t_numeric||!std::isfinite(t_dval)) return false; break; // Infinity: value_type_mask
    case cg::op::EXPECT_INTEGER: if(!t_numeric||!is_integral(t_dval)) return false; break;
    case cg::op::EXPECT_BOOLEAN: if(t!=et::BOOL) return false; break;
    case cg::op::EXPECT_NULL: if(t!=et::NULL_VALUE) return false; break;
    case cg::op::EXPECT_TYPE_MULTI: {
      if(!(value_type_mask(value) & p.type_masks[c.a])) return false;
      break;
    }
    case cg::op::CHECK_MINIMUM: if(t_numeric&&t_dval<p.doubles[c.a])return false; break;
    case cg::op::CHECK_MAXIMUM: if(t_numeric&&t_dval>p.doubles[c.a])return false; break;
    case cg::op::CHECK_EX_MINIMUM: if(t_numeric&&t_dval<=p.doubles[c.a])return false; break;
    case cg::op::CHECK_EX_MAXIMUM: if(t_numeric&&t_dval>=p.doubles[c.a])return false; break;
    case cg::op::CHECK_MULTIPLE_OF: if(t_numeric&&!multiple_of_ok(t_dval,p.doubles[c.a]))return false; break;
    case cg::op::CHECK_MIN_LENGTH: if(t==et::STRING){std::string_view sv;type_checked(value.get(sv));if(utf8_length(sv)<c.a)return false;} break;
    case cg::op::CHECK_MAX_LENGTH: if(t==et::STRING){std::string_view sv;type_checked(value.get(sv));if(utf8_length(sv)>c.a)return false;} break;
#ifndef ATA_NO_RE2
    case cg::op::CHECK_PATTERN: if(t==et::STRING){std::string_view sv;type_checked(value.get(sv));if(!re2::RE2::PartialMatch(re2::StringPiece(sv.data(),sv.size()),*p.regexes[c.a]))return false;} break;
#else
    case cg::op::CHECK_PATTERN: break;
#endif
    case cg::op::CHECK_FORMAT: if(t==et::STRING){std::string_view sv;type_checked(value.get(sv));if(!check_format_by_id(sv,p.format_ids[c.a]))return false;} break;
    case cg::op::CHECK_MIN_ITEMS: if(t==et::ARRAY){dom::array a;type_checked(value.get(a));uint64_t s=0;for([[maybe_unused]]auto _:a)++s;if(s<c.a)return false;} break;
    case cg::op::CHECK_MAX_ITEMS: if(t==et::ARRAY){dom::array a;type_checked(value.get(a));uint64_t s=0;for([[maybe_unused]]auto _:a)++s;if(s>c.a)return false;} break;
    case cg::op::CHECK_UNIQUE_ITEMS: if(t==et::ARRAY){dom::array a;type_checked(value.get(a));std::set<std::string> seen;for(auto x:a)if(!seen.insert(canonical_json_marked(x)).second)return false;} break;
    case cg::op::ARRAY_ITEMS: if(t==et::ARRAY){dom::array a;type_checked(value.get(a));for(auto x:a)if(!cg_exec(p,p.subs[c.a],x,undecidable))return false;} break;
    case cg::op::CHECK_REQUIRED: if(t==et::OBJECT){dom::object o;type_checked(value.get(o));dom::element d;if(o[p.strings[c.a]].get(d)!=SUCCESS)return false;} break;
    // A name twice is counted twice here and once by JSON.parse: a minimum
    // the count reaches is asked of the first names, a maximum it passes of
    // every name.
    case cg::op::CHECK_MIN_PROPS: if(t==et::OBJECT){dom::object o;type_checked(value.get(o));if(dom_count(o)<c.a)return false;if(!dom_distinct_at_least(o,c.a)&&dom_names_repeat(o)){mark_needs_js();return false;}} break;
    case cg::op::CHECK_MAX_PROPS: if(t==et::OBJECT){dom::object o;type_checked(value.get(o));if(dom_count(o)>c.a){if(dom_names_repeat(o))mark_needs_js();return false;}} break;
    case cg::op::OBJ_PROPS_START: if(t==et::OBJECT){
      dom::object o; type_checked(value.get(o));
      // collect prop defs
      struct pd{std::string_view nm;uint32_t si;};
      std::vector<pd> props; bool no_add=false;
      size_t j=i+1;
      for(;j<code.size()&&code[j].o!=cg::op::OBJ_PROPS_END;++j){
        if(code[j].o==cg::op::OBJ_PROP) props.push_back({p.strings[code[j].a],code[j].b});
        else if(code[j].o==cg::op::CHECK_NO_ADDITIONAL) no_add=true;
      }
      // JSON.parse keeps the last value of a name, and this reads each. While
      // every value passes that changes nothing; a value that fails is noted
      // (cg_io) for the caller to ask whether its name comes again.
      for(auto [key,val]:o){
        bool matched=false;
        for(auto& pp:props){if(key==pp.nm){if(!cg_exec(p,p.subs[pp.si],val,undecidable)){
          if(undecidable){auto* io=reinterpret_cast<cg_io*>(undecidable); if(io->n<8) io->at[io->n++]={o,key}; else io->overflow=true;}
          return false;}matched=true;break;}}
        if(!matched&&no_add)return false;
      }
      i=j; break;
    } else { /* skip to OBJ_PROPS_END */ size_t j=i+1; for(;j<code.size()&&code[j].o!=cg::op::OBJ_PROPS_END;++j) {} i=j; } break;
    case cg::op::OBJ_PROP: case cg::op::OBJ_PROPS_END: case cg::op::CHECK_NO_ADDITIONAL: break;
    // The string fast paths compare the value's bytes with the enum entry between its quotes. The
    // entry is JSON text, escaped, and the value is not, so `a\"b` (with a backslash) read the same
    // as the entry for a"b. They only take entries with no escape in them, where the two are the
    // same bytes; the rest are compared as canonical text below.
    case cg::op::CHECK_ENUM_STR: {
      auto& es=p.enum_sets[c.a]; bool f=false;
      if(t==et::STRING){std::string_view sv;type_checked(value.get(sv));for(auto& e:es)if(e.size()==sv.size()+2&&e[0]=='"'&&e.back()=='"'&&e.find('\\')==std::string::npos&&e.compare(1,sv.size(),sv)==0){f=true;break;}}
      if(!f){std::string v=canonical_json(value);for(auto& e:es)if(e==v){f=true;break;}if(!f)canonical_mismatch(value);}
      if(!f)return false;
      break;
    }
    case cg::op::CHECK_ENUM: {
      auto& es=p.enum_sets[c.a]; bool f=false;
      if(t==et::STRING){std::string_view sv;type_checked(value.get(sv));for(auto& e:es)if(e.size()==sv.size()+2&&e[0]=='"'&&e.back()=='"'&&e.find('\\')==std::string::npos&&e.compare(1,sv.size(),sv)==0){f=true;break;}}
      if(!f&&value.is<int64_t>()){int64_t v=0;type_checked(value.get(v));auto s=std::to_string(v);for(auto& e:es)if(e==s){f=true;break;}}
      if(!f){std::string v=canonical_json(value);for(auto& e:es)if(e==v){f=true;break;}if(!f)canonical_mismatch(value);}
      if(!f)return false;
      break;
    }
    case cg::op::CHECK_CONST: if(canonical_json(value)!=p.strings[c.a]){canonical_mismatch(value);return false;} break;
    case cg::op::FAIL: return false;
    case cg::op::COMPOSITION:
      if (undecidable) *undecidable = true;
      return false; // fallback to tree walker
    }
  }
  return true;
}

// Determine if a codegen plan can use On Demand (no enum/const/uniqueItems)
static bool plan_supports_ondemand(const cg::plan& p) {
  // Property names are matched against raw key bytes on this path
  // (find_field_unordered), which is right only when a name is spelled the
  // same escaped and unescaped. Strings here are otherwise only read by
  // opcodes that already decline On Demand.
  for (auto& str : p.strings)
    for (unsigned char ch : str)
      if (ch == '"' || ch == '\\' || ch < 0x20) return false;
  for (auto& c : p.code) {
    if (c.o == cg::op::CHECK_UNIQUE_ITEMS || c.o == cg::op::CHECK_ENUM_STR ||
        c.o == cg::op::CHECK_ENUM || c.o == cg::op::CHECK_CONST ||
        c.o == cg::op::COMPOSITION)
      return false;
  }
  // Also check sub-plans
  for (auto& sub : p.subs) {
    for (auto& c : sub) {
      if (c.o == cg::op::CHECK_UNIQUE_ITEMS || c.o == cg::op::CHECK_ENUM_STR ||
          c.o == cg::op::CHECK_ENUM || c.o == cg::op::CHECK_CONST ||
          c.o == cg::op::COMPOSITION)
        return false;
    }
  }
  return true;
}

// Free padding: check if buffer is near a page boundary
// On modern systems, pages are at least 4096 bytes. If we're far enough
// from the end of a page, we can read 64 bytes beyond without a fault.
static long get_page_size() {
#ifdef _WIN32
  SYSTEM_INFO si; GetSystemInfo(&si); return si.dwPageSize;
#else
  static long ps = sysconf(_SC_PAGESIZE);
  return ps;
#endif
}

static bool near_page_boundary(const char* buf, size_t len) {
  return ((reinterpret_cast<uintptr_t>(buf + len - 1) % get_page_size())
          + REQUIRED_PADDING >= static_cast<uintptr_t>(get_page_size()));
}

// Free padding (Lemire's trick): tell simdjson it may read past the end of the
// document, because a buffer that does not finish near a page boundary has
// readable bytes after it and simdjson only uses them as padding.
//
// It is sound only for a buffer this library owns. For one handed in by a
// caller those bytes belong to somebody else: the read does not fault, which
// is the point of the page check, but it is still a read past the end of the
// caller's allocation. AddressSanitizer reports it, so anyone who fuzzes or
// sanitizes an application built on ata sees a heap-buffer-overflow inside
// simdjson and has no way to tell it is deliberate. `validate()` used this on
// the caller's own buffer, which is how the fuzz targets in fuzz/ found it.
//
// Use this only where the padding genuinely exists. Where it does not,
// `padded_copy` below costs one memcpy, which is small next to parsing the
// document that follows it.
static simdjson::padded_string_view get_free_padded_view(
    const char* data, size_t length, simdjson::padded_string& fallback) {
  if (near_page_boundary(data, length)) {
    // Rare: near page boundary, must copy
    fallback = simdjson::padded_string(data, length);
    return fallback;
  }
  // Common: free padding available, zero-copy
  return simdjson::padded_string_view(data, length, length + REQUIRED_PADDING);
}

// A view over a padded copy of the caller's document, reusing one buffer per
// thread so a steady stream of documents allocates nothing after the first.
static simdjson::padded_string_view padded_copy(const char* data, size_t length) {
  thread_local std::string tl_owned;
  const size_t needed = length + REQUIRED_PADDING;
  if (tl_owned.size() < needed) tl_owned.resize(needed);
  std::memcpy(tl_owned.data(), data, length);
  std::memset(tl_owned.data() + length, 0, REQUIRED_PADDING);
  return simdjson::padded_string_view(tl_owned.data(), length, needed);
}

// Recognize common digit-only regex patterns: ^[0-9]+$, ^[0-9]{N}$, ^[0-9]{N,M}$
// (and \d variants). Returns true if recognized, fills min_n/max_n.
static bool parse_digit_pattern(const std::string& p,
                                uint32_t& min_n, uint32_t& max_n) {
  if (p.size() < 6) return false;
  if (p.front() != '^' || p.back() != '$') return false;
  std::string_view body(p.data() + 1, p.size() - 2);
  size_t pos = 0;
  if (body.size() >= 5 && body.compare(0, 5, "[0-9]") == 0) {
    pos = 5;
  } else if (body.size() >= 2 && body[0] == '\\' && body[1] == 'd') {
    pos = 2;
  } else {
    return false;
  }
  if (pos >= body.size()) return false;
  char q = body[pos];
  if (q == '+' && pos + 1 == body.size()) {
    min_n = 1; max_n = UINT32_MAX; return true;
  }
  if (q == '*' && pos + 1 == body.size()) {
    min_n = 0; max_n = UINT32_MAX; return true;
  }
  if (q != '{') return false;
  size_t close = body.find('}', pos);
  if (close == std::string_view::npos || close + 1 != body.size()) return false;
  auto inner = body.substr(pos + 1, close - pos - 1);
  if (inner.empty()) return false;
  size_t comma = inner.find(',');
  auto parse_num = [](std::string_view s, uint32_t& out) -> bool {
    if (s.empty()) return false;
    uint64_t v = 0;
    for (char c : s) {
      if (c < '0' || c > '9') return false;
      v = v * 10 + (c - '0');
      if (v > UINT32_MAX) return false;
    }
    out = static_cast<uint32_t>(v);
    return true;
  };
  if (comma == std::string_view::npos) {
    if (!parse_num(inner, min_n)) return false;
    max_n = min_n;
  } else {
    auto a = inner.substr(0, comma);
    auto b = inner.substr(comma + 1);
    if (!parse_num(a, min_n)) return false;
    if (b.empty()) max_n = UINT32_MAX;
    else if (!parse_num(b, max_n)) return false;
  }
  return true;
}

// Build an od_plan from a schema_node tree.
static od_plan_ptr compile_od_plan(const schema_node_ptr& node) {
  if (!node) return nullptr;

  auto plan = std::make_shared<od_plan>();

  if (node->boolean_schema.has_value()) {
    if (!node->boolean_schema.value()) plan->supported = false;
    return plan;
  }

  // Unsupported features → fall back to DOM. $dynamicRef was missing from
  // this list, so the plan answered without resolving it; more than 64
  // required names overflowed the bitmask that tracks them.
  if (!node->ref.empty() || !node->dynamic_ref.empty() ||
      node->required.size() > 64 ||
      node->const_value_raw.has_value() ||
      node->unique_items ||
      !node->all_of.empty() ||
      !node->any_of.empty() ||
      !node->one_of.empty() ||
      node->not_schema ||
      node->if_schema ||
      node->contains_schema ||
      !node->prefix_items.empty() ||
      !node->pattern_properties.empty() ||
      !node->dependent_required.empty() ||
      !node->dependent_schemas.empty() ||
      node->property_names_schema ||
      node->additional_properties_schema) {
    plan->supported = false;
    return plan;
  }
  // The object plan compares raw key bytes with the decoded schema names
  // (raw_json_string::unsafe_is_equal), which is only right when the two
  // spellings are the same: a name with a quote, a backslash or a control
  // character is left to the DOM path.
  auto plain = [](const std::string& k) {
    for (unsigned char c : k) if (c == '"' || c == '\\' || c < 0x20) return false;
    return true;
  };
  for (const auto& r : node->required) if (!plain(r)) { plan->supported = false; return plan; }
  for (const auto& kv : node->properties) if (!plain(kv.first)) { plan->supported = false; return plan; }

  // Enum: handle primitive enums on the on-demand path. Complex enum values
  // (objects, arrays, escaped strings) fall back to DOM.
  if (node->has_enum && node->enum_values_minified.empty()) { plan->supported = false; return plan; }
  if (!node->enum_values_minified.empty()) {
    auto ec = std::make_shared<od_plan::enum_constraint>();
    for (const auto& ev : node->enum_values_minified) {
      if (ev.empty()) { plan->supported = false; return plan; }
      char c = ev[0];
      if (c == '"') {
        if (ev.size() < 2 || ev.back() != '"') { plan->supported = false; return plan; }
        bool has_escape = false;
        for (size_t i = 1; i + 1 < ev.size(); i++) {
          if (ev[i] == '\\') { has_escape = true; break; }
        }
        if (has_escape) { plan->supported = false; return plan; }
        ec->strings.push_back(ev.substr(1, ev.size() - 2));
      } else if (c == '-' || (c >= '0' && c <= '9')) {
        bool is_int = true;
        for (size_t i = (c == '-' ? 1 : 0); i < ev.size(); i++) {
          if (ev[i] < '0' || ev[i] > '9') { is_int = false; break; }
        }
        if (is_int) {
          try { ec->integers.push_back(std::stod(ev)); }
          catch (...) { plan->supported = false; return plan; }
        } else {
          try { ec->doubles.push_back(std::stod(ev)); }
          catch (...) { plan->supported = false; return plan; }
        }
      } else if (ev == "true") {
        ec->has_true = true;
      } else if (ev == "false") {
        ec->has_false = true;
      } else if (ev == "null") {
        ec->has_null = true;
      } else {
        plan->supported = false;
        return plan;
      }
    }
    plan->enum_check = std::move(ec);
  }

  plan->type_mask = node->type_mask;
  if (node->minimum) { plan->num_flags |= od_plan::HAS_MIN; plan->num_min = *node->minimum; }
  if (node->maximum) { plan->num_flags |= od_plan::HAS_MAX; plan->num_max = *node->maximum; }
  if (node->exclusive_minimum) { plan->num_flags |= od_plan::HAS_EX_MIN; plan->num_ex_min = *node->exclusive_minimum; }
  if (node->exclusive_maximum) { plan->num_flags |= od_plan::HAS_EX_MAX; plan->num_ex_max = *node->exclusive_maximum; }
  if (node->multiple_of) { plan->num_flags |= od_plan::HAS_MUL; plan->num_mul = *node->multiple_of; }
  plan->min_length = node->min_length;
  plan->max_length = node->max_length;
#ifndef ATA_NO_RE2
  plan->pattern = node->compiled_pattern.get();
#endif
  // Try to recognize the pattern as an inlined digit check; if so, skip RE2.
  if (node->pattern.has_value()) {
    uint32_t min_n, max_n;
    if (parse_digit_pattern(*node->pattern, min_n, max_n)) {
      plan->digit_pattern = od_plan::digit_pattern_t{min_n, max_n};
#ifndef ATA_NO_RE2
      plan->pattern = nullptr;
#endif
    }
  }
  plan->format_id = node->format_id;

  // Object plan — build hash lookup for O(1) per-field dispatch
  if (!node->properties.empty() || !node->required.empty() ||
      node->additional_properties_bool.has_value() ||
      node->min_properties.has_value() || node->max_properties.has_value()) {
    auto op = std::make_shared<od_plan::obj_plan>();
    op->min_props = node->min_properties;
    op->max_props = node->max_properties;
    if (node->additional_properties_bool.has_value() &&
        !node->additional_properties_bool.value()) {
      op->no_additional = true;
    }
    // Build merged entries: each key appears once with required_idx + sub_plan
    std::unordered_map<std::string, size_t> key_to_idx;
    // Register required keys
    // A name `required` lists twice is one name and has one bit. It used to
    // take the place of its last listing and leave the bit of the first
    // unset, so {"required":["a","a"]} refused {"a":1}.
    for (size_t i = 0; i < node->required.size() && i < 64; i++) {
      auto& rk = node->required[i];
      if (key_to_idx.find(rk) == key_to_idx.end()) {
        key_to_idx[rk] = op->entries.size();
        op->entries.push_back({rk, static_cast<int>(op->required_count++), nullptr});
      }
    }
    // Register properties + compile sub-plans
    for (auto& [key, sub_node] : node->properties) {
      auto sub = compile_od_plan(sub_node);
      if (!sub || !sub->supported) { plan->supported = false; return plan; }
      auto it = key_to_idx.find(key);
      if (it != key_to_idx.end()) {
        op->entries[it->second].sub = std::move(sub);
        op->entries[it->second].declared = true;
      } else {
        key_to_idx[key] = op->entries.size();
        op->entries.push_back({key, -1, std::move(sub), od_plan::fast_kind::OTHER, true});
      }
    }
    // Compute fast_kind for each entry post-hoc — lets the obj iterator
    // skip the recursive od_exec_plan call (and its type().get + switch)
    // for primitive properties, and also skip type detection for nested
    // objects / primitive arrays.
    for (auto& e : op->entries) e.refused = op->no_additional && !e.declared;
    for (auto& e : op->entries) {
      if (e.key.size() > 16) continue;
      uint8_t bytes[16] = {0}, mask[16] = {0};
      std::memcpy(bytes, e.key.data(), e.key.size());
      std::memset(mask, 0xFF, e.key.size());
      std::memcpy(e.kw, bytes, 16);
      std::memcpy(e.km, mask, 16);
      e.short_key = true;
      e.raw_key = e.key.find('\\') == std::string::npos;
    }
    for (auto& e : op->entries) {
      if (!e.sub) continue;
      // Nested object: dispatch directly to value.get(obj) + iteration helper.
      // Only under "type": "object" (or "array" below): the direct read
      // refuses any other value, which a sub-schema without that type takes.
      if (e.sub->object && !e.sub->array && e.sub->type_mask == json_type_bit(json_type::object)) {
        e.fk = od_plan::fast_kind::OBJECT;
        continue;
      }
      // Array: dispatch directly to value.get(arr) + element iteration helper.
      if (e.sub->array && !e.sub->object && e.sub->type_mask == json_type_bit(json_type::array)) {
        e.fk = od_plan::fast_kind::ARRAY;
        continue;
      }
      if (e.sub->object || e.sub->array) continue;  // unusual: both, skip
      uint8_t m = e.sub->type_mask;
      uint8_t s_bit = json_type_bit(json_type::string);
      uint8_t i_bit = json_type_bit(json_type::integer);
      uint8_t n_bit = json_type_bit(json_type::number);
      uint8_t b_bit = json_type_bit(json_type::boolean);
      if (m == s_bit) e.fk = od_plan::fast_kind::STRING;
      // "integer" alone. With "number" beside it a value that is not whole
      // passes too, which the integer read below refuses: that one is left
      // to od_exec_plan.
      else if (m == i_bit) e.fk = od_plan::fast_kind::INTEGER;
      else if (m == b_bit) e.fk = od_plan::fast_kind::BOOLEAN;
      else if (m == 0 && e.sub->enum_check) {
        // Untyped enum: infer from enum value shapes
        auto& ec = *e.sub->enum_check;
        bool only_str = !ec.strings.empty() && ec.integers.empty() && ec.doubles.empty()
                        && !ec.has_null && !ec.has_true && !ec.has_false;
        bool only_int = ec.strings.empty() && !ec.integers.empty() && ec.doubles.empty()
                        && !ec.has_null && !ec.has_true && !ec.has_false;
        bool only_bool = ec.strings.empty() && ec.integers.empty() && ec.doubles.empty()
                         && !ec.has_null && (ec.has_true || ec.has_false);
        if (only_str) e.fk = od_plan::fast_kind::STRING;
        else if (only_int) e.fk = od_plan::fast_kind::INTEGER;
        else if (only_bool) e.fk = od_plan::fast_kind::BOOLEAN;
      }
    }
    {
      const bool counts = op->min_props || op->max_props;
      op->loop = op->entries.size() > 64 ? 2 : counts && op->entries.empty() && !op->no_additional ? 3 : counts ? 1 : 0;
    }
    plan->object = std::move(op);
  }

  // Array plan
  if (node->items_schema || node->min_items.has_value() || node->max_items.has_value()) {
    auto ap = std::make_shared<od_plan::arr_plan>();
    ap->min_items = node->min_items;
    ap->max_items = node->max_items;
    if (node->items_schema) {
      ap->items = compile_od_plan(node->items_schema);
      if (!ap->items || !ap->items->supported) { plan->supported = false; return plan; }
    }
    plan->array = std::move(ap);
  }

  return plan;
}

// Fast ASCII check: if all bytes < 0x80, byte length == codepoint length
static inline uint64_t utf8_length_fast(std::string_view s) {
#ifdef ATA_SCAN_NEON
  if (s.size() >= 16) return utf8_length_neon(s);
#endif
  // Check 8 bytes at a time for non-ASCII
  const uint8_t* p = reinterpret_cast<const uint8_t*>(s.data());
  size_t n = s.size();
  size_t i = 0;
  uint64_t has_high = 0;
  for (; i + 8 <= n; i += 8) {
    uint64_t block;
    std::memcpy(&block, p + i, 8);
    has_high |= block & 0x8080808080808080ULL;
  }
  for (; i < n; i++) has_high |= p[i] & 0x80;
  if (has_high == 0) return n;  // Pure ASCII — byte count == codepoint count
  return utf8_length(s);        // Fallback to full counting
}

// The first 256 entries of a property list as od_exec_plan marks them: a
// repeat is the name twice. Past 256 the list is read again after the loop.
ATA_NOINLINE static bool od_seen_rest(uint64_t (&rest)[3], size_t i) {
  if (i >= 256) return false;
  uint64_t& w = rest[(i >> 6) - 1];
  const uint64_t m = 1ULL << (i & 63);
  if (w & m) return true;
  w |= m;
  return false;
}
static inline bool od_seen_before(uint64_t& first, uint64_t (&rest)[3], size_t i) {
  if (i < 64) {
    const uint64_t m = 1ULL << i;
    if (first & m) return true;
    first |= m;
    return false;
  }
  return od_seen_rest(rest, i);
}

// Off od_exec_plan's loop, on the paths it cannot settle there, so the loop
// keeps its shape: the object is read again from its start, names only, the
// values skipped.
template <class F>
ATA_NOINLINE static bool od_each_name(simdjson::ondemand::object& obj, F&& f) {
  if (obj.reset().error()) return true;  // cannot read it again: the JS path
  for (auto field : obj) {
    simdjson::ondemand::raw_json_string rk;
    if (field.key().get(rk) != SUCCESS) return true;
    std::string_view rv = field.escaped_key();
    if (f(rk, rv, field)) return true;
  }
  return false;
}

// Whether the object holds `key` twice: a value that failed is undone by a
// later value of its name, which JSON.parse keeps.
static bool od_name_twice(simdjson::ondemand::object& obj, const std::string& key) {
  int n = 0;
  return od_each_name(obj, [&](simdjson::ondemand::raw_json_string rk, std::string_view rv, auto& field) {
    bool same = rk.unsafe_is_equal(key);
    if (!same && rv.find('\\') != std::string_view::npos) {
      std::string_view uk;
      same = field.unescaped_key().get(uk) == SUCCESS && uk == key;
    }
    return same && ++n == 2;
  });
}

// Whether any name of the object comes twice (a name with an escape counts
// as a repeat, which leaves the document to the JS path).
static bool od_names_repeat(simdjson::ondemand::object& obj) {
  name_list names;
  if (od_each_name(obj, [&](simdjson::ondemand::raw_json_string, std::string_view rv, auto&) { names.add(rv); return false; }))
    return true;
  return names.has_repeat();
}

// od_exec_plan's answer when the value of `key` failed: false, after the
// object is read again for the name, names only, since a later value of it
// would undo the failure (JSON.parse keeps the last one). Out of line and
// called in place of each `return false`, so the loop keeps its shape.
//
// The read costs a skip over the rest of the object, the whole document for
// a failure at the top, so the text after the name is looked at first: with
// no backslash in it and no `"key"` in it, no later name can be the key, and
// the read is left out. `from` is where the failing name's text starts, and
// the text's end comes with `io_err` (od_io).
struct od_io {
  bool err = false;  // first: od_exec_plan is handed a pointer to it
  const char* end = nullptr;
};
// Whether `"key"` appears in [from, end), or a backslash does (a name may be
// written with an escape, which a byte search does not see). Sixteen bytes
// at a time where the platform has vectors, eight otherwise: a place is
// compared only where the name's first byte and its closing quote both
// stand where they would.
static bool od_name_after(const char* from, const char* end, const std::string& key) {
  const size_t n = static_cast<size_t>(end - from);
  const size_t L = key.size() + 2;  // with its quotes
  auto at = [&](size_t i) {
    return from[i] == '"' && from[i + L - 1] == '"' && std::memcmp(from + i + 1, key.data(), key.size()) == 0;
  };
  size_t i = 0;
  if (!key.empty() && n >= L + 16) {
    // Each step reads [i + 1, i + 17) for the first byte and the backslash,
    // and [i + L - 1, i + L + 15) for the quote; the bytes before and after
    // the steps are looked at for a backslash below.
    const auto* u = reinterpret_cast<const uint8_t*>(from);
#if defined(ATA_SCAN_NEON)
    const uint8x16_t vf = vdupq_n_u8(static_cast<uint8_t>(key[0])), vq = vdupq_n_u8('"'), vb = vdupq_n_u8('\\');
    // Sixty-four bytes asked at once; a block that answers is looked at in
    // its sixteen-byte steps.
    // A place is one where the opening quote, the name's first byte and the
    // closing quote all stand: without the opening quote any text that ends
    // as the name does, before a quote, was a place ("email" for "id" is
    // one: i, l, quote), and each sent the step through its sixteen bytes.
    auto places = [&](size_t k, uint8x16_t a) ATA_LAMBDA_INLINE {
      return vandq_u8(vandq_u8(vceqq_u8(a, vf), vceqq_u8(vld1q_u8(u + k + L - 1), vq)), vceqq_u8(vld1q_u8(u + k), vq));
    };
    auto hit = [&](size_t k) ATA_LAMBDA_INLINE {
      const uint8x16_t a = vld1q_u8(u + k + 1);
      return vorrq_u8(places(k, a), vceqq_u8(a, vb));
    };
    auto step = [&](size_t k) ATA_LAMBDA_INLINE {
      const uint8x16_t a = vld1q_u8(u + k + 1);
      if (vmaxvq_u8(vceqq_u8(a, vb))) return true;
      // Four bits a byte, so the places are read off one by one.
      uint64_t m = vget_lane_u64(vreinterpret_u64_u8(vshrn_n_u16(vreinterpretq_u16_u8(places(k, a)), 4)), 0);
      while (m) {
        const size_t j = static_cast<size_t>(std::countr_zero(m)) >> 2;
        if (at(k + j)) return true;
        m &= ~(0xFULL << (j * 4));
      }
      return false;
    };
    for (; i + L + 63 <= n; i += 64) {
      if (vmaxvq_u8(vorrq_u8(vorrq_u8(hit(i), hit(i + 16)), vorrq_u8(hit(i + 32), hit(i + 48)))))
        if (step(i) || step(i + 16) || step(i + 32) || step(i + 48)) return true;
    }
    // What is left is under sixty-four bytes, most often all there is after
    // a name in a small document: its steps are asked together, with the one
    // that ends where the last name could, and with nothing found among them
    // only the bytes no step reads are left to look at.
    {
      uint8x16_t any = vdupq_n_u8(0);
      size_t j = i;
      for (; j + L + 15 <= n; j += 16) any = vorrq_u8(any, hit(j));
      const bool last = j + L <= n;
      if (last) any = vorrq_u8(any, hit(n - L - 15));
      if (!vmaxvq_u8(any)) {
        if (from[0] == '\\') return true;
        if (!last) return std::memchr(from + j + 1, '\\', n - j - 1) != nullptr;
        for (size_t t = n - L + 2; t < n; ++t) if (from[t] == '\\') return true;
        return false;
      }
    }
    for (; i + L + 15 <= n; i += 16) if (step(i)) return true;
    // The places the steps did not reach, in one more step that ends where
    // the last name could: it overlaps the one before it. The bytes after
    // it, fewer than the name has, are looked at for a backslash one by one.
    if (from[0] == '\\') return true;
    if (i + L <= n) {
      const size_t k = n - L - 15;
      if (step(k)) return true;
      for (size_t j = k + 17; j < n; ++j) if (from[j] == '\\') return true;
      return false;
    }
    return std::memchr(from + i + 1, '\\', n - i - 1) != nullptr;
#elif defined(ATA_SCAN_SSE2)
    const __m128i vf = _mm_set1_epi8(key[0]), vq = _mm_set1_epi8('"'), vb = _mm_set1_epi8('\\');
    for (; i + L + 15 <= n; i += 16) {
      const __m128i a = _mm_loadu_si128(reinterpret_cast<const __m128i*>(u + i + 1));
      const __m128i b = _mm_loadu_si128(reinterpret_cast<const __m128i*>(u + i + L - 1));
      if (_mm_movemask_epi8(_mm_cmpeq_epi8(a, vb))) return true;
      unsigned m = static_cast<unsigned>(_mm_movemask_epi8(_mm_and_si128(_mm_cmpeq_epi8(a, vf), _mm_cmpeq_epi8(b, vq))));
      while (m) {
        if (at(i + static_cast<size_t>(std::countr_zero(m)))) return true;
        m &= m - 1;
      }
    }
#else
    constexpr uint64_t ones = 0x0101010101010101ULL, highs = 0x8080808080808080ULL;
    const uint64_t first = ones * static_cast<uint8_t>(key[0]), quote = ones * static_cast<uint8_t>('"'), slash = ones * static_cast<uint8_t>('\\');
    for (; i + L + 15 <= n; i += 8) {
      uint64_t a, b;
      std::memcpy(&a, u + i + 1, 8);
      std::memcpy(&b, u + i + L - 1, 8);
      const uint64_t y = a ^ slash;
      if ((y - ones) & ~y & highs) return true;
      const uint64_t x = (a ^ first) | (b ^ quote);
      uint64_t m = (x - ones) & ~x & highs;  // a high bit at or after each zero byte
      while (m) {
        if (at(i + static_cast<size_t>(std::countr_zero(m)) / 8)) return true;
        m &= m - 1;
      }
    }
#endif
    // Not read by the steps for a backslash: the first byte and the tail.
    if (from[0] == '\\' || std::memchr(from + i + 1, '\\', n - i - 1)) return true;
  } else if (std::memchr(from, '\\', n)) {
    return true;
  }
  for (; i + L <= n; ++i) if (at(i)) return true;
  return false;
}

ATA_NOINLINE static bool od_fail(simdjson::ondemand::object obj, const std::string& key, const char* from, bool* io_err) {
  if (io_err && *io_err) return false;
  // io_err, where given, is the first member of an od_io (is_valid_prepadded).
  const char* end = io_err ? reinterpret_cast<const od_io*>(io_err)->end : nullptr;
  if (end && from && from < end && !od_name_after(from, end, key)) return false;
  // Already left to JS, by a value inside this one. The mark is counted
  // again: it may be one an earlier call left and no caller read (the C++
  // text entry marks and the addon's own text methods do not ask), and the
  // binding looks at the mark only when the count has moved. Without that a
  // refusal here was returned as final for the rest of the thread's life,
  // so {"x":6,"x":1} under a maximum of 5 was refused.
  if (needs_js_now()) { mark_needs_js(); return false; }
  if (od_name_twice(obj, key)) mark_needs_js();
  return false;
}

static bool od_exec_plan(const od_plan& plan, simdjson::ondemand::value value,
                         std::optional<simdjson::ondemand::json_type> pre_type = std::nullopt,
                         bool* io_err = nullptr);
// An entry of the list met in the object. A name twice changes nothing
// while every value passes: the last one, which JSON.parse keeps, passed,
// and presence is the same. A value that fails is looked for again after
// it (od_fail), so mode 0 marks nothing. Mode 1 marks, to count the
// distinct names; mode 2 leaves the object to the JS path on a repeat.
template <int Mode>
static inline bool od_mark(uint64_t& first, uint64_t (&rest)[3], size_t i) {
  if constexpr (Mode == 0) {
    return false;
  } else if constexpr (Mode == 1) {
    first |= 1ULL << i;  // no more than 64 entries here
    return false;
  } else {
    return od_seen_before(first, rest, i);
  }
}

// The fields of an object against its plan: the loop of od_exec_plan's
// object case, true when every field passes. Mode 0, nearly every object,
// carries nothing for repeated names. Mode 1 also counts distinct names for
// a count bound: listed ones by their marks, others kept until there are
// enough of them to reach the minimum, so a repeat is only looked for in an
// object that counts past a bound without enough distinct names seen. Mode
// 2, past 64 entries, marks the rest out of line and reads the names again
// for a count bound.

template <int Mode>
static bool od_fields(const od_plan::obj_plan& op, simdjson::ondemand::object& obj, bool* io_err) {
  uint64_t required_found = 0;
  // JSON.parse keeps the last value of a name, and this reads each: a value
  // that fails is looked for again after it (od_fail), and a name twice is
  // marked as od_mark says.
  uint64_t seen_first = 0;
  uint64_t seen_rest[3];
  if constexpr (Mode == 2) seen_rest[0] = seen_rest[1] = seen_rest[2] = 0;
  // Mode 1: distinct names no entry lists, kept until `want` of them.
  name_span others[16];  // left uninitialized; only `others_n` are read
  size_t others_n = 0;
  size_t want = 0;
  if constexpr (Mode == 1) want = op.min_props ? static_cast<size_t>(std::min<uint64_t>(*op.min_props, 16)) : 0;
  uint64_t prop_count = 0;

  for (auto field : obj) {
    // Fast key compare: use raw_json_string against schema keys directly,
    // skipping the unescape pass. Schema keys are assumed to have no
    // unescaped quotes (true for any well-formed JSON Schema).
    simdjson::ondemand::raw_json_string raw_key;
    if (field.key().get(raw_key) != SUCCESS) return false;
    prop_count++;

    bool matched = false;
    bool declared = false;
    for (auto& e : op.entries) {
      if (raw_key.unsafe_is_equal(e.key)) {
        if (od_mark<Mode>(seen_first, seen_rest, static_cast<size_t>(&e - op.entries.data()))) { mark_needs_js(); return false; }
        if (e.required_idx >= 0)
          required_found |= (1ULL << e.required_idx);
        if (e.sub) {
          // Fast dispatch: skip recursive od_exec_plan + type().get + switch
          // for primitive sub-plans. Mirrors the constraint code in od_exec_plan.
          switch (e.fk) {
            case od_plan::fast_kind::INTEGER: {
              int64_t iv = 0;
              double v;
              {
                auto fv = field.value();
                auto _e = fv.get(iv);
                if (_e == SUCCESS) {
                  v = static_cast<double>(iv);
                } else if (_e == simdjson::INCORRECT_TYPE && fv.get_double().get(v) == SUCCESS) {
                  // "1.0" is an integer; "1.5" is not.
                  if (!is_integral(v)) return od_fail(obj, e.key, raw_key.raw(), io_err);
                } else {
                  if (io_err && _e != simdjson::INCORRECT_TYPE) *io_err = true;
                  return od_fail(obj, e.key, raw_key.raw(), io_err);
                }
              }
              auto& sub = *e.sub;
              uint8_t f = sub.num_flags;
              if ((f & od_plan::HAS_MIN) && v < sub.num_min) return od_fail(obj, e.key, raw_key.raw(), io_err);
              if ((f & od_plan::HAS_MAX) && v > sub.num_max) return od_fail(obj, e.key, raw_key.raw(), io_err);
              if ((f & od_plan::HAS_EX_MIN) && v <= sub.num_ex_min) return od_fail(obj, e.key, raw_key.raw(), io_err);
              if ((f & od_plan::HAS_EX_MAX) && v >= sub.num_ex_max) return od_fail(obj, e.key, raw_key.raw(), io_err);
              if (f & od_plan::HAS_MUL) {
                if (!multiple_of_ok(v, sub.num_mul)) return od_fail(obj, e.key, raw_key.raw(), io_err);
              }
              if (sub.enum_check) {
                bool em = false;
                for (auto i2 : sub.enum_check->integers) if (i2 == v) { em = true; break; }
                if (!em) for (auto d : sub.enum_check->doubles) if (d == v) { em = true; break; }
                if (!em) return od_fail(obj, e.key, raw_key.raw(), io_err);
              }
              break;
            }
            case od_plan::fast_kind::STRING: {
              std::string_view sv;
              { auto _e = field.value().get(sv); if (_e != SUCCESS) { if (io_err && _e != simdjson::INCORRECT_TYPE) *io_err = true; return od_fail(obj, e.key, raw_key.raw(), io_err); } }
              auto& sub = *e.sub;
              if (sub.min_length || sub.max_length) {
                uint64_t len = utf8_length_fast(sv);
                if (sub.min_length && len < *sub.min_length) return od_fail(obj, e.key, raw_key.raw(), io_err);
                if (sub.max_length && len > *sub.max_length) return od_fail(obj, e.key, raw_key.raw(), io_err);
              }
              if (sub.digit_pattern) {
                auto& dp = *sub.digit_pattern;
                if (sv.size() < dp.min_len || sv.size() > dp.max_len) return od_fail(obj, e.key, raw_key.raw(), io_err);
                const uint8_t* sp = reinterpret_cast<const uint8_t*>(sv.data());
                for (size_t i = 0, n = sv.size(); i < n; i++) {
                  if (sp[i] < '0' || sp[i] > '9') return od_fail(obj, e.key, raw_key.raw(), io_err);
                }
              }
#ifndef ATA_NO_RE2
              else if (sub.pattern) {
                if (!re2::RE2::PartialMatch(re2::StringPiece(sv.data(), sv.size()), *sub.pattern))
                  return od_fail(obj, e.key, raw_key.raw(), io_err);
              }
#endif
              if (sub.format_id != 255) {
                if (!check_format_by_id(sv, sub.format_id)) return od_fail(obj, e.key, raw_key.raw(), io_err);
              }
              if (sub.enum_check) {
                bool em = false;
                for (auto& s : sub.enum_check->strings) {
                  if (sv.size() == s.size() && std::memcmp(sv.data(), s.data(), s.size()) == 0) {
                    em = true;
                    break;
                  }
                }
                if (!em) return od_fail(obj, e.key, raw_key.raw(), io_err);
              }
              break;
            }
            case od_plan::fast_kind::BOOLEAN: {
              bool bv;
              { auto _e = field.value().get(bv); if (_e != SUCCESS) { if (io_err && _e != simdjson::INCORRECT_TYPE) *io_err = true; return od_fail(obj, e.key, raw_key.raw(), io_err); } }
              if (e.sub->enum_check) {
                if (bv ? !e.sub->enum_check->has_true : !e.sub->enum_check->has_false) return od_fail(obj, e.key, raw_key.raw(), io_err);
              }
              break;
            }
            case od_plan::fast_kind::OBJECT: {
              simdjson::ondemand::value fv;
              { auto _e = field.value().get(fv); if (_e != SUCCESS) { if (io_err && _e != simdjson::INCORRECT_TYPE) *io_err = true; return od_fail(obj, e.key, raw_key.raw(), io_err); } }
              if (!od_exec_plan(*e.sub, fv,
                                simdjson::ondemand::json_type::object, io_err)) return od_fail(obj, e.key, raw_key.raw(), io_err);
              break;
            }
            case od_plan::fast_kind::ARRAY: {
              simdjson::ondemand::value fv;
              { auto _e = field.value().get(fv); if (_e != SUCCESS) { if (io_err && _e != simdjson::INCORRECT_TYPE) *io_err = true; return od_fail(obj, e.key, raw_key.raw(), io_err); } }
              if (!od_exec_plan(*e.sub, fv,
                                simdjson::ondemand::json_type::array, io_err)) return od_fail(obj, e.key, raw_key.raw(), io_err);
              break;
            }
            case od_plan::fast_kind::OTHER:
            default: {
              simdjson::ondemand::value fv;
              { auto _e = field.value().get(fv); if (_e != SUCCESS) { if (io_err && _e != simdjson::INCORRECT_TYPE) *io_err = true; return od_fail(obj, e.key, raw_key.raw(), io_err); } }
              if (!od_exec_plan(*e.sub, fv, std::nullopt, io_err)) return od_fail(obj, e.key, raw_key.raw(), io_err);
            }
          }
        }
        matched = true;
        declared = e.declared;
        break;
      }
    }
    // Safety net: if no match via raw byte compare, the JSON key may be
    // escaped (e.g., "aname"). Fall back to a properly-unescaped
    // compare so escaped keys still match the unescaped schema keys.
    if (!matched) {
      std::string_view raw_view = field.escaped_key();
      const bool escaped = raw_view.find('\\') != std::string_view::npos;
      if (escaped) {
        std::string_view ukey;
        if (field.unescaped_key().get(ukey) == SUCCESS) {
          for (auto& e : op.entries) {
            if (ukey == e.key) {
              if (od_mark<Mode>(seen_first, seen_rest, static_cast<size_t>(&e - op.entries.data()))) { mark_needs_js(); return false; }
              if (e.required_idx >= 0)
                required_found |= (1ULL << e.required_idx);
              if (e.sub) {
                simdjson::ondemand::value fv;
                { auto _e = field.value().get(fv); if (_e != SUCCESS) { if (io_err && _e != simdjson::INCORRECT_TYPE) *io_err = true; return false; } }
                if (!od_exec_plan(*e.sub, fv, std::nullopt, io_err)) return od_fail(obj, e.key, raw_key.raw(), io_err);
              }
              matched = true;
              declared = e.declared;
              break;
            }
          }
        }
      }
      // A name no entry lists, kept for a minimum count until there are
      // `want` distinct ones (escaped_key may be read once per field, so the
      // view above is the one kept). One with an escape is not kept.
      if constexpr (Mode == 1) {
        if (!matched && !escaped && others_n < want) {
          bool again = false;
          for (size_t k = 0; k < others_n; ++k)
            if (others[k].n == raw_view.size() && std::memcmp(others[k].p, raw_view.data(), raw_view.size()) == 0) { again = true; break; }
          if (!again) others[others_n++] = {raw_view.data(), raw_view.size()};
        }
      }
    }
    // `required` puts a name among the entries without declaring it: under
    // additionalProperties: false such a member is refused like any other
    // that `properties` does not name. It used to pass as matched.
    if (op.no_additional && !declared) return false;
  }
  if constexpr (Mode != 0) {
    // Read again, names only, where a repeat can change the answer and the
    // loop could not rule one out: a list past the 256 it marks, a minimum
    // the count reaches without as many distinct names seen, a maximum it
    // passes. A name with an escape counts as a repeat there.
    const bool counts = op.min_props || op.max_props;
    bool reread = Mode == 2 && op.entries.size() > 256;
    if (counts && op.max_props && prop_count > *op.max_props) reread = true;
    if (counts && op.min_props && prop_count >= *op.min_props) {
      if constexpr (Mode == 1) {
        if (static_cast<uint64_t>(std::popcount(seen_first)) + others_n < *op.min_props) reread = true;
      } else {
        reread = true;
      }
    }
    if (reread && od_names_repeat(obj)) { mark_needs_js(); return false; }
  }

  uint64_t required_mask = (op.required_count >= 64)
      ? ~0ULL : ((1ULL << op.required_count) - 1);
  if ((required_found & required_mask) != required_mask) return false;
  if (op.min_props && prop_count < *op.min_props) return false;
  if (op.max_props && prop_count > *op.max_props) return false;
  return true;
}

// The loops with count state, out of od_exec_plan so its own stays the plain one.
// The last, for an object with a count bound and nothing listed (no value to
// read): its names are counted, and the first ones kept until there are as
// many distinct ones as the minimum asks, so a repeat is looked for only when
// the count passes a bound and too few distinct names were seen.
ATA_NOINLINE static bool od_count_fields(const od_plan::obj_plan& op, simdjson::ondemand::object& obj) {
  uint64_t n = 0;
  distinct_raw_names d(op.min_props ? *op.min_props : 0);
  for (auto field : obj) {
    simdjson::ondemand::raw_json_string rk;
    if (field.key().get(rk) != SUCCESS) return false;
    ++n;
    if (!d.full()) d.add(rk.raw());
  }
  if (op.min_props && n < *op.min_props) return false;
  const bool reread = (op.max_props && n > *op.max_props) || (op.min_props && d.n < *op.min_props);
  if (reread && od_names_repeat(obj)) { mark_needs_js(); return false; }
  if (op.max_props && n > *op.max_props) return false;
  return true;
}

ATA_NOINLINE static bool od_fields_counted(const od_plan::obj_plan& op, simdjson::ondemand::object& obj, bool* io_err) {
  return op.loop == 1 ? od_fields<1>(op, obj, io_err) : op.loop == 3 ? od_count_fields(op, obj) : od_fields<2>(op, obj, io_err);
}

// Execute an od_plan against a simdjson On-Demand value.
// Each value consumed exactly once. Uses simdjson types directly.
// `pre_type` is an optional caller-supplied type hint; when set, the value.type().get
// simdjson call is skipped (saves ~3-5 ns per recursion). Used by fast_kind::OBJECT
// / ARRAY dispatch where the type is already established at compile time.
// `io_err`, when given, is set whenever this returns false because the document
// could not be read rather than because it failed a constraint. Without that
// distinction a false is ambiguous and the caller has to re-parse and re-walk
// the document to find out which it was, which made rejecting a document cost
// several times more than accepting one.
static bool od_exec_plan(const od_plan& plan, simdjson::ondemand::value value,
                         std::optional<simdjson::ondemand::json_type> pre_type,
                         bool* io_err) {
  using sjt = simdjson::ondemand::json_type;
  sjt st;
  if (pre_type) {
    st = *pre_type;
  } else {
    { auto _e = value.type().get(st); if (_e != SUCCESS) { if (io_err && _e != simdjson::INCORRECT_TYPE) *io_err = true; return false; } }
  }

  // Type check using simdjson type directly
  if (plan.type_mask) {
    uint8_t tbits;
    switch (st) {
      case sjt::string:  tbits = json_type_bit(json_type::string); break;
      case sjt::boolean: tbits = json_type_bit(json_type::boolean); break;
      case sjt::null:    tbits = json_type_bit(json_type::null_value); break;
      case sjt::object:  tbits = json_type_bit(json_type::object); break;
      case sjt::array:   tbits = json_type_bit(json_type::array); break;
      case sjt::number:
        // Only call get_number_type when schema has type constraint that distinguishes int/number
        tbits = json_type_bit(json_type::number) | json_type_bit(json_type::integer);
        if ((plan.type_mask & tbits) != tbits) {
          // Schema distinguishes — need to check actual number type
          simdjson::ondemand::number_type nt;
          double fd;
          if (value.get_number_type().get(nt) == SUCCESS &&
              (nt != simdjson::ondemand::number_type::floating_point_number ||
               (value.get(fd) == SUCCESS && is_integral(fd))))
            tbits = json_type_bit(json_type::integer) | json_type_bit(json_type::number);
          else
            tbits = json_type_bit(json_type::number);
        }
        break;
      default: tbits = 0;
    }
    if (!(tbits & plan.type_mask)) return false;
  }

  switch (st) {
  case sjt::number: {
    bool need_value = plan.num_flags || plan.enum_check;
    if (!need_value) break;
    double v;
    int64_t iv = 0;
    bool got_int = (value.get(iv) == SUCCESS);
    if (got_int) {
      v = static_cast<double>(iv);
    } else if (value.get(v) != SUCCESS) {
      // A number this path cannot read is left to the DOM walker rather than
      // called invalid.
      if (io_err) *io_err = true;
      return false;
    }
    uint8_t f = plan.num_flags;
    if ((f & od_plan::HAS_MIN) && v < plan.num_min) return false;
    if ((f & od_plan::HAS_MAX) && v > plan.num_max) return false;
    if ((f & od_plan::HAS_EX_MIN) && v <= plan.num_ex_min) return false;
    if ((f & od_plan::HAS_EX_MAX) && v >= plan.num_ex_max) return false;
    if (f & od_plan::HAS_MUL) {
      if (!multiple_of_ok(v, plan.num_mul)) return false;
    }
    if (plan.enum_check) {
      auto& ec = *plan.enum_check;
      bool match = false;
      // Each member against the value as a double, however either is written:
      // "1.0" equals the enum's 1, and an integer past 2^53 equals the member
      // it rounds onto, as both do after JSON.parse.
      for (auto i : ec.integers) if (i == v) { match = true; break; }
      if (!match) {
        for (auto d : ec.doubles) if (d == v) { match = true; break; }
      }
      if (!match) return false;
    }
    break;
  }
  case sjt::string: {
    std::string_view sv;
    { auto _e = value.get(sv); if (_e != SUCCESS) { if (io_err && _e != simdjson::INCORRECT_TYPE) *io_err = true; return false; } }
    if (plan.min_length || plan.max_length) {
      uint64_t len = utf8_length_fast(sv);
      if (plan.min_length && len < *plan.min_length) return false;
      if (plan.max_length && len > *plan.max_length) return false;
    }
    if (plan.digit_pattern) {
      auto& dp = *plan.digit_pattern;
      if (sv.size() < dp.min_len || sv.size() > dp.max_len) return false;
      const uint8_t* p = reinterpret_cast<const uint8_t*>(sv.data());
      for (size_t i = 0, n = sv.size(); i < n; i++) {
        if (p[i] < '0' || p[i] > '9') return false;
      }
    }
#ifndef ATA_NO_RE2
    else if (plan.pattern) {
      if (!re2::RE2::PartialMatch(re2::StringPiece(sv.data(), sv.size()), *plan.pattern))
        return false;
    }
#endif
    if (plan.format_id != 255) {
      if (!check_format_by_id(sv, plan.format_id)) return false;
    }
    if (plan.enum_check) {
      auto& ec = *plan.enum_check;
      bool match = false;
      for (auto& s : ec.strings) {
        if (sv.size() == s.size() && std::memcmp(sv.data(), s.data(), s.size()) == 0) {
          match = true;
          break;
        }
      }
      if (!match) return false;
    }
    break;
  }
  case sjt::object: {
    // The plan's enum holds primitives only, so a container never matches.
    if (plan.enum_check) return false;
    if (!plan.object) break;
    auto& op = *plan.object;
    simdjson::ondemand::object obj;
    { auto _e = value.get(obj); if (_e != SUCCESS) { if (io_err && _e != simdjson::INCORRECT_TYPE) *io_err = true; return false; } }

    if (!(op.loop == 0 ? od_fields<0>(op, obj, io_err) : od_fields_counted(op, obj, io_err))) return false;
    break;
  }
  case sjt::array: {
    if (plan.enum_check) return false;
    if (!plan.array) break;
    auto& ap = *plan.array;
    simdjson::ondemand::array arr;
    { auto _e = value.get(arr); if (_e != SUCCESS) { if (io_err && _e != simdjson::INCORRECT_TYPE) *io_err = true; return false; } }

    uint64_t count = 0;
    for (auto elem : arr) {
      simdjson::ondemand::value v;
      { auto _e = elem.get(v); if (_e != SUCCESS) { if (io_err && _e != simdjson::INCORRECT_TYPE) *io_err = true; return false; } }
      if (ap.items && !od_exec_plan(*ap.items, v, std::nullopt, io_err)) return false;
      count++;
    }
    if (ap.min_items && count < *ap.min_items) return false;
    if (ap.max_items && count > *ap.max_items) return false;
    break;
  }
  case sjt::boolean: {
    if (plan.enum_check) {
      bool b;
      { auto _e = value.get(b); if (_e != SUCCESS) { if (io_err && _e != simdjson::INCORRECT_TYPE) *io_err = true; return false; } }
      if (b ? !plan.enum_check->has_true : !plan.enum_check->has_false) return false;
    }
    break;
  }
  case sjt::null: {
    if (plan.enum_check && !plan.enum_check->has_null) return false;
    break;
  }
  default:
    break;
  }

  return true;
}

static bool od_walk_covers(const od_plan& plan);
// The fewest digits before a point that can be past the largest double. A
// shorter text is not handed to has_long_digit_run at all.
static constexpr size_t LONG_DIGIT_RUN = 309;
static bool has_long_digit_run(const char* data, size_t length);
static bool dom_long_digits(const schema_ref& schema, simdjson::padded_string_view psv);
static bool dom_tree_verdict(const schema_ref& schema, dom::element root);
static schema_ref compile_unguarded(std::string_view schema_json) {
  auto ctx = std::make_shared<compiled_schema>();
  ctx->raw_schema = std::string(schema_json);

  dom::element doc;
  ctx->parser.number_as_string(true);
  auto result = ctx->parser.parse(ctx->raw_schema);
  if (result.error()) {
    return schema_ref{nullptr};
  }
  doc = result.value_unsafe();

  ctx->root = compile_node(doc, *ctx);

  if (!ctx->compile_error.empty()) {
    return schema_ref{nullptr};
  }

  // Generate codegen plan
  cg_compile(ctx->root.get(), ctx->gen_plan, ctx->gen_plan.code);
  ctx->gen_plan.code.push_back({cg::op::END});
  ctx->use_ondemand = plan_supports_ondemand(ctx->gen_plan);
  ctx->od = compile_od_plan(ctx->root);
  ctx->od_one_walk = ctx->od && ctx->od->supported && od_walk_covers(*ctx->od);

  schema_ref ref;
  ref.impl = ctx;
  ref.warnings = std::move(ctx->warnings);
  return ref;
}

// An acceptance by the On Demand walk is the schema's answer for the values
// the plan read. Whether the text is a document at all is asked here, of the
// same structural index the walk used: simdjson's validate() goes over every
// token, checks each string, number and literal and that nothing follows the
// root, and builds no tape. It replaces a second parse of the document.
template <typename R>
static inline bool od_whole_document(R& od_result) {
  const simdjson::error_code e = od_result.validate();
  if (e == SUCCESS) return true;
  mark_if_js_reads(e);
  return false;
}

// The tree walker's answer with its errors, for the text entry.
ATA_ALWAYS_INLINE static validation_result tree_walk(const schema_ref& schema, dom::element root, const validate_options& opts) {
  std::vector<validation_error> errors;
  if (schema.impl->has_dynamic_refs) {
    dynamic_scope_t scope;
    auto rit = schema.impl->resource_dynamic_anchors.find("");
    if (rit != schema.impl->resource_dynamic_anchors.end()) {
      scope.push_back(&rit->second);
    }
    if (!schema.impl->root->id.empty()) {
      auto iit = schema.impl->resource_dynamic_anchors.find(schema.impl->root->id);
      if (iit != schema.impl->resource_dynamic_anchors.end()) {
        scope.push_back(&iit->second);
      }
    }
    validate_node(schema.impl->root, root, "", *schema.impl, errors, opts.all_errors, &scope);
  } else {
    validate_node(schema.impl->root, root, "", *schema.impl, errors, opts.all_errors);
  }
  return {errors.empty(), std::move(errors)};
}

// A value as JSON text with each name of an object once, holding its last
// value: the document JSON.parse makes of one that repeats a name. A name
// keeps the place of its last value, which no keyword reads.
static void append_last_names(std::string& r, dom::element el) {
  switch (el.type()) {
    case dom::element_type::OBJECT: {
      dom::object obj; type_checked(el.get(obj));
      std::vector<std::pair<std::string_view, dom::element>> entries;
      for (auto [k, v] : obj) entries.push_back({k, v});
      const size_t n = entries.size();
      std::vector<bool> dropped(n, false);
      if (n <= 32) {
        for (size_t i = 0; i < n; ++i)
          for (size_t j = i + 1; j < n; ++j)
            if (entries[i].first == entries[j].first) { dropped[i] = true; break; }
      } else {
        std::vector<uint32_t> order(n);
        for (size_t i = 0; i < n; ++i) order[i] = static_cast<uint32_t>(i);
        std::sort(order.begin(), order.end(), [&](uint32_t a, uint32_t b) {
          const int c = entries[a].first.compare(entries[b].first);
          return c != 0 ? c < 0 : a < b;
        });
        for (size_t i = 0; i + 1 < n; ++i)
          if (entries[order[i]].first == entries[order[i + 1]].first) dropped[order[i]] = true;
      }
      r += '{';
      bool first = true;
      for (size_t i = 0; i < n; ++i) {
        if (dropped[i]) continue;
        if (!first) r += ',';
        first = false;
        append_json_key(r, entries[i].first);
        r += ':';
        append_last_names(r, entries[i].second);
      }
      r += '}';
      return;
    }
    case dom::element_type::ARRAY: {
      dom::array arr; type_checked(el.get(arr));
      r += '[';
      bool first = true;
      for (auto v : arr) {
        if (!first) r += ',';
        first = false;
        append_last_names(r, v);
      }
      r += ']';
      return;
    }
    default:
      r += minify(el);
  }
}

// The answer for a document that repeats a name and was marked for it, from
// the tree walker over the document with the last value of each name. Its
// own parser, since `root` belongs to the thread's.
ATA_NOINLINE static validation_result last_names_verdict(const schema_ref& schema, dom::element root,
                                                         const validate_options& opts) {
  std::string text;
  append_last_names(text, root);
  dom::parser parser = make_dom_parser();
  auto again = parser.parse(simdjson::padded_string(text));
  // Text written from a parsed document parses. Should it not, the document
  // is refused rather than answered from the first reading.
  if (again.error()) return {false, {{error_code::invalid_json, "", "invalid JSON document"}}};
  return tree_walk(schema, again.value_unsafe(), opts);
}

static validation_result validate_unguarded(const schema_ref& schema, std::string_view json,
                                            const validate_options& opts) {
  if (!schema.impl || !schema.impl->root) {
    return {false, {{error_code::invalid_schema, "", "schema not compiled"}}};
  }

  if (starts_with_bom(json.data(), json.size())) {
    return {false, {{error_code::invalid_json, "", "invalid JSON document"}}};
  }

  // Whether this call marks its document is read off the count of marks. The
  // mark alone does not say: one left by an earlier call that no caller read
  // is still set. The count is shared, so another thread can move it. That
  // only sends a document here to be looked at for a repeated name, and the
  // answer for one that has none is the same.
  const uint64_t marks_before = g_needs_js_marks.load(std::memory_order_relaxed);
  const auto marked = [&]() ATA_LAMBDA_INLINE {
    return simdjson_unlikely(g_needs_js_marks.load(std::memory_order_relaxed) != marks_before) && tl_needs_js;
  };

  // A number that may be past the largest double (has_long_digit_run).
  // The DOM walker below reads it as validate() does (value_type_mask). The
  // mark keeps a caller with a JS path on the answer it had there, and a
  // caller without one has the walker's.
  if (simdjson_unlikely(json.size() >= LONG_DIGIT_RUN) && has_long_digit_run(json.data(), json.size())) mark_needs_js();
  // The document belongs to the caller, so it is copied into a padded buffer
  // rather than read past. See get_free_padded_view for why.
  auto psv = padded_copy(json.data(), json.size());

  // One parse of the whole text, then the plan or the tree walker over the
  // parsed document. This entry used to try an On Demand reader of the plan
  // first (od_exec). That reader opened the same value once for every check
  // of an object, which On Demand does not allow: the second opening starts
  // wherever the first one stopped, and at a closing brace it reports an
  // empty object without an error. A nested object with a count and
  // properties was then accepted with its properties unread. The reader is
  // gone; nothing here answers from a partial read.
  auto& dom_p = tl_dom_parser();
  auto result = dom_p.parse(psv);
  if (result.error()) {
    mark_if_js_reads(result.error());
    return {false, {{error_code::invalid_json, "", "invalid JSON document"}}};
  }
  const dom::element root = result.value_unsafe();

  // Fast path: codegen bytecode execution (DOM)
  if (!schema.impl->use_ondemand && !schema.impl->gen_plan.code.empty()) {
    if (cg_exec(schema.impl->gen_plan, schema.impl->gen_plan.code, root)) {
      if (marked() && dom_repeat_deep(root)) return last_names_verdict(schema, root, opts);
      return {true, {}};
    }
    // Codegen said invalid OR hit COMPOSITION — fall through to tree walker
  }

  // Slow path: tree walker with error details (reuse already-parsed DOM)
  validation_result first = tree_walk(schema, root, opts);
  // The walkers read each value of a name that comes twice, and mark the
  // document wherever that may differ from reading the last one alone, which
  // is what JSON.parse keeps. A caller with a JS path takes the answer from
  // there. One without, a C++ caller, used to get the first reading's answer,
  // which refused {"pad":{},"pad":"a"} under a string `pad`. Such a document
  // is now written out with the last value of each name and walked again.
  if (marked() && dom_repeat_deep(root)) return last_names_verdict(schema, root, opts);
  return first;
}

validation_result validate(std::string_view schema_json,
                           std::string_view json,
                           const validate_options& opts) {
  auto s = compile(schema_json);
  if (!s) {
    return {false, {{error_code::invalid_schema, "", "failed to compile schema"}}};
  }
  return validate(s, json, opts);
}



// ---------------------------------------------------------------------------
// One walk over the tokens.
//
// od_exec_plan reads a document through On Demand values and then has the
// whole text checked a second time (od_whole_document). simdjson's visit()
// goes over every token once, checks each string, number and literal as the
// DOM parser does, and calls a visitor for each value; od_walk is that
// visitor, with the plan's checks in it. A document it accepts has had every
// byte read, so nothing is asked of it again.
//
// It answers what od_exec_plan answers. A value that fails may be undone by a
// later value of the same name, the one JSON.parse keeps: the name is looked
// for in the bytes that follow (od_name_after), and only where it may appear
// does the walk go on to the end of that object, leaving the document to the
// JS path if the name comes again.
// ---------------------------------------------------------------------------

// Plans the walk covers: objects read by the plain loop (no count bound, at
// most 64 entries).
static bool od_walk_covers(const od_plan& plan) {
  if (plan.object) {
    const auto& op = *plan.object;
    if (op.loop != 0 || op.min_props || op.max_props || op.entries.size() > 64) return false;
    for (const auto& e : op.entries) if (e.sub && !od_walk_covers(*e.sub)) return false;
  }
  if (plan.array && plan.array->items && !od_walk_covers(*plan.array->items)) return false;
  return true;
}

struct od_walk_frame {
  const od_plan::obj_plan* op;        // an object the plan reads, else nullptr
  const od_plan::arr_plan* ap;        // an array the plan reads, else nullptr
  const od_plan::prop_entry* cur;     // the entry of the member being read
  const char* key_at;                 // where that member's name is in the document, nullptr if written with an escape
  uint64_t required_found;
  uint32_t hint;                      // the entry expected next: documents mostly keep the schema's order
  bool object;
  bool look;                          // its member's name may come again after a failure
};

struct od_walk {
  const od_plan* next;                // the plan of the value about to come, nullptr for none
  // Containers open at once. Deeper than this the document is od_exec_plan's.
  static constexpr size_t MAX_OPEN = 48;
  od_walk_frame st[MAX_OPEN];
  size_t sp = 0;
  bool deep = false;
  const char* begin;
  const char* end;
  bool failed = false;                // the plan refused a value
  bool stopped = false;               // the walk was ended by the visitor, not by the document
  bool looking = false;               // after a failure: reading on for a name that comes again
  size_t look_level = 0;

  static constexpr uint8_t B_STRING = 1u << static_cast<uint8_t>(json_type::string);
  static constexpr uint8_t B_NUMBER = 1u << static_cast<uint8_t>(json_type::number);
  static constexpr uint8_t B_INTEGER = 1u << static_cast<uint8_t>(json_type::integer);
  static constexpr uint8_t B_BOOLEAN = 1u << static_cast<uint8_t>(json_type::boolean);
  static constexpr uint8_t B_NULL = 1u << static_cast<uint8_t>(json_type::null_value);
  static constexpr uint8_t B_OBJECT = 1u << static_cast<uint8_t>(json_type::object);
  static constexpr uint8_t B_ARRAY = 1u << static_cast<uint8_t>(json_type::array);

  simdjson_inline simdjson::error_code stop() { stopped = true; return simdjson::TAPE_ERROR; }

  // The first `n` frames hold the failure: each object among them is reading
  // the member the failed value is under. From the innermost out, a level
  // whose name cannot come again is settled; the walk goes on only for the
  // ones that are not.
  ATA_NOINLINE simdjson::error_code fail(size_t n) {
    failed = true;
    bool any = false;
    for (size_t i = n; i-- > 0;) {
      auto& f = st[i];
      f.look = false;
      if (!f.object || !f.cur) continue;
      f.look = !f.key_at || f.key_at >= end || od_name_after(f.key_at, end, f.cur->key);
      any = any || f.look;
    }
    for (size_t i = n; i < sp; ++i) st[i].look = false;
    if (!any) return stop();
    looking = true;
    look_level = n;
    return next_look_level();
  }
  // The innermost level below look_level that still has to be read on.
  simdjson::error_code next_look_level() {
    for (size_t i = look_level; i-- > 0;) {
      if (st[i].look) { look_level = i; return SUCCESS; }
    }
    return stop();
  }

  // The value just read was a member or an element: what comes next in an
  // array is another element, and in an object a name.
  simdjson_inline void after_value() {
    if (sp == 0) return;
    const auto& f = st[sp - 1];
    next = (!f.object && f.ap && f.ap->items) ? f.ap->items.get() : nullptr;
  }

  simdjson_inline simdjson::error_code on_object_start() {
    if (simdjson_unlikely(looking)) { if (sp == MAX_OPEN) { deep = true; return stop(); } st[sp++] = od_walk_frame{nullptr, nullptr, nullptr, nullptr, 0, 0, true, false}; return SUCCESS; }
    const od_plan* p = next;
    const od_plan::obj_plan* op = nullptr;
    if (p) {
      if ((p->type_mask && !(p->type_mask & B_OBJECT)) || p->enum_check) {
        const auto e = fail(sp);
        if (sp == MAX_OPEN) { deep = true; return stop(); } st[sp++] = od_walk_frame{nullptr, nullptr, nullptr, nullptr, 0, 0, true, false};
        return e;
      }
      op = p->object.get();
    }
    if (sp == MAX_OPEN) { deep = true; return stop(); } st[sp++] = od_walk_frame{op, nullptr, nullptr, nullptr, 0, 0, true, false};
    next = nullptr;
    return SUCCESS;
  }

  simdjson_inline simdjson::error_code on_object_end(uint32_t) {
    if (simdjson_unlikely(looking)) {
      const bool was_level = sp - 1 == look_level;
      --sp;
      if (was_level) return next_look_level();
      return SUCCESS;
    }
    const auto f = st[sp - 1];
    --sp;
    if (f.op) {
      const uint64_t mask = (f.op->required_count >= 64) ? ~0ULL : ((1ULL << f.op->required_count) - 1);
      if ((f.required_found & mask) != mask) return fail(sp);
    }
    after_value();
    return SUCCESS;
  }

  simdjson_inline simdjson::error_code on_array_start() {
    if (simdjson_unlikely(looking)) { if (sp == MAX_OPEN) { deep = true; return stop(); } st[sp++] = od_walk_frame{nullptr, nullptr, nullptr, nullptr, 0, 0, false, false}; return SUCCESS; }
    const od_plan* p = next;
    const od_plan::arr_plan* ap = nullptr;
    if (p) {
      if ((p->type_mask && !(p->type_mask & B_ARRAY)) || p->enum_check) {
        const auto e = fail(sp);
        if (sp == MAX_OPEN) { deep = true; return stop(); } st[sp++] = od_walk_frame{nullptr, nullptr, nullptr, nullptr, 0, 0, false, false};
        return e;
      }
      ap = p->array.get();
    }
    if (sp == MAX_OPEN) { deep = true; return stop(); } st[sp++] = od_walk_frame{nullptr, ap, nullptr, nullptr, 0, 0, false, false};
    next = (ap && ap->items) ? ap->items.get() : nullptr;
    return SUCCESS;
  }

  simdjson_inline simdjson::error_code on_array_end(uint32_t count) {
    if (simdjson_unlikely(looking)) { --sp; return SUCCESS; }
    const auto f = st[sp - 1];
    --sp;
    if (f.ap) {
      if (f.ap->min_items && count < *f.ap->min_items) return fail(sp);
      if (f.ap->max_items && count > *f.ap->max_items) return fail(sp);
    }
    after_value();
    return SUCCESS;
  }

  static simdjson_inline bool same(std::string_view a, const std::string& b) {
    return a.size() == b.size() && (a.empty() || (a[0] == b[0] && std::memcmp(a.data(), b.data(), a.size()) == 0));
  }

  simdjson_inline simdjson::error_code on_key(std::string_view key) {
    auto& f = st[sp - 1];
    if (simdjson_unlikely(looking)) {
      if (sp - 1 == look_level && same(key, f.cur->key)) { mark_needs_js(); return stop(); }
      return SUCCESS;
    }
    if (!f.op) { next = nullptr; return SUCCESS; }
    const auto& entries = f.op->entries;
    const size_t n = entries.size();
    const od_plan::prop_entry* hit = nullptr;
    // A name read straight from the document has the document's padding
    // after it, so 16 bytes can be loaded from it whatever its length. One
    // that was written with an escape is in the parser's buffer.
    const bool in_document = key.data() >= begin && key.data() < end;
    if (in_document) {
      uint64_t w0, w1;
      std::memcpy(&w0, key.data(), 8);
      std::memcpy(&w1, key.data() + 8, 8);
      const size_t len = key.size();
      const auto is = [&](const od_plan::prop_entry& e) ATA_LAMBDA_INLINE {
        if (e.key.size() != len) return false;
        if (e.short_key) return (((w0 ^ e.kw[0]) & e.km[0]) | ((w1 ^ e.kw[1]) & e.km[1])) == 0;
        return std::memcmp(key.data(), e.key.data(), len) == 0;
      };
      if (f.hint < n && is(entries[f.hint])) {
        hit = &entries[f.hint];
      } else {
        for (size_t i = 0; i < n; ++i) {
          if (is(entries[i])) { hit = &entries[i]; f.hint = static_cast<uint32_t>(i); break; }
        }
      }
    } else if (f.hint < n && same(key, entries[f.hint].key)) {
      hit = &entries[f.hint];
    } else {
      for (size_t i = 0; i < n; ++i) {
        if (same(key, entries[i].key)) { hit = &entries[i]; f.hint = static_cast<uint32_t>(i); break; }
      }
    }
    if (!hit) {
      f.cur = nullptr;
      next = nullptr;
      if (f.op->no_additional) return fail(sp - 1);
      return SUCCESS;
    }
    if (simdjson_unlikely(hit->refused)) return undeclared(f);
    matched(f, hit, in_document ? key.data() : nullptr);
    return SUCCESS;
  }
  // `required` puts a name among the entries without declaring it. Under
  // additionalProperties: false a member of that name is refused like any
  // other that `properties` does not name, wherever it comes again.
  ATA_NOINLINE simdjson::error_code undeclared(od_walk_frame& f) {
    f.cur = nullptr;
    next = nullptr;
    return fail(sp - 1);
  }
  // The member being read is the plan's `hit`; `at` is where its name stands
  // in the document, nullptr for a name written with an escape.
  simdjson_inline void matched(od_walk_frame& f, const od_plan::prop_entry* hit, const char* at) {
    f.hint++;
    if (hit->required_idx >= 0) f.required_found |= (1ULL << hit->required_idx);
    f.cur = hit;
    f.key_at = at;
    next = hit->sub.get();
  }

  simdjson_inline simdjson::error_code on_string(std::string_view sv) {
    const od_plan* p = next;
    if (!p || simdjson_unlikely(looking)) return SUCCESS;
    if (!string_ok(*p, sv)) return fail(sp);
    after_value();
    return SUCCESS;
  }
  static simdjson_inline bool string_ok(const od_plan& plan, std::string_view sv) {
    if (plan.type_mask && !(plan.type_mask & B_STRING)) return false;
    if (plan.min_length || plan.max_length) {
      uint64_t len = utf8_length_fast(sv);
      if (plan.min_length && len < *plan.min_length) return false;
      if (plan.max_length && len > *plan.max_length) return false;
    }
    if (plan.digit_pattern) {
      auto& dp = *plan.digit_pattern;
      if (sv.size() < dp.min_len || sv.size() > dp.max_len) return false;
      const uint8_t* q = reinterpret_cast<const uint8_t*>(sv.data());
      for (size_t i = 0, n = sv.size(); i < n; i++) {
        if (q[i] < '0' || q[i] > '9') return false;
      }
    }
#ifndef ATA_NO_RE2
    else if (plan.pattern) {
      if (!re2::RE2::PartialMatch(re2::StringPiece(sv.data(), sv.size()), *plan.pattern)) return false;
    }
#endif
    if (plan.format_id != 255) {
      if (!check_format_by_id(sv, plan.format_id)) return false;
    }
    if (plan.enum_check) {
      bool match = false;
      for (auto& s : plan.enum_check->strings) {
        if (sv.size() == s.size() && std::memcmp(sv.data(), s.data(), s.size()) == 0) { match = true; break; }
      }
      if (!match) return false;
    }
    return true;
  }

  // A number as od_exec_plan reads it: v is the double JSON.parse makes of
  // it, which every check compares, and `written_integer` says it stands in
  // the document without a fraction or an exponent.
  static simdjson_inline bool number_ok(const od_plan& plan, double v, bool written_integer) {
    if (plan.type_mask) {
      uint8_t tbits = B_NUMBER | B_INTEGER;
      if ((plan.type_mask & tbits) != tbits) {
        if (!(written_integer || is_integral(v))) tbits = B_NUMBER;
      }
      if (!(tbits & plan.type_mask)) return false;
    }
    if (!(plan.num_flags || plan.enum_check)) return true;
    uint8_t f = plan.num_flags;
    if ((f & od_plan::HAS_MIN) && v < plan.num_min) return false;
    if ((f & od_plan::HAS_MAX) && v > plan.num_max) return false;
    if ((f & od_plan::HAS_EX_MIN) && v <= plan.num_ex_min) return false;
    if ((f & od_plan::HAS_EX_MAX) && v >= plan.num_ex_max) return false;
    if (f & od_plan::HAS_MUL) {
      if (!multiple_of_ok(v, plan.num_mul)) return false;
    }
    if (plan.enum_check) {
      auto& ec = *plan.enum_check;
      bool match = false;
      for (auto i : ec.integers) if (i == v) { match = true; break; }
      if (!match) {
        for (auto d : ec.doubles) if (d == v) { match = true; break; }
      }
      if (!match) return false;
    }
    return true;
  }
  simdjson_inline simdjson::error_code on_int64(int64_t iv, const char*) {
    const od_plan* p = next;
    if (!p || simdjson_unlikely(looking)) return SUCCESS;
    if (!number_ok(*p, static_cast<double>(iv), true)) return fail(sp);
    after_value();
    return SUCCESS;
  }
  simdjson_inline simdjson::error_code on_uint64(uint64_t uv, const char*) {
    const od_plan* p = next;
    if (!p || simdjson_unlikely(looking)) return SUCCESS;
    if (!number_ok(*p, static_cast<double>(uv), true)) return fail(sp);
    after_value();
    return SUCCESS;
  }
  simdjson_inline simdjson::error_code on_double(double v, const char*) {
    const od_plan* p = next;
    if (!p || simdjson_unlikely(looking)) return SUCCESS;
    if (!number_ok(*p, v, false)) return fail(sp);
    after_value();
    return SUCCESS;
  }
  // An integer past 64 bits, as the double JSON.parse makes of it.
  simdjson_inline simdjson::error_code on_long_integer(double v) {
    const od_plan* p = next;
    if (!p || simdjson_unlikely(looking)) return SUCCESS;
    if (!number_ok(*p, v, true)) return fail(sp);
    after_value();
    return SUCCESS;
  }
  simdjson_inline simdjson::error_code on_bool(bool b) {
    const od_plan* p = next;
    if (!p || simdjson_unlikely(looking)) return SUCCESS;
    if (p->type_mask && !(p->type_mask & B_BOOLEAN)) return fail(sp);
    if (p->enum_check && (b ? !p->enum_check->has_true : !p->enum_check->has_false)) return fail(sp);
    after_value();
    return SUCCESS;
  }
  simdjson_inline simdjson::error_code on_null() {
    const od_plan* p = next;
    if (!p || simdjson_unlikely(looking)) return SUCCESS;
    if (p->type_mask && !(p->type_mask & B_NULL)) return fail(sp);
    if (p->enum_check && !p->enum_check->has_null) return fail(sp);
    after_value();
    return SUCCESS;
  }
};

// 1: valid. 0: not valid, or left to the JS path (marked). -1: not answered
// here, od_exec_plan reads the document.
template <typename R>
static simdjson_inline int od_walk_document(const od_plan& plan, R& od_result, const char* data, size_t length) {
  // A document that opens an object or an array and does not end with the
  // bracket that closes it is not JSON. Said here, it costs a few bytes'
  // reading rather than a walk to the end, where the walk would find it.
  // Not asked of a document whose first and last bytes are a pair, which is
  // most of them.
  if (length && data[length - 1] != data[0] + 2) {
    const auto space = [](char c) ATA_LAMBDA_INLINE { return c == ' ' || c == '\n' || c == '\r' || c == '\t'; };
    const char* a = data;
    const char* z = data + length;
    while (a < z && space(*a)) ++a;
    if (a < z && (*a == '{' || *a == '[')) {
      while (z - 1 > a && space(z[-1])) --z;
      if (z[-1] != *a + 2) return 0;
    }
  }
  od_walk w;
  w.next = &plan;
  w.begin = data;
  w.end = data + length;
  const simdjson::error_code e = od_result.visit(w);
  if (w.deep) return -1;
  if (w.stopped) return 0;
  switch (e) {
    case SUCCESS:
      return w.failed ? 0 : 1;
    // What the DOM parser calls these, mark_if_js_reads leaves to the JS path.
    case simdjson::STRING_ERROR:
    case simdjson::NUMBER_ERROR:
    case simdjson::DEPTH_ERROR:
      mark_needs_js();
      return 0;
    // Not a document, for either parser.
    case simdjson::TAPE_ERROR:
    case simdjson::T_ATOM_ERROR:
    case simdjson::F_ATOM_ERROR:
    case simdjson::N_ATOM_ERROR:
    case simdjson::INCOMPLETE_ARRAY_OR_OBJECT:
    case simdjson::TRAILING_CONTENT:
      return 0;
    // An integer past 64 bits among them: the DOM parser here keeps it.
    default:
      return -1;
  }
}

// Whether [p, p + n) holds a backslash. Eight bytes at a time; the load of
// the last word may pass the end, into the document or its padding.
static simdjson_inline bool od_has_backslash(const char* p, size_t n) {
  if (std::endian::native != std::endian::little) return n && std::memchr(p, '\\', n) != nullptr;
  constexpr uint64_t ones = 0x0101010101010101ULL, highs = 0x8080808080808080ULL, slash = ones * 0x5C;
  uint64_t any = 0;
  size_t i = 0;
  for (; i + 8 <= n; i += 8) {
    uint64_t x;
    std::memcpy(&x, p + i, 8);
    x ^= slash;
    any |= (x - ones) & ~x & highs;
  }
  if (i < n) {
    uint64_t x;
    std::memcpy(&x, p + i, 8);
    x ^= slash;
    x |= ~uint64_t(0) << (8 * (n - i));
    any |= (x - ones) & ~x & highs;
  }
  return any != 0;
}

// What simdjson's number parser found, kept until its verdict is known: it
// hands a decimal over before it has looked at what follows it.
struct od_walk_number {
  enum : uint8_t { NONE, S64, U64, DOUBLE } kind = NONE;
  int64_t s = 0;
  uint64_t u = 0;
  double d = 0;
  simdjson_inline void append_s64(int64_t v) noexcept { kind = S64; s = v; }
  simdjson_inline void append_u64(uint64_t v) noexcept { kind = U64; u = v; }
  simdjson_inline void append_double(double v) noexcept { kind = DOUBLE; d = v; }
};

static std::string& tl_unescaped() {
  thread_local std::string b;
  return b;
}

// The walk over the token positions stage 1 leaves (od_walk carries the
// schema's checks): the grammar of a document, each of its numbers, literals
// and escapes, and the plan's checks, in one pass. It differs from handing
// od_walk to simdjson's visit() in what it does not do. A name is not
// searched for its closing quote: the colon after it says where that is, and
// a name that is the one the plan expects next is compared as two words and
// never looked at for an escape. A string's end comes the same way from the
// token after it, and its bytes are looked at only for a backslash. An
// integer past 64 bits is read here, as the double JSON.parse makes of it,
// where visit() gives the document up.
//
// `buf` is the document with its padding, `tokens` the positions of its
// structural characters and of the first byte of each string and scalar, as
// dom_parser_implementation::stage1 writes them; stage 1 has refused text
// that is not UTF-8, a string that does not close and a raw control
// character in a string. The first token is `{` or `[`.
// 1: valid. 0: not valid, or left to the JS path (marked). -1: not answered
// (nesting past what od_walk follows).
static ATA_NOINLINE int od_walk_tokens(const od_plan& plan, simdjson::internal::dom_parser_implementation& impl,
                                       const char* buf, size_t length) {
  const uint32_t* pos = impl.structural_indexes.get();
  const uint32_t* const end = pos + impl.n_structural_indexes;
  od_walk w;
  w.next = &plan;
  w.begin = buf;
  w.end = buf + length;
  // The members or elements so far of each open container, by its depth.
  uint32_t count[od_walk::MAX_OPEN + 1];
  uint32_t idx;
  char c;
  const auto space = [](char ch) ATA_LAMBDA_INLINE { return ch == ' ' || ch == '\n' || ch == '\r' || ch == '\t'; };
  // What may follow a number or a literal.
  const auto closes = [&](char ch) ATA_LAMBDA_INLINE {
    return space(ch) || ch == ',' || ch == '}' || ch == ']' || ch == ':' || ch == '{' || ch == '[';
  };
  const auto unescape = [&](const char* text, std::string_view& out) ATA_LAMBDA_INLINE {
    std::string& b = tl_unescaped();
    if (b.size() < length + REQUIRED_PADDING) b.resize(length + REQUIRED_PADDING);
    auto* dst = reinterpret_cast<uint8_t*>(b.data());
    const uint8_t* stop = impl.parse_string(reinterpret_cast<const uint8_t*>(text), dst, false);
    if (!stop) return false;
    out = std::string_view(b.data(), static_cast<size_t>(stop - dst));
    return true;
  };
#define ATA_WALK_NEXT() do { if (pos == end) return 0; idx = *pos++; c = buf[idx]; } while (0)
#define ATA_WALK_TRY(call) do { if (simdjson_unlikely((call) != SUCCESS)) return w.deep ? -1 : 0; } while (0)

  ATA_WALK_NEXT();

container:
  if (c == '{') {
    ATA_WALK_TRY(w.on_object_start());
    ATA_WALK_NEXT();
    if (c == '}') {
      ATA_WALK_TRY(w.on_object_end(0));
      goto value_end;
    }
    count[w.sp] = 1;
    goto key;
  }
  ATA_WALK_TRY(w.on_array_start());
  ATA_WALK_NEXT();
  if (c == ']') {
    ATA_WALK_TRY(w.on_array_end(0));
    goto value_end;
  }
  count[w.sp] = 1;
  goto value;

key: {
  if (c != '"') return 0;
  const uint32_t opens = idx;
  ATA_WALK_NEXT();
  if (c != ':') return 0;
  // Between a string and the token after it there is only white space, so
  // the name's closing quote is the last byte before the colon that is not.
  uint32_t q = idx - 1;
  while (space(buf[q])) --q;
  if (simdjson_unlikely(q <= opens || buf[q] != '"')) return -1;
  const char* const name = buf + opens + 1;
  const size_t len = q - opens - 1;
  od_walk_frame& f = w.st[w.sp - 1];
  bool taken = false;
  if (f.op && !w.looking && f.hint < f.op->entries.size()) {
    const od_plan::prop_entry& e = f.op->entries[f.hint];
    if (e.raw_key && e.key.size() == len) {
      uint64_t w0, w1;
      std::memcpy(&w0, name, 8);
      std::memcpy(&w1, name + 8, 8);
      if ((((w0 ^ e.kw[0]) & e.km[0]) | ((w1 ^ e.kw[1]) & e.km[1])) == 0) {
        if (simdjson_unlikely(e.refused)) ATA_WALK_TRY(w.undeclared(f));
        else w.matched(f, &e, name);
        taken = true;
      }
    }
  }
  if (!taken) {
    std::string_view text(name, len);
    if (od_has_backslash(name, len) && !unescape(name, text)) { mark_needs_js(); return 0; }
    ATA_WALK_TRY(w.on_key(text));
  }
  ATA_WALK_NEXT();
}

value:
  switch (c) {
    case '{': case '[':
      if (simdjson_unlikely(w.sp == od_walk::MAX_OPEN)) return -1;
      goto container;
    case '"': {
      // A string is not the last token of a document that closes.
      if (pos == end) return 0;
      uint32_t q = *pos - 1;
      while (space(buf[q])) --q;
      if (simdjson_unlikely(q <= idx || buf[q] != '"')) return -1;
      const char* const chars = buf + idx + 1;
      std::string_view text(chars, q - idx - 1);
      if (od_has_backslash(chars, text.size()) && !unescape(chars, text)) { mark_needs_js(); return 0; }
      ATA_WALK_TRY(w.on_string(text));
      break;
    }
    case 't':
      if (pos == end || std::memcmp(buf + idx, "true", 4) != 0 || !closes(buf[idx + 4])) return 0;
      ATA_WALK_TRY(w.on_bool(true));
      break;
    case 'f':
      if (pos == end || std::memcmp(buf + idx, "false", 5) != 0 || !closes(buf[idx + 5])) return 0;
      ATA_WALK_TRY(w.on_bool(false));
      break;
    case 'n':
      if (pos == end || std::memcmp(buf + idx, "null", 4) != 0 || !closes(buf[idx + 4])) return 0;
      ATA_WALK_TRY(w.on_null());
      break;
    case '-': case '0': case '1': case '2': case '3': case '4':
    case '5': case '6': case '7': case '8': case '9': {
      // Not the last token either, so the number ends inside the document.
      if (pos == end) return 0;
      const auto* src = reinterpret_cast<const uint8_t*>(buf + idx);
      od_walk_number n;
      const simdjson::error_code e = simdjson::SIMDJSON_BUILTIN_IMPLEMENTATION::numberparsing::parse_number(src, n);
      if (simdjson_likely(e == SUCCESS)) {
        if (n.kind == od_walk_number::S64) ATA_WALK_TRY(w.on_int64(n.s, nullptr));
        else if (n.kind == od_walk_number::DOUBLE) ATA_WALK_TRY(w.on_double(n.d, nullptr));
        else ATA_WALK_TRY(w.on_uint64(n.u, nullptr));
        break;
      }
      // What JSON.parse reads and simdjson does not is the JS path's.
      if (e != simdjson::BIGINT_ERROR) { mark_needs_js(); return 0; }
      // An integer past 64 bits: digits, which the parser has seen do not
      // start with a needless zero, and then the end of a number.
      const char* d = buf + idx + (c == '-');
      while (*d >= '0' && *d <= '9') ++d;
      if (!closes(*d)) { mark_needs_js(); return 0; }
      if (w.next && !w.looking) {
        const double v = std::strtod(std::string(buf + idx, static_cast<size_t>(d - (buf + idx))).c_str(), nullptr);
        // Infinity to JSON.parse: the DOM walker answers it (value_type_mask).
        if (!std::isfinite(v)) return -2;
        ATA_WALK_TRY(w.on_long_integer(v));
      }
      break;
    }
    default:
      return 0;
  }

value_end:
  if (w.sp == 0) goto document_end;
  ATA_WALK_NEXT();
  if (c == ',') {
    count[w.sp]++;
    ATA_WALK_NEXT();
    if (w.st[w.sp - 1].object) goto key;
    goto value;
  }
  if (w.st[w.sp - 1].object) {
    if (c != '}') return 0;
    ATA_WALK_TRY(w.on_object_end(count[w.sp]));
  } else {
    if (c != ']') return 0;
    ATA_WALK_TRY(w.on_array_end(count[w.sp]));
  }
  goto value_end;

document_end:
#undef ATA_WALK_NEXT
#undef ATA_WALK_TRY
  if (pos != end) return 0;
  return w.failed ? 0 : 1;
}

// The tree walker's verdict for a parsed document, out of line so that the
// byte function carries none of it: no list of errors, no scope, no
// thread-local storage in the frame of the calls that never come here.
ATA_NOINLINE static bool dom_tree_verdict(const schema_ref& schema, dom::element root) {
  // validate_fast was a second, simpler walker, and it disagreed with the one
  // validate() uses on 13% of the official suite: unevaluated*, $dynamicRef,
  // remote $ref, patternProperties and dependent* among others, in both
  // directions. Two walkers meant two sets of semantics to keep in step, and
  // they drifted. This one now answers from validate_node, the same walker,
  // asked to stop at the first error since only the verdict is wanted.
  // Kept between calls for its storage: a verdict call records an error by
  // its code alone, and the branch of an anyOf that fails records one.
  static thread_local std::vector<validation_error> errors;
  errors.clear();
  if (schema.impl->has_dynamic_refs) {
    dynamic_scope_t scope;
    auto rit = schema.impl->resource_dynamic_anchors.find("");
    if (rit != schema.impl->resource_dynamic_anchors.end()) {
      scope.push_back(&rit->second);
    }
    if (!schema.impl->root->id.empty()) {
      auto iit = schema.impl->resource_dynamic_anchors.find(schema.impl->root->id);
      if (iit != schema.impl->resource_dynamic_anchors.end()) {
        scope.push_back(&iit->second);
      }
    }
    validate_node(schema.impl->root, root, kVerdictPath, *schema.impl, errors, false,
                  &scope);
  } else {
    validate_node(schema.impl->root, root, kVerdictPath, *schema.impl, errors, false);
  }
  return errors.empty();
}

// The verdict of the byte path, for a caller that has a JS path behind it:
// the Node binding (declared there, not in ata.h). A document the walkers
// cannot answer as validate() does is marked (mark_needs_js), the binding
// reads the mark right after the call and has the JS path answer, and what
// this returns for such a document is not an answer. ata::is_valid_prepadded
// and ata::is_valid_buf, further down, are these two with the mark read.
bool is_valid_prepadded_or_mark(const schema_ref& schema, const char* data, size_t length) {
  if (!schema.impl || !schema.impl->root) return false;
  if (starts_with_bom(data, length)) return false;

  simdjson::padded_string fallback;
  auto psv = get_free_padded_view(data, length, fallback);

  // The On Demand reader looks only at what the plan asks about. A value the
  // plan passes over is skipped by its brackets, and one it asks the type of
  // is judged by its first character, so `{"a":"...","b":12x}` read as
  // accepted under {} and under {properties:{b:{type:'number'}}}, as did a
  // misspelt literal, a missing or trailing comma and text after the
  // document. Its refusals stand: text that is not JSON is refused either
  // way. Its acceptances are held to the parse below, which reads every byte,
  // as documents under 32 bytes always were. (The length limit is older than
  // this rule and is kept: for so short a document one parse is the cheaper.)
  bool od_accepted = false;
  bool walk = schema.impl->od_one_walk;
  uint32_t waited = 0;
  if (walk) {
    waited = schema.impl->od_walk_wait.load(std::memory_order_relaxed);
    if (simdjson_unlikely(waited & 0xFFFFFFu)) {
      schema.impl->od_walk_wait.store(waited - 1, std::memory_order_relaxed);
      walk = false;
    }
  }
  if (walk) {
    // A document that is an object or an array is walked over the tokens of
    // stage 1 alone (od_walk_tokens). One that does not end with the bracket
    // it opens with is not JSON, which is said before any of it is read.
    const auto space = [](char ch) ATA_LAMBDA_INLINE { return ch == ' ' || ch == '\n' || ch == '\r' || ch == '\t'; };
    const char* a = psv.data();
    const char* z = a + length;
    while (a < z && space(*a)) ++a;
    if (a < z && (*a == '{' || *a == '[')) {
      while (z - 1 > a && space(z[-1])) --z;
      if (z[-1] != *a + 2) return false;
      dom::parser& dp = tl_dom_parser();
      if ((dp.capacity() >= length || dp.allocate(length) == SUCCESS) &&
          dp.implementation->stage1(reinterpret_cast<const uint8_t*>(psv.data()), length, simdjson::stage1_mode::regular) == SUCCESS) {
        const int r = od_walk_tokens(*schema.impl->od, *dp.implementation, psv.data(), length);
        if (r >= 0) {
          if (simdjson_unlikely(waited)) schema.impl->od_walk_wait.store(0, std::memory_order_relaxed);
          return r == 1;
        }
        // A number the schema asks about is past the largest double. The DOM
        // walker answers that as validate() does, and the document is marked
        // so that a caller with a JS path takes the answer from there.
        if (r == -2) return dom_long_digits(schema, psv);
        // Not answered (nesting deeper than the walk follows): od_exec_plan
        // reads the document, or the DOM parser a short one, and so it does
        // the next calls without a walk first (od_walk_wait).
        const uint32_t wasted = std::min<uint32_t>((waited >> 24) + 1, 20);
        schema.impl->od_walk_wait.store((wasted << 24) | (1u << wasted), std::memory_order_relaxed);
      }
      // Stage 1 refused the text: the parse below says how.
      walk = false;
    }
  }
  if (schema.impl->od && schema.impl->od->supported && (length >= 32 || walk)) {
    auto od_result = tl_od_parser().iterate(psv);
    if (!od_result.error()) {
      bool read = true;
      if (walk) {
        const int r = od_walk_document(*schema.impl->od, od_result, psv.data(), psv.length());
        if (r >= 0) {
          if (simdjson_unlikely(waited)) schema.impl->od_walk_wait.store(0, std::memory_order_relaxed);
          return r == 1;
        }
        // Not answered by the walk (an integer past 64 bits, or nesting
        // deeper than it follows): od_exec_plan reads the document, or the
        // DOM parser a short one, as before, and so it does the next calls
        // without a walk first (od_walk_wait).
        const uint32_t wasted = std::min<uint32_t>((waited >> 24) + 1, 20);
        schema.impl->od_walk_wait.store((wasted << 24) | (1u << wasted), std::memory_order_relaxed);
        od_result.rewind();
        read = length >= 32;
      }
      simdjson::ondemand::value root_val;
      if (read && od_result.get_value().get(root_val) == SUCCESS) {
        od_io io;
        io.end = psv.data() + psv.length();
        bool& od_err = io.err;
        od_accepted = od_exec_plan(*schema.impl->od, root_val, std::nullopt, &io.err);
        // od_exec_plan types a number by its token (has_long_digit_run), so
        // neither of its answers stands for a document with such a run: the
        // DOM walker answers it (dom_long_digits). The walks above read the
        // number themselves and are not asked; the question comes after the
        // plan has run, because asked before it the rows that never hold
        // such a number paid more than the look itself takes.
        if (simdjson_unlikely(length >= LONG_DIGIT_RUN) && has_long_digit_run(psv.data(), length)) return dom_long_digits(schema, get_free_padded_view(data, length, fallback));
        if (od_accepted) return od_whole_document(od_result);
        // A plan built with `supported` covers the whole schema, so a failure
        // it reached on its own is the answer. Only fall through when the
        // document could not be read, where the false means "did not get far
        // enough to tell". Without this a rejected document was parsed twice
        // and walked again by the DOM walker, which cost several times more
        // than accepting the same document.
        if (!od_accepted && !od_err) return false;
      }
    }
    psv = get_free_padded_view(data, length, fallback);
  }

  auto result = tl_dom_parser().parse(psv);
  if (result.error()) {
    // A document JSON.parse reads and simdjson does not: the JS path
    // answers it (mark_if_js_reads).
    mark_if_js_reads(result.error());
    return false;
  }
  if (od_accepted) return true;
  // The DOM walker reads such a number as validate() does (value_type_mask).
  // The mark keeps a caller with a JS path on the answer it had there.
  if (simdjson_unlikely(length >= LONG_DIGIT_RUN) && has_long_digit_run(psv.data(), length)) mark_needs_js();

  // A false from cg_exec is ambiguous: the document is invalid, or the plan hit
  // a COMPOSITION opcode it cannot decide (allOf, anyOf, oneOf, $ref) and wants
  // the tree walker to finish. validate() falls through on false for exactly
  // this reason; returning it directly here rejected valid documents whenever
  // the schema used one of those keywords.
  if (!schema.impl->gen_plan.code.empty()) {
    cg_io io;
    bool& undecidable = io.undecidable;
    if (cg_exec(schema.impl->gen_plan, schema.impl->gen_plan.code, result.value_unsafe(),
                &io.undecidable)) {
      return true;
    }
    // Every check the plan compiles mirrors the tree walker exactly (same
    // element_type_mask, canonical_json, utf8_length, RE2 handle and format
    // table), so a false that never touched a COMPOSITION opcode is the tree
    // walker's answer too. Without this the whole DOM was walked a second
    // time on every rejection, costing about twice an acceptance.
    // A value that failed may be undone by another value of its name, the
    // one JSON.parse keeps: each failed name is asked of its object, and the
    // whole document past eight of them.
    if (!undecidable) {
      if (io.overflow) { if (dom_repeat_deep(result.value_unsafe())) mark_needs_js(); }
      else for (uint8_t i = 0; i < io.n; ++i) dom_fail_repeat(io.at[i].o, io.at[i].key);
      return false;
    }
  }

  return dom_tree_verdict(schema, result.value_unsafe());
}

bool is_valid_buf_or_mark(const schema_ref& schema, const uint8_t* data, size_t length) {
  if (!schema.impl || !schema.impl->root || !data || length == 0) return false;

  // Thread-local buffer with simdjson padding — reused across calls
  thread_local std::string tl_buf;
  const size_t needed = length + REQUIRED_PADDING;
  if (tl_buf.size() < needed) tl_buf.resize(needed);
  std::memcpy(tl_buf.data(), data, length);
  std::memset(tl_buf.data() + length, 0, REQUIRED_PADDING);

  return is_valid_prepadded_or_mark(schema, tl_buf.data(), length);
}

// The two byte entries of ata.h. A C++ caller has no JS path, so a document
// the walkers marked is answered here, by validate(): it reads the whole
// document into a tree, and where a name comes twice it answers for the last
// value of each, which is the reading JSON.parse gives. Before this the mark
// went unread and the caller had whatever the walker returned with it: the
// first reading of a repeated name (accepted under minProperties: 2 for
// {"n":true,"n":true}), and a refusal of any object under a count bound
// whose name is written with an escape. A document that is not marked, which
// is nearly all of them, costs one read of the count of marks.
ATA_NOINLINE static bool marked_verdict(const schema_ref& schema, const char* data, size_t length) {
  return validate(schema, std::string_view(data, length)).valid;
}

bool is_valid_prepadded(const schema_ref& schema, const char* data, size_t length) {
  const uint64_t marks = g_needs_js_marks.load(std::memory_order_relaxed);
  const bool valid = is_valid_prepadded_or_mark(schema, data, length);
  if (simdjson_unlikely(g_needs_js_marks.load(std::memory_order_relaxed) != marks) && take_needs_js()) return marked_verdict(schema, data, length);
  return valid;
}

bool is_valid_buf(const schema_ref& schema, const uint8_t* data, size_t length) {
  const uint64_t marks = g_needs_js_marks.load(std::memory_order_relaxed);
  const bool valid = is_valid_buf_or_mark(schema, data, length);
  if (simdjson_unlikely(g_needs_js_marks.load(std::memory_order_relaxed) != marks) && take_needs_js())
    return marked_verdict(schema, reinterpret_cast<const char*>(data), length);
  return valid;
}

// Whether the text may hold a number with 309 digits or more before any
// point or exponent. A number is a double to JSON.parse, and an integer
// written with that many digits may be past the largest one: Infinity, which
// validate() does not take for a number, while simdjson keeps the digits and
// calls them an integer. The older readers and the DOM walker type a value
// by its token, so a document with such a run is left to the JS path
// (od_walk_tokens reads the number itself and does not ask this). A run counts when it begins where a
// number can: at the start, or after a space, a bracket, a comma or a colon,
// with or without a minus sign. That leaves out the digits of a fraction and
// most digits inside a string; a string that holds such a run after a space
// or a colon goes to the JS path too, which answers it. A run that long
// covers a byte whose place is a multiple of 256, so one byte in 256 is
// looked at, and none of a text under 309 bytes.
ATA_NOINLINE static bool has_long_digit_run(const char* data, size_t length) {
  constexpr size_t RUN = LONG_DIGIT_RUN, STEP = 256;
  const auto digit = [](char c) ATA_LAMBDA_INLINE { return static_cast<unsigned char>(c - '0') < 10; };
  for (size_t i = STEP; i < length; i += STEP) {
    if (!digit(data[i])) continue;
    size_t a = i, b = i + 1;
    while (a > 0 && digit(data[a - 1])) --a;
    while (b < length && digit(data[b])) ++b;
    if (b - a < RUN) { i = b - (b % STEP); continue; }
    if (a > 0 && data[a - 1] == '-') --a;
    if (a == 0) return true;
    const char before = data[a - 1];
    if (before == ' ' || before == '\n' || before == '\r' || before == '\t' || before == '[' || before == ',' || before == ':') return true;
    i = b - (b % STEP);
  }
  return false;
}

// The answer for a document in which a number may be past the largest
// double, from the DOM walker, which reads such a number as validate() does
// (value_type_mask). The document is marked as well: a caller with a JS path
// takes the answer from there, as it did, and the C++ byte entries take it
// from validate() (marked_verdict), which also reads the last value of a
// name that comes twice, as this walker does not.
ATA_NOINLINE static bool dom_long_digits(const schema_ref& schema, simdjson::padded_string_view psv) {
  mark_needs_js();
  auto result = tl_dom_parser().parse(psv);
  if (result.error()) {
    mark_if_js_reads(result.error());
    return false;
  }
  return dom_tree_verdict(schema, result.value_unsafe());
}

// compile() and validate() are a boundary for exceptions: the Node binding
// calls them from raw N-API callbacks that have no handler, so an exception
// took the process down (a $ref pointer segment std::stoul could not read,
// now parsed without throwing). The verdict-only path is left unwrapped: the
// wrapper cost it a few percent and nothing on it throws any more.
schema_ref compile(std::string_view schema_json) {
  try { return compile_unguarded(schema_json); }
  catch (...) { return schema_ref{nullptr}; }
}

validation_result validate(const schema_ref& schema, std::string_view json,
                           const validate_options& opts) {
  try { return validate_unguarded(schema, json, opts); }
  catch (const std::exception& e) {
    return {false, {{error_code::invalid_schema, "", std::string("native validation failed: ") + e.what()}}};
  } catch (...) {
    return {false, {{error_code::invalid_schema, "", "native validation failed"}}};
  }
}

// The Node binding keeps its own copy of schema_node and reads compiled
// schemas through it, so the two layouts must match. It compares this size
// with its copy's when it loads and refuses to run on a mismatch, which is a
// crash otherwise (a field added on one side only did that).
size_t schema_node_layout_size() { return sizeof(schema_node); }

}  // namespace ata
