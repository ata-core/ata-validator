'use strict';
// TRIAL (perf/root-common-set): the code of an error without the other rich
// fields. Registered under the name the core asks for, richErrors, so this
// trial measures bytes and the rehearsal; the real piece gets its own name.
const { codeFor } = require('../error-code-table');
const enrich = (e) => {
  if (typeof e.code === 'string') return e;
  const dependent = e.keyword === 'required' && typeof e.schemaPath === 'string' && e.schemaPath.endsWith('/dependentRequired');
  return { ...e, code: dependent ? 'ATA7005' : codeFor(e.keyword, e.params && e.params.format) || 'ATA9001' };
};
enrich.related = (errors) => errors;
module.exports = { richErrors: Object.freeze({ name: 'richErrors', enrich, web: require('../core/post').web }) };
