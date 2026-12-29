'use strict';
// The runner of a pattern table (lib/pattern-table.js): the automaton a build
// writes for a pattern the Validator gives its linear engine, read here one
// code unit at a time. A, T and F are strings of one character per entry,
// the entry's value plus 48: A the class of each ASCII character, T the
// next state for each state and class (n classes a state), F for each state
// 1 when it accepts at the end of the input and 2 when no input leaves it.
// H is the class of each code point from 128 up, as a flat list of a start
// and the class from there. u: the pattern is read by code point, as the
// RegExp reads it with the u flag; a high surrogate followed by a low one is
// one code point, a lone one a code point of its own.
//
// ata-validator/kernels exports it (lib/kernels/pattern-table.mjs, written
// by scripts/gen-kernels-cjs.js from this file) and the modules `ata build`
// writes carry it as runnerSource() gives it: one text, held by
// tests/test_pattern_table_sync.mjs.
const patternTable = (A, T, F, n, H, u) => { const a = Uint8Array.from(A, (c) => c.charCodeAt() - 48), t = Uint16Array.from(T, (c) => (c.charCodeAt() - 48) * n), f = new Uint8Array(F.length * n); for (let i = 0; i < F.length; i++) f[i * n] = F.charCodeAt(i) - 48; return { test: (s) => { let q = 0, i = 0, c, k, j; for (; i < s.length; i++) { c = s.charCodeAt(i); if (c < 128) k = a[c]; else { if (u && c - 55296 >>> 0 < 1024 && i + 1 < s.length && (j = s.charCodeAt(i + 1)) - 56320 >>> 0 < 1024) c = (c - 55296 << 10) + j + 9216, i++; for (j = H.length - 2; H[j] > c; j -= 2); k = H[j + 1]; } q = t[q + k]; if (f[q] > 1) break; } return (f[q] & 1) === 1; } }; };

// The runner as one declaration, for a module that carries it.
function runnerSource() { return 'const patternTable = ' + patternTable.toString() + ';'; }

module.exports = { patternTable, runnerSource };
