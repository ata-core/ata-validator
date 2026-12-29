'use strict';

// The check of lib/multiple-of.js as an expression on v for generated code. A
// file of its own, so a bundle without a code generator does not carry it.
// lib/kernels/multiple-of-source.mjs is a copy (scripts/gen-kernels-cjs.js).
//
// `parts` is split(m), whose numbers are written in; `f` names mok there. A
// safe integer divisor asks a safe integer value for its quotient: of two such
// numbers the quotient is an integer as a double exactly when it is one,
// because otherwise it is at least 1 / m from every integer, more than the
// division rounds by.
const multipleOfSource = (v, m, f, parts) => {
  const { M, P, C, B } = parts;
  const exact = `${f}(${v},${m})`;
  if (Number.isSafeInteger(m)) return m ? `(Number.isSafeInteger(${v})?Number.isInteger(${v}/${m}):${exact})` : 'false';
  if (!(B > 0)) return exact;
  return `(Math.abs(${v})<=${B}?(${v}*${C}+6755399441055744-6755399441055744)${M === 1 ? '' : '*' + M}/${P}===${v}:${exact})`;
};

module.exports = { multipleOfSource };
