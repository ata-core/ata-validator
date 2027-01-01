'use strict';
// What the web entry (lib/core/table/entry.mjs) does to a rejection where the
// richErrors, the verbose or the errorMessages feature is registered, as the
// 2.0 Validator's validate() does it (lib/validator-full.js): verbose first,
// then the errors presented, rich where the validator is, then the schema's
// own messages.
// The engine's errors are the plain ones in the order of the schema, which is
// what that presentation starts from. The schema it reads is the rewritten
// copy (lib/core/pre.js).

// The sort helpers/ordered.mjs hands over, for a page that registers a piece
// of these by itself.
let order = null;

// RichRejection of lib/rejections.js for this engine, whose plain errors carry
// nothing to strip but the code of abortEarly's fixed one. Where only the
// verdict was taken (`list` null) the errors are collected at the first read,
// from the document as it is then; one changed since so that it passes keeps its rejection, with an
// error that says so.
class Rejection {
  #how; #data; #list; #raw = null; #errors = null;
  constructor (how, data, list) {
    this.valid = false;
    this.#how = how; this.#data = data; this.#list = list;
  }
  _ataRaw () {
    if (this.#raw === null) {
      const how = this.#how, data = this.#data;
      how.unread = how.bare ? -1 : 0;
      let list = this.#list || how.engine.validate(data).errors;
      if (!list[0]) list = [{ keyword: 'validation', instancePath: '', schemaPath: '#', params: {}, message: 'schema validation failed' }];
      if (how.verbose) list = how.verbose({ errors: list }, how.root, data).errors;
      this.#raw = order && !how.bare ? order(how.root, list) : list;
    }
    return this.#raw;
  }
  get errors () {
    if (this.#errors === null) {
      const { enrich } = this.#how, raw = this._ataRaw(), opts = { data: this.#data };
      this.#errors = raw.map((e) => {
        if (enrich) return enrich(e, opts);
        if (e.code !== 'ATA9000') return e;
        const { code, ...plain } = e;
        return plain;
      });
      if (enrich && raw[1]) enrich.related(this.#errors);
    }
    return this.#errors;
  }
  toJSON () { return { valid: false, errors: this.errors }; }
}
Object.defineProperty(Rejection.prototype, 'errors', { enumerable: true });

const done = new WeakSet();
function web (api) {
  const { AFTER, F } = api;
  if (done.has(AFTER)) return;
  done.add(AFTER);
  AFTER.push((v, b) => {
    const o = v._options;
    // The errorCode piece stands where richErrors is not registered: a code alone.
    const rich = F.richErrors || F.errorCode;
    const enrich = o.richErrors !== false && rich ? rich.enrich : null;
    const verbose = o.verbose ? F.verbose.wrap : null;
    const messages = F.errorMessage && (JSON.stringify(b.schema) || '').includes('"errorMessage"') ? F.errorMessage.apply : null;
    if (!rich && !verbose && !messages) return;
    const { isValid, validate } = v._engine;
    // bare: nothing is added to the engine's own list, which is handed out as
    // it is, unsorted.
    const bare = !enrich && !verbose && !messages;
    // Made with the build, not at the first rejection: a schema whose copy
    // needs the rewrite and finds none registered is refused on its first
    // call, as every other missing piece is.
    const root = bare ? null : require('./pre').of(b, api).schemaObj;
    // abortEarly has one fixed error, which only verbose adds to.
    if (o.abortEarly && !verbose) return;
    // engine: `b.e` is the one without the options that change a document,
    // which have run by the time its errors are read (helpers/passes.mjs).
    // unread: rejections in a row whose errors nobody read. Below eight the
    // walk that decides collects them too, so a caller that reads some of them
    // never walks a rejection twice; from there it only decides, and a caller
    // of `.valid` alone pays for no message (a form of five fields, 0.06 us
    // against 3). Negative for a bare caller that has read one: it gets the
    // engine's answer itself from then on.
    const how = { engine: b.e || v._engine, verbose, enrich, root, bare, unread: 0 };
    v._engine = {
      isValid,
      validate: (d) => {
        let list = null;
        if (how.unread < 8) {
          const r = validate(d);
          if (r.valid || how.unread < 0) return r;
          how.unread++;
          list = r.errors;
        } else if (isValid(d)) return { valid: true, data: d, errors: [] };
        const out = new Rejection(how, d, list);
        if (!messages) return out;
        const errors = out.errors;
        const over = messages(errors, root);
        return over !== errors ? { valid: false, errors: over } : out;
      },
    };
  });
}

module.exports = { web, setOrder: (f) => { order = f; } };
