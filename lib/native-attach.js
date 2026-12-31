'use strict';

// Sets up the native engine for one validator: its compiled schema and its
// slot in the addon's fast registry, which the buffer APIs read. Kept out of
// lib/validator-core.js so the browser build, which has no addon, maps this
// file to lib/native-attach.browser.js and leaves it out.
function attachNative(self, native) {
  if (!native) return;
  if (!self._schemaStr) self._schemaStr = JSON.stringify(self._schemaObj);
  let nativeSchemaStr = self._schemaStr;
  // A boolean root references nothing, so the registry has nowhere to go and
  // is left out; merging it used to throw on `true` and `false`.
  if (self._schemaMap.size > 0 && typeof self._schemaObj === 'object' && self._schemaObj !== null) {
    const merged = JSON.parse(self._schemaStr);
    if (!merged.$defs) merged.$defs = {};
    // The registry goes into $defs under generated names. A name the
    // schema already uses, or two ids that flatten to one name, would put
    // one schema where another is referenced; the native engine is then
    // left out and the JS engines answer.
    for (const [id, s] of self._schemaMap) {
      const name = '__ext_' + id.replace(/[^a-zA-Z0-9]/g, '_');
      if (Object.prototype.hasOwnProperty.call(merged.$defs, name)) { self._fastSlot = -1; return; }
      merged.$defs[name] = s;
    }
    nativeSchemaStr = JSON.stringify(merged);
  }
  // The fast registry is a fixed array of slots in the addon, and registering
  // a distinct schema past the last one throws. It is an accelerator for the
  // buffer path, not a requirement, so a full registry leaves the slot at -1
  // and the buffer methods answer from the JS engine instead. Letting this
  // throw made every validator built after the 4096th unusable on that path.
  // A schema the native engine declines to compile (a pattern RE2 cannot
  // take) goes the same way.
  try {
    self._compiled = new native.CompiledSchema(nativeSchemaStr);
    self._fastSlot = native.fastRegister(nativeSchemaStr);
  } catch {
    self._compiled = null;
    self._fastSlot = -1;
  }
}

// The buffer APIs on the native engine's fast slot, or through validate()
// for the shapes lib/buffer-gate.js routes and a validator with no slot.
function installFast(self, native, bufferNeedsSlowPath, installSlowBufferApis) {
  if (bufferNeedsSlowPath(self._schemaObj, self._schemaMap, self._keywords, self._userFormats)) return installSlowBufferApis(self);
  self._ensureNative();
  const slot = self._fastSlot;
  if (!(slot >= 0)) return installSlowBufferApis(self);
  // The bytes of a document, or null for a string with a surrogate outside a
  // pair: it has no UTF-8 form, Buffer.from writes U+FFFD in the surrogate's
  // place, and the addon would answer for that other document (wellFormed in
  // lib/validator-core.js). The JS path answers such a string from the string.
  const { wellFormed } = require('./validator-core')._internals;
  const bytes = (b, who) => {
    if (typeof b === 'string') return wellFormed(b) ? Buffer.from(b) : null;
    if (b instanceof Uint8Array) return b;
    throw new TypeError(`${who}() requires a Buffer, Uint8Array, or string. For parsed objects, use isValidObject().`);
  };
  // null from the addon is a document it cannot answer as validate() does: a
  // name twice in an object it reads, where JSON.parse keeps the last value,
  // or a string simdjson refuses and JSON.parse reads (a surrogate escape
  // outside a pair). The JS path answers that document, and only that one;
  // for NDJSON it reads every line, so a line that is not UTF-8 is held to
  // the same strict decode (lib/buffer-slow.js) as the rest.
  const slow = {};
  installSlowBufferApis(slow, (text) => self.isValidJSON(text));
  const lines = (u, r) => {
    if (r === null || r.indexOf(null) === -1) return r;
    const js = slow.isValidNDJSON(u);
    for (let i = 0; i < r.length; i++) if (r[i] === null) r[i] = js[i];
    return r;
  };
  self.isValid = (b) => {
    const u = bytes(b, 'isValid');
    if (u === null) return slow.isValid(b);
    const r = native.rawFastValidate(slot, u);
    return r === null ? slow.isValid(u) : r;
  };
  self.isValidPrepadded = (paddedBuffer, jsonLength) => {
    // The same first-argument rule as without the addon (lib/buffer-slow.js).
    if (!(paddedBuffer instanceof Uint8Array)) return slow.isValidPrepadded(paddedBuffer, jsonLength);
    const r = native.rawFastValidate(slot, paddedBuffer, jsonLength);
    return r === null ? slow.isValidPrepadded(paddedBuffer, jsonLength) : r;
  };
  self.isValidParallel = (b) => { const u = bytes(b, 'isValidParallel'); return u === null ? slow.isValidParallel(b) : lines(u, native.rawParallelValidate(slot, u)); };
  self.isValidNDJSON = (b) => { const u = bytes(b, 'isValidNDJSON'); return u === null ? slow.isValidNDJSON(b) : lines(u, native.rawNDJSONValidate(slot, u)); };
  self.countValid = (b) => {
    const u = bytes(b, 'countValid');
    const r = u === null ? slow.isValidNDJSON(b) : self.isValidNDJSON(u);
    let n = 0;
    for (let i = 0; i < r.length; i++) if (r[i]) n++;
    return n;
  };
  self.batchIsValid = (buffers) => {
    let n = 0;
    for (const b of buffers) {
      if (!(b instanceof Uint8Array)) throw new TypeError('batchIsValid() requires Buffer or Uint8Array elements');
      const r = native.rawFastValidate(slot, b);
      if (r === null ? slow.isValid(b) : r) n++;
    }
    return n;
  };
}

attachNative.installFast = installFast;
module.exports = attachNative;
