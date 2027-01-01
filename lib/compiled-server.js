'use strict';

// What a module of `serverModuleFor` (ata-validator/build) takes from the package:
// validate() and the issues of `~standard` as the runtime's Validator answers
// them, over a verdict and error programs written at build time. The verdict
// is asked first, and an error program is built at the first rejection whose
// errors are read. tests/test_server_module.js holds it to the runtime.

const { presentErrors, _enrichLazy } = require('./rejections');
const { richBuilder } = require('./rich-builder');
const rt = require('./combined-runtime');
const { errorSite, makeRich, makeRichAny, apRich, apRaw } = require('./enrich-site');
const { apIssue, apWhole, issueOf } = require('./issue-site');
const { parsePointerPath } = require('./standard-schema');
const { BY_INDEX } = require('./kept-paths');

const EMPTY = Object.freeze([]);
// The error program answers valid where the verdict said no: reported, never
// turned into an acceptance.
const DISAGREES = Object.freeze([Object.freeze({ keyword: 'validation', instancePath: '', schemaPath: '#', params: Object.freeze({}), message: 'schema validation failed' })]);

// What the written programs call. lib/aot-impl.js (serverProgram) finds each by
// identity among the values the generator bound.
const cpLen = (s, e = s.length) => {
  for (let i = 0; i < e; i++) if (((s.charCodeAt(i) - 0xD800) >>> 0) < 0x400) { let n = 0; for (const _ of s) n++; return n; }
  return s.length;
};
const flat = (path) => Object.keys({ [path]: 0 })[0];
const MAKERS = { flat, asIs: (path) => path, segments: parsePointerPath };
const freezeAll = (v) => { if (v !== null && typeof v === 'object') { Object.values(v).forEach(freezeAll); Object.freeze(v); } return v; };
const HELPERS = {
  ap: rt.ap, apKeyed: rt.apKeyed, sr: rt.sr, srX: rt.srX,
  _OP: rt._OP, _gp: rt._gp, _S: rt._S, _hop: rt._hop, _h: rt._h, _ok: rt._ok, _hall: rt._hall, _xk: rt._xk, _pe: rt._pe, _anT: rt._anT, _anF: rt._anF, _rb: rt._rb,
  get _deq() { return rt._deq; },
  get __ataCollapse() { return rt.__ataCollapse; },
  get __ataMulti() { return rt.__ataMulti; },
  makeRich, makeRichAny, apRich, apRaw, apIssue, apWhole, parsePointerPath, at1: BY_INDEX[1], at2: BY_INDEX[2], at3: BY_INDEX[3],
};
const GIVEN = Object.assign(Object.create(HELPERS), {
  VALID: Object.freeze({ valid: true, errors: EMPTY }),
  cpLen,
  state: rt.apState,
  site: errorSite,
  path: freezeAll,
  frozen: freezeAll,
  kept: (text, make, far) => ({ text, make: MAKERS[make], far: MAKERS[far], kept: null }),
  get __ataSafeRe() { return require('./safe-regex').compileSafe; },
});

// LazyRejection of lib/rejections.js with what a module needs of it: an object
// of five fields cost a caller that stops at the first error a nanosecond more.
class ServerRejection {
  #build; #data; #errors = null;
  constructor (build, data) {
    this.valid = false;
    this.#build = build;
    this.#data = data;
  }
  get errors () {
    if (this.#errors === null) this.#errors = this.#build(this.#data);
    return this.#errors;
  }
  toJSON () { return { valid: false, errors: this.errors }; }
}
Object.defineProperty(ServerRejection.prototype, 'errors', { enumerable: true });

// What presentErrors asks of a Validator with no source file.
const NO_SOURCE = { _schemaPositions: undefined, _source: undefined };

function server (verdict, { plain, noPairs, schema, errors, issues, more }) {
  const enrich = plain ? null : _enrichLazy;
  let root = null;
  let read = null;
  const present = (raw, data) => presentErrors(raw, data, null, NO_SOURCE, root, enrich);
  const build = (data) => {
    if (read === null) {
      root = schema();
      const program = errors(GIVEN);
      program._noPairs = noPairs;
      read = richBuilder(program, root, present, DISAGREES, plain, plain, more);
    }
    return read(data);
  };
  // Two errors whose order the issue program cannot tell come from the other.
  let listed = null;
  const issuesOf = (data) => {
    if (listed === null) listed = issues === null ? false : issues(GIVEN);
    let out = null;
    if (listed !== false) {
      const r = listed(data);
      if (r.valid) out = [];
      else if (r.mo || r.errors.length < 2) out = r.errors;
    }
    if (out === null) return build(data).map(issueOf);
    const own = more === null ? null : more(data);
    if (own !== null) for (const e of own) out.push(issueOf(e));
    return out.length > 0 ? out : DISAGREES.map(issueOf);
  };
  return {
    validate: (data) => verdict(data) ? { valid: true, data, errors: EMPTY } : new ServerRejection(build, data),
    standard: (value) => verdict(value) ? { value } : { issues: issuesOf(value) },
  };
}

module.exports = { server, HELPERS };
