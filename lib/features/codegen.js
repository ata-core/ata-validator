'use strict';
// Generated code for a validator that gets hot, for the 2.0 Validator:
// Validator.use(codegen). The full Validator with the code generator is a
// chunk of its own (lib/small-tier.js), loaded by the first hot validator,
// and not where code generation is blocked (a strict Content-Security-Policy),
// where it would decline every schema.
const { compileFunction } = require('../compile-fn');
let allowed = null;
function load() {
  if (allowed === null) { try { allowed = compileFunction('return 1')() === 1; } catch { allowed = false; } }
  return allowed ? import('../small-tier.js') : Promise.resolve(null);
}

// On the web entry (lib/core/table/entry.mjs): each call of a validator is counted,
// and one that gets hot (1000 calls within a second) hands its calls over to
// the full Validator once that has loaded and built, as _count and _tierUp of
// lib/validator-full.js do.
const later = typeof requestIdleCallback === 'function' ? (f) => requestIdleCallback(f, { timeout: 1000 }) : (f) => setTimeout(f, 0);
function web ({ Validator, AFTER, F }) {
  if (Validator.prototype._tierUp) return;
  Validator.prototype._tierUp = function () {
    if (this._engine === null) this._build();
    // One that holds a patternFallback matcher stays where the matcher is
    // asked: generated code would hand the pattern to the RegExp.
    if (this._pf && this._pf.matchers.size) return Promise.resolve(false);
    const o = this._options;
    const opts = o.richErrors === false || !F.richErrors ? { ...o, richErrors: false } : o;
    return load().then((m) => m === null ? false : new Promise((resolve) => later(() => {
      const full = (m.default || m).full(this._rawSchema ?? this._schemaObj, opts);
      if (this._added !== null) for (const s of this._added) full.addSchema(s);
      full.isValidObject(null);
      // The errors of one rejection read here too: the first read of a
      // rejection's errors compiles the one-pass error program, and this
      // takes that compile out of the requests. The second read still
      // compiles (lib/validator-core.js, _switchOnePass), on the first
      // rejected request instead of the second; reading twice here would put
      // validate() on the one-pass function for accepted documents too.
      // A read that throws would throw on a caller's read just the same;
      // here it must not stop the hand-over.
      try { void full.validate(null).errors; } catch {}
      this._engine = { isValid: (d) => full.isValidObject(d), validate: (d) => full.validate(d) };
      resolve(true);
    })), () => false);
  };
  AFTER.push((v) => {
    const { isValid, validate } = v._engine;
    let calls = 0; let start = 0;
    const count = () => {
      if (++calls < 1000) { if (calls === 1) start = Date.now(); return; }
      if (calls !== 1000) return;
      if (Date.now() - start > 1000) { calls = 0; return; }
      v._tierUp();
    };
    v._engine = { isValid: (d) => (count(), isValid(d)), validate: (d) => (count(), validate(d)) };
  });
}

module.exports = { codegen: Object.freeze({ name: 'codegen', load, web }) };
