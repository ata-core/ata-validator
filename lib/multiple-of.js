'use strict';

// multipleOf, decided exactly. JSON Schema asks whether dividing the value by
// the keyword's number gives an integer. Both numbers are decimals in the
// texts they came from, so they are read as their shortest round-trip
// decimals, which is what String() writes, and never as a quotient of doubles
// with a tolerance: that form accepted 8.75000000000001 for 0.25 and 1e-20
// for 1, and rejected 111848.18 for 0.01.
//
// lib/kernels/multiple-of.mjs is a copy of this file (scripts/gen-kernels-cjs.js).
// The code generator writes multipleOfSource's text and the _mok helper,
// which is mok's text by hand (lib/js-compiler.js).
// tests/test_multiple_of_exact.js holds every engine to a BigInt reference.

// The digits of a decimal and its power of ten: 1.25e-7 is ['125', -9].
const digits = (v) => {
  const [a, e = 0] = String(v).split('e');
  const [i, f = ''] = a.split('.');
  return [i + f, e - f.length];
};

// The exact rule: both numbers over one power of ten, divided as integers. A
// value that is not finite is no multiple, and nothing is a multiple of 0.
// BigInt() and not a literal, so that a build for an older target can carry
// the text.
const mok = (d, m) => {
  if (!m || !Number.isFinite(d) || !Number.isFinite(m)) return false;
  const [a, x] = digits(d);
  const [b, y] = digits(m);
  const z = (n) => '0'.repeat(n > 0 ? n : 0);
  return !(BigInt(a + z(x - y)) % BigInt(b + z(y - x)));
};

// The short path for a divisor m = M / P, P a power of ten and M an integer:
// for |v| <= B the value is a multiple exactly when
//
//   Math.round(v * C) * M / P === v,  C = P / M
//
// with the rounding written as + 2^52 * 1.5 - 2^52 * 1.5, which gives the
// nearest integer for |x| < 2^51 (a tie may go either way, and a multiple is
// never near one). Why it is exact:
// - B keeps q * M an integer of at most 1e15, so it is exact, and P is exact
//   up to 1e22, so q * M / P is the double nearest to the decimal q * M / P.
//   Two decimals of at most 15 digits never share a double, so equality with
//   v means that decimal is v's shortest one.
// - When v is the multiple q0 * m, v * C is within 3.4e-16 * |q0| of q0 (the
//   roundings of v, C and the product), and |q0| <= 1e15 / M, so the error is
//   under 0.34 and rounding finds q0.
// Past 1e15 neither holds. B is NaN for 0, below zero where M is over 1e15
// and -1 where P would not be exact, so no value takes the path there and
// mok decides. Where M divides P (0.5, 0.05) q * M / P is q / (P / M), one
// operation less, and the pair is kept as 1 / (P / M).
const split = (m) => {
  const [a, e] = digits(Math.abs(m));
  let M = +a;
  let P = +('1e' + -e);
  const B = e > 0 || e < -22 ? -1 : (Math.floor(1e15 / M) - 1) * M / P;
  if (P % M === 0) { P /= M; M = 1; }
  return { M, P, C: P / M, B };
};

// The check for one divisor, built once.
const multipleOfCheck = (m) => {
  const { M, P, C, B } = split(m);
  return (v) => Math.abs(v) <= B ? (v * C + 6755399441055744 - 6755399441055744) * M / P === v : mok(v, m);
};

// The same check as an expression on v for generated code, the divisor's
// numbers written in; `f` names mok there. A safe integer divisor asks a safe
// integer value for its quotient: of two such numbers the quotient is an
// integer as a double exactly when it is one, because otherwise it is at
// least 1 / m from every integer, more than the division rounds by.
const multipleOfSource = (v, m, f) => {
  const { M, P, C, B } = split(m);
  const exact = `${f}(${v},${m})`;
  if (Number.isSafeInteger(m)) return m ? `(Number.isSafeInteger(${v})?Number.isInteger(${v}/${m}):${exact})` : 'false';
  if (!(B > 0)) return exact;
  return `(Math.abs(${v})<=${B}?(${v}*${C}+6755399441055744-6755399441055744)${M === 1 ? '' : '*' + M}/${P}===${v}:${exact})`;
};

module.exports = { mok, split, multipleOfCheck, multipleOfSource };
