'use strict';

// The verdict half of lib/compiled.js: isValidObject() and isValidJSON(),
// answered as a Validator with the same options answers them, defaults filled
// in first under `useDefaults: true`. A bundler plugin puts this in place of `new Validator(schema)`
// when the code only ever asks for a boolean, so the error pipeline (the
// rejection classes, enrichment, suggestions, JSON positions) stays out of the
// bundle. Anything that reads errors needs ata-validator/compiled.

const { prepare, parse, installExtension, extendJSON } = require('./compiled-common');

function fromCompiledVerdict(mod, schema, options) {
  const { fill, isValid } = prepare(mod, schema, options, 'fromCompiledVerdict');
  const api = {
    isValidObject(data) {
      return isValid(data);
    },
    isValidJSON(text) {
      const p = parse(text);
      return p.error ? false : isValid(p.value);
    },
  };
  installExtension(api, schema, (base, ext) => ({
    isValidObject: (d) => base.isValidObject(d) && ext.check(d),
    isValidJSON: extendJSON(base, ext, fill).isValidJSON,
  }));
  return api;
}

module.exports = { fromCompiledVerdict };
