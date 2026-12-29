'use strict';
// The `errorMessage` keyword for the 2.0 Validator: Validator.use(errorMessages).
const { applyErrorMessages } = require('../error-messages');

// On the web entry (lib/core/table/entry.mjs): the engine is told that the messages
// of a schema with the keyword are rewritten here, and takes it.
const post = require('../core/post');
function web (api) {
  api.P.em = true;
  post.web(api);
}

module.exports = { errorMessages: Object.freeze({ name: 'errorMessage', apply: applyErrorMessages, web }) };
