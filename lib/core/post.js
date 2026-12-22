'use strict';
// What the web entry (lib/core/table/entry.mjs) does to a rejection where the
// richErrors, the verbose or the errorMessages feature is registered, as the
// 2.0 Validator's validate() does it (lib/validator-full.js): verbose first,
// then the errors presented by lib/rejection-core.js, rich where the
// validator is, then the schema's own messages.
// The engine's errors are the plain ones in the order of the schema, which is
// what that presentation starts from. The schema it reads is the rewritten
// copy (lib/core/pre.js).
const { RichRejection } = require('../rejection-core');

const done = new WeakSet();
function web (api) {
  const { AFTER, F } = api;
  if (done.has(AFTER)) return;
  done.add(AFTER);
  AFTER.push((v, b) => {
    const o = v._options;
    const enrich = o.richErrors !== false && F.richErrors ? F.richErrors.enrich : null;
    const verbose = o.verbose ? F.verbose.wrap : null;
    const messages = F.errorMessage && (JSON.stringify(b.schema) || '').includes('"errorMessage"') ? F.errorMessage.apply : null;
    if (enrich === null && verbose === null && messages === null) return;
    const { isValid, validate } = v._engine;
    const abort = !!o.abortEarly && verbose === null;
    // Made with the build, not at the first rejection: a schema whose copy
    // needs the rewrite and finds none registered is refused on its first
    // call, as every other missing piece is.
    const root = require('./pre').of(b, api).schemaObj;
    v._engine = {
      isValid,
      validate: (d) => {
        let r = validate(d);
        if (r.valid || abort) return r;
        if (verbose !== null) r = verbose(r, root, d);
        const out = new RichRejection(r, d, null, v, root, enrich);
        if (messages === null) return out;
        const errors = out.errors;
        const over = errors.length ? messages(errors, root) : errors;
        return over !== errors ? { valid: false, errors: over } : out;
      },
    };
  });
}

module.exports = { web };
