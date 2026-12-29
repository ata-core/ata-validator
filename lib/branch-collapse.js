'use strict';

// Branch collapse: when no branch of an anyOf or oneOf matches, listing every
// branch's errors tells a reader that nothing fit without telling them which
// branch they meant. This scores the branches, reports the one that came
// closest, and keeps its errors under `branchErrors` for the pretty renderer.
//
// There is one implementation, and it is `__ataCollapse` below. A standalone
// module imports nothing, so the generated code cannot require this file; it
// carries a copy emitted by `embedSource()` from these very functions instead
// of a second hand-written one. That is why the internals are written in the
// positional form the generated code calls, and why each function reaches the
// others only through properties on itself (`__ataCollapse.F`, `.M`,
// `__ataScore.S`): a bundler that minifies names renames a function and every
// call to it, and the text toString() gives then called names the embed did
// not declare. A function's reference to its own name stays consistent, and
// property names are not renamed.

// How much a failing keyword says about intent. A branch that fails on `type`
// was probably not the branch the author meant; one that fails on `minLength`
// probably was, and is the better thing to show. The error count dominates, so
// a branch with one complaint always beats a branch with three.
const __ATA_SEVERITY = {
  type: 10,
  const: 8,
  enum: 8,
  required: 5,
  format: 3,
  minLength: 3,
  maxLength: 3,
  minimum: 3,
  maximum: 3,
  pattern: 3,
  additionalProperties: 2,
  unevaluatedProperties: 2,
  unevaluatedItems: 2,
};

function __ataScore (errs) {
  if (!errs || !errs.length) return 0;
  const sev = __ataScore.S;
  let s = 0;
  for (const e of errs) s += sev[e.keyword] || 4;
  return errs.length * 100 + s; // primary: count, secondary: severity
}
__ataScore.S = __ATA_SEVERITY;

// `br` is one entry per branch in declaration order: {valid, errors} and a
// `title`, or the titles in `titles` when given (the generated code passes
// each branch's result as it is rather than copying it to add one).
// Returns the single error to report, or null when the keyword is satisfied.
// oneOf passed by more than one branch; generated code builds it from a count.
function __ataMulti (passIdx, total, pp, sp, o) {
  const multi = {
    code: 'ATA4002',
    keyword: 'oneOf',
    instancePath: pp || '',
    path: pp || '',
    schemaPath: sp,
    message: 'value matched ' + passIdx.length + ' of ' + total + ' oneOf variants, expected exactly one',
    params: { passingSchemas: passIdx },
  };
  if (o !== null) Object.defineProperty(multi, '_o', { value: o });
  return multi;
}

function __ataCollapse (kw, br, pp, sp, o, titles) {
  let passN = 0;
  for (let i = 0; i < br.length; i++) if (br[i].valid) passN++;
  const pass = { length: passN };
  if (kw === 'oneOf') {
    if (pass.length === 1) return null;
    if (pass.length > 1) {
      const passIdx = [];
      for (let i = 0; i < br.length; i++) if (br[i].valid) passIdx.push(i);
      return __ataCollapse.M(passIdx, br.length, pp, sp, o);
    }
  } else if (pass.length >= 1) {
    return null;
  }
  let bi = 0;
  let bs = Infinity;
  for (let i = 0; i < br.length; i++) {
    const s = __ataCollapse.F(br[i].errors);
    if (s < bs) { bs = s; bi = i; }
  }
  const best = br[bi];
  // The ordering key, when there is one, is not enumerable: the error is
  // otherwise in the shape it is handed out in, and a caller that reads it
  // as it comes (the combined function's one-pass result) does not copy it.
  const none = {
    code: kw === 'oneOf' ? 'ATA4001' : 'ATA4003',
    keyword: kw,
    instancePath: pp || '',
    path: pp || '',
    schemaPath: sp,
    message: 'value matched 0 of ' + br.length + ' ' + kw + ' variants',
    params: !best ? { variants: 0 } : { variants: br.length, closest: bi, closestName: (titles !== undefined ? titles[bi] : best.title) || ('variant ' + (bi + 1)) },
    branchErrors: best ? best.errors : [],
  };
  if (o !== null) Object.defineProperty(none, '_o', { value: o });
  return none;
}

__ataCollapse.M = __ataMulti;
__ataCollapse.F = __ataScore;

// The named-argument form the interpreter and the tests call.
function collapseBranches ({ keyword, branchResults, parentPath, parentSchemaPath, ordinal }) {
  return __ataCollapse(keyword, branchResults, parentPath, parentSchemaPath, ordinal === undefined ? null : ordinal);
}

// The four declarations as source, for the generated code to carry. Derived
// from the functions above rather than written out again, so a fix to one
// cannot miss the other. `tests/test_branch_collapse.js` runs both.
function embedSource () {
  return 'const __ATA_SEVERITY=' + JSON.stringify(__ATA_SEVERITY) + ';' +
    'const __ataScore=' + __ataScore.toString() + ';__ataScore.S=__ATA_SEVERITY;' +
    'const __ataMulti=' + __ataMulti.toString() + ';' +
    'const __ataCollapse=' + __ataCollapse.toString() + ';__ataCollapse.M=__ataMulti;__ataCollapse.F=__ataScore;';
}

module.exports = { collapseBranches, scoreBranch: __ataScore, SEVERITY: __ATA_SEVERITY, embedSource, _collapse: __ataCollapse, _multi: __ataMulti };
