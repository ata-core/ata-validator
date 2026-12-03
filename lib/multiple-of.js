'use strict';

// Exact decimal multipleOf check shared by every JS engine.
//
// JSON Schema Validation 2020-12 section 6.2.1 says a number is valid when
// division by the keyword's value results in an integer. Dividing as IEEE-754
// doubles with a 1e-9 tolerance accepts non-multiples above 2^53 (1e20 / 3)
// and rejects multiples whose quotient overflows to Infinity (1e308 / 0.5).
//
// Two safe integers divide exactly in double arithmetic, so that case skips
// BigInt. Otherwise each number is read as its shortest round-trip decimal
// (String(Math.abs(v))) and tested for exact divisibility over a common power
// of ten using BigInt.

function parseDecimal(v) {
  let s = String(Math.abs(v));
  let exp = 0;
  const eIdx = s.indexOf('e');
  if (eIdx >= 0) {
    exp = Number(s.slice(eIdx + 1));
    s = s.slice(0, eIdx);
  }
  const dot = s.indexOf('.');
  if (dot >= 0) {
    exp -= s.length - dot - 1;
    s = s.slice(0, dot) + s.slice(dot + 1);
  }
  return { digits: BigInt(s), exp };
}

// Two safe integers d and m (m not zero) are tested by Number.isInteger(d / m)
// in multipleOfOk and in the checks below, not by the remainder operator. On
// Node 24, d % m measured 25 to 27 ns a call in two situations, a divisor read
// from an object field that had once held 0.01 and a value above 2^32,
// against about 1.4 ns for a value below 2^31 and a divisor that had only
// ever been a small integer. The quotient test measured 1.3 ns in both
// situations.
// The quotient test is exact for safe integers. When m divides d the quotient
// is an integer below 2^53 and the division gives it exactly (0 gives 0 or
// -0, both integers). When it does not, the true quotient is at least 1/|m|
// away from every integer and at least 1/|m| >= 2^-53 in magnitude, so it is
// not subnormal and the division's rounding error is at most |d / m| * 2^-53,
// which is below 1/|m| because |d| < 2^53: the double quotient is not an
// integer either.

// Two safe integers are asked first: a safe integer is finite, so the
// finiteness tests below are not needed for them, and the integer case is the
// common one.
function multipleOfOk(data, divisor) {
  if (Number.isSafeInteger(data) && Number.isSafeInteger(divisor)) return divisor !== 0 && Number.isInteger(data / divisor);
  if (!Number.isFinite(data) || !Number.isFinite(divisor) || divisor === 0) return false;
  const a = parseDecimal(data);
  const b = parseDecimal(divisor);
  const scale = a.exp < b.exp ? a.exp : b.exp;
  const dividend = a.digits * 10n ** BigInt(a.exp - scale);
  const step = b.digits * 10n ** BigInt(b.exp - scale);
  return dividend % step === 0n;
}

// The check for one divisor, built once when a schema is compiled: a function
// of the value alone whose answers are multipleOfOk's. Every divisor with a
// pair (P, M) from divisorPair gets a closure of the same function.
//
// A decimal divisor such as 0.01 is split by decimalDivisor into
// m = M / 10^k with 0 <= k <= 15 and M an integer no larger than 1e15, read
// from the same shortest decimal parseDecimal gives, so divisors String()
// prints in exponent form (1e-7 to 1e-15) are covered. P is 10^k built from
// its decimal text, which is exact; 10 ** k is not guaranteed to be.
// decimalDivisor returns null for a divisor that is not finite, is zero, has
// more than 15 fractional digits, has a positive decimal exponent (1e21), is
// an integer (exponent 0), or whose M is above 1e15. A safe-integer divisor
// other than 0 takes P = 1 and M = the divisor: d * 1 is d, so an integer
// value within the bound passes n / P === d and the quotient test decides
// (its sign does not change whether the quotient is an integer), and a value
// that is not an integer fails n / P === d. Any other divisor has no pair.
//
// The check scales the value by P and rounds it to n. The bound is
// |n| <= 1e15 and not "n is a safe integer", because two facts hold only up
// to 1e15:
// (a) for |n| <= 1e15 the rounding error of d * P is below 0.5 (about 0.22 at
//     1e15), so Math.round returns the true scaled integer whenever the
//     value's decimal has at most k fractional digits;
// (b) two decimals of at most 15 significant digits never share a double, so
//     n / P === d means the shortest decimal of d is exactly n / 10^k.
// Both fail between 1e15 and 2^53: Math.round(38976600501045.13 * 100) / 100
// === 38976600501045.13 is false, though 38976600501045.13 is a multiple of
// 0.01. Inside the bound d is a multiple when n / P === d and M divides n.
// Everything outside the bound (exponents, huge values, integers above 1e15,
// NaN, Infinity) goes to multipleOfOk, as does every value for a divisor
// with no pair.
function decimalDivisor(divisor) {
  if (!Number.isFinite(divisor) || divisor === 0) return null;
  const { digits, exp } = parseDecimal(divisor);
  if (exp >= 0 || exp < -15 || digits > 1000000000000000n) return null;
  return { P: Number('1e' + -exp), M: Number(digits) };
}

function divisorPair(divisor) {
  return Number.isSafeInteger(divisor) && divisor !== 0 ? { P: 1, M: divisor } : decimalDivisor(divisor);
}

function multipleOfCheck(divisor) {
  const pair = divisorPair(divisor);
  if (pair === null) return (d) => multipleOfOk(d, divisor);
  const { P, M } = pair;
  return (d) => { const n = Math.round(d * P); return n <= 1e15 && n >= -1e15 ? n / P === d && Number.isInteger(n / M) : multipleOfOk(d, divisor); };
}

module.exports = { multipleOfOk, divisorPair, multipleOfCheck };
