'use strict';

// The require() form of the pieces 2.0.0-rc.1 did not have, one file for the
// ten: ata-validator/features/<name> under `require` and `default`. Each is
// a getter, so a require() of one name loads that piece and no other, and
// not enumerable, so the other nine are never registered by accident. A
// piece is an ES module: Node requires it where require() of an ES module is
// available.
Object.defineProperties(exports, {
  pattern: { get: () => require('./pattern.mjs').pattern },
  deepEqual: { get: () => require('./deepEqual.mjs').deepEqual },
  more: { get: () => require('./more.mjs').more },
  unevaluated: { get: () => require('./unevaluated.mjs').unevaluated },
  dynamic: { get: () => require('./dynamic.mjs').dynamic },
  resources: { get: () => require('./resources.mjs').resources },
  lax: { get: () => require('./lax.mjs').lax },
  branches: { get: () => require('./branches.mjs').branches },
  order: { get: () => require('./order.mjs').order },
  abortEarly: { get: () => require('./abortEarly.mjs').abortEarly },
});
