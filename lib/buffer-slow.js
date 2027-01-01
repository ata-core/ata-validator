'use strict';

// The buffer APIs answered through validate(): what lib/buffer-gate.js
// installs without the addon and for the shapes it routes. A file of its own
// so the edge entry (lib/host.edge.js), which has no addon to route around,
// takes this and leaves the gate's shape list out.

// Loaded once a validator exists, so the core is loaded already.
const { jsonText } = require('./validator-core')._internals;

// The text of a document, or null for bytes that are not UTF-8 (jsonText in
// lib/validator-core.js),
// which answer false as they do on the native engine.
function toText(input, name) {
  if (typeof input === 'string') return input;
  if (input instanceof Uint8Array) { try { return jsonText(input); } catch { return null; } }
  throw new TypeError(`${name}() requires a Buffer, Uint8Array, or string. For parsed objects, use isValidObject().`);
}

// The lines of NDJSON: strings when the whole input is UTF-8, else the bytes
// of each line, split at the newline byte, which no other UTF-8 sequence
// contains, so a line that is not UTF-8 fails alone, as it does on the native
// engine. Zero-length lines are the caller's to skip.
function lines(input, name) {
  const text = toText(input, name);
  if (text !== null) return text.split('\n');
  const out = [];
  let i = 0;
  for (let j; (j = input.indexOf(10, i)) >= 0; i = j + 1) out.push(input.subarray(i, j));
  out.push(input.subarray(i));
  return out;
}

// Replaces the instance's buffer APIs with versions that decode the bytes and
// ask isValidJSON(), which answers as validate() does on the parsed value and
// reads text the scanner covers without parsing it (a small document went from
// 350 to 155 ns without the addon). Its own native route is behind this same
// gate, so a schema routed here never reaches the walker through it.
// `isValidText`: what answers a document's text, the validator's own
// isValidJSON unless given (lib/native-attach.js gives it for the documents
// the addon leaves to JS).
// Whether the first argument of isValidPrepadded is a buffer it reads: a
// Buffer or a Uint8Array. A string or another view over bytes (a DataView, a
// Uint16Array) answers false whatever the length; anything else is not bytes
// at all and throws, whatever the length. The addon read a DataView with a
// length in range as if it were the buffer and checked a string as text
// whatever the length; without it every one of these answered false, an
// object too, which the addon threw for. Asked here and in
// lib/native-attach.js, before the addon.
function prepadded(paddedBuffer) {
  if (paddedBuffer instanceof Uint8Array) return true;
  if (typeof paddedBuffer === 'string' || ArrayBuffer.isView(paddedBuffer)) return false;
  throw new TypeError('isValidPrepadded() requires a Buffer or Uint8Array and the length of its JSON text. createPaddedBuffer() makes both.');
}
function installSlowBufferApis(validator, isValidText = (text) => validator.isValidJSON(text)) {
  const ok = (input, name) => { const text = toText(input, name); return text !== null && isValidText(text); };
  validator.isValid = (input) => ok(input, 'isValid');
  // The length is the caller's, so it is held to the buffer: a view past its
  // end read the bytes of whatever shared the pool, and answered on them.
  validator.isValidPrepadded = (paddedBuffer, jsonLength) => {
    if (!prepadded(paddedBuffer) || !Number.isInteger(jsonLength) || jsonLength < 0 || jsonLength > paddedBuffer.byteLength) return false;
    return ok(paddedBuffer.subarray(0, jsonLength));
  };
  const ndjson = (input, name) => {
    const out = [];
    for (const line of lines(input, name)) {
      if (line.length === 0) continue; // the native loop skips zero-length lines only
      out.push(ok(line));
    }
    return out;
  };
  validator.isValidNDJSON = (input) => ndjson(input, 'isValidNDJSON');
  validator.isValidParallel = (input) => ndjson(input, 'isValidParallel');
  validator.countValid = (input) => {
    let n = 0;
    for (const v of ndjson(input, 'countValid')) if (v) n++;
    return n;
  };
  validator.batchIsValid = (buffers) => {
    let n = 0;
    for (const b of buffers) {
      if (!(b instanceof Uint8Array)) throw new TypeError('batchIsValid() requires Buffer or Uint8Array elements');
      if (ok(b)) n++;
    }
    return n;
  };
}

module.exports = { installSlowBufferApis };
