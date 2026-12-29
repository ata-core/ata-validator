// An edit of an error's value in sloppy code, where writing to a frozen value
// does nothing instead of throwing (tests/test_error_params_own.mjs makes the
// same edit in strict code). Every number goes up by one and a list grows by
// 'number' and 5, so that a validator that compared against the edited value
// would take the document it rejected.
module.exports = function edit (x) {
  for (const k of Object.keys(x)) if (typeof x[k] === 'number') x[k] = x[k] + 1
  if (Array.isArray(x)) { x[x.length] = 'number'; x[x.length] = 5 } else x.edited = 5
}
