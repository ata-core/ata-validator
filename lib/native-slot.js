'use strict';

// What only the native engine needs from the error path, registered by its
// loader (lib/native-load.js) when the addon loads and null until then:
// `fromNative`, the table for the numeric codes it reports
// (lib/native-codes.js), which lib/enrich-error.js reads, and `word`, the
// message for an error it reports without one, which lib/standard-schema.js
// reads. Those two files required the table and the words themselves before,
// so a bundle for a Worker, which has no addon, carried both unless the
// bundler applied the package.json `browser` field.
module.exports = { fromNative: null, word: null };
