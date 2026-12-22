'use strict';
// The patternFallback option, for the Validators of the Node 2.0 entries and
// ata-validator/v2/verdict-core: Validator.use(patternFallback). What a
// pattern ata cannot show to run in linear time gets
// (lib/pattern-fallback-scan.js). How the option is put on the class is
// lib/pattern-fallback-install.js. The browser and worker entry takes the
// import form, lib/core/table/pieces/patternFallback.mjs.
const { make } = require('../pattern-fallback-scan');
const { installer } = require('../pattern-fallback-install');

module.exports = { patternFallback: Object.freeze({ name: 'patternFallback', install: installer(make) }) };
