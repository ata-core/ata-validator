'use strict';

const { parsePointerPath } = require('./standard-schema');

// Standard Schema issues built where the errors happen. An issue is a message
// and a path of segments, so for `~standard` the combined generator
// (`rich: 'issue'`, see errPushC in lib/js-compiler-errors.js) writes those two
// and nothing else: no params, no schema path, and no path text that is put
// together only to be taken apart again. The list is kept in the reader's order
// by the same keys; where the keys do not settle it the program says so
// (`mo`), and issuesOf in lib/codegen-engine.js takes the plain errors instead.
// tests/test_standard_issues.js holds the two to the same answer.

// The source of an error's path of segments, frozen and shared between issues
// (parsePointerPath).
// `partsOf` and the others are the generator's (lib/js-compiler-errors.js), handed
// in because it loads this file and not the other way round.
function issuePath (ctx, pathExpr, { partsOf, keptPath, bindValue }) {
  const parts = !pathExpr || pathExpr === '""' ? { text: [''], at: [] } : partsOf(ctx, pathExpr);
  if (parts !== null) return parts.at.length === 0 ? bindValue(ctx, '_ph', parsePointerPath(parts.text[0])) : keptPath(ctx, parts, parsePointerPath);
  if (!ctx.closureVars.includes('_pp')) { ctx.closureVars.push('_pp'); ctx.closureVals.push(parsePointerPath); }
  return `_pp(${pathExpr})`;
}

// Adds an issue at its place. `S.os` holds the keys of `e`; a key below zero
// (a reference into a shared definition, or none) and a list whose keys are
// not all here leave the order open, which only matters from two issues on.
function apIssue (S, e, x, o) {
  let i = S.on;
  if (e === undefined) {
    // A list of its own, begun beside one that has keys here already.
    if (o < 0 || i !== 0) S.mo = false;
    S.on = i + 1; S.os[i] = o;
    return [x];
  }
  if (o < 0 || !S.mo || e.length !== i || i > 63) { S.mo = false; e.push(x); return e; }
  const os = S.os;
  S.on = i + 1;
  if (os[i - 1] <= o) { os[i] = o; e.push(x); return e; }
  // One place more first: writing past the end of `e` would grow it by a hole.
  e.push(x);
  let k = 0;
  while (i > 0 && (k = os[i - 1]) > o) { os[i] = k; e[i] = e[i - 1]; i--; }
  os[i] = o;
  e[i] = x;
  return e;
}

// The issue of an error that comes whole: a collapsed oneOf or anyOf, or one of
// a check that is not the schema's.
function issueOf (err) { return { message: err.message, path: parsePointerPath(err.instancePath ?? err.path) }; }
function apWhole (S, e, x, o) { return apIssue(S, e, issueOf(x), o); }

module.exports = { issuePath, apIssue, apWhole, issueOf };
