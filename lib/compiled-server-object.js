'use strict';

const { installExtension } = require('./compiled-common');
const { _extended } = require('./compiled-object');
const { installStandard } = require('./standard-schema');

// A validator handed to other code: a module's answers with `~standard` and
// _extendChecks, as fromCompiledObject puts them around another module.
// `schema` is the one compiledSchemaFor returns.
function serverObject (mod, schema) {
  const api = { validate: mod.validate, isValidObject: mod.isValid };
  installExtension(api, schema, _extended);
  installStandard(api, () => schema, (self, value) => self.validate(value));
  return api;
}

module.exports = { serverObject };
