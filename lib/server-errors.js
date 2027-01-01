'use strict';

// The half of lib/compiled-server.js that lists errors, loaded when the first
// refused document's errors are read.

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

// What presentErrors asks of a Validator with no source file.
const NO_SOURCE = { _schemaPositions: undefined, _source: undefined };

// (data, wantsIssues) => the errors of a document the verdict refused, or the
// issues `~standard` gives for it. `parts` is what the module carries.
function lister ({ plain, noPairs, schema, errors, issues, more }) {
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
  return (data, wantsIssues) => wantsIssues ? issuesOf(data) : build(data);
}

module.exports = { lister, HELPERS };
