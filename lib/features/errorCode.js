'use strict';
// An error's code for the 2.0 Validator: Validator.use(errorCode). With it an
// error has `code` beside keyword, instancePath, schemaPath, params and
// message, the code the richErrors piece gives the same error, and the list
// comes in the order that piece gives. The other rich fields (path, expected,
// received, docUrl, detail, suggestion, rank, related) are the richErrors
// piece's, which takes this one's place where both are registered.
const { codeFor } = require('../error-code-table');
// As lib/enrich-error.js picks a code: one the engine stamped is kept, a name
// dependentRequired asks for is ATA7005, and a keyword without a code of its
// own is ATA9001.
// The errors of the branches an anyOf or oneOf tried get theirs the same way.
const enrich = (e) => {
  const nested = e.branchErrors;
  if (typeof e.code === 'string' && !nested) return e;
  const dependent = e.keyword === 'required' && typeof e.schemaPath === 'string' && e.schemaPath.endsWith('/dependentRequired');
  const out = { ...e, code: typeof e.code === 'string' ? e.code : dependent ? 'ATA7005' : codeFor(e.keyword, e.params && e.params.format) || 'ATA9001' };
  if (nested) out.branchErrors = nested.map((b) => b !== null && typeof b === 'object' ? enrich(b) : b);
  return out;
};
enrich.related = (errors) => errors;
module.exports = { errorCode: Object.freeze({ name: 'errorCode', enrich, web: require('../core/post').web }) };
