// An edit of an error's params in sloppy code, for tests/test_table_error_params.mjs:
// this file is a CommonJS module and not strict.
module.exports = (x) => { if (Array.isArray(x)) { x[x.length] = 'number'; x[0] = 50 } else { x.edited = 50; for (const k in x) x[k] = 50 } }
