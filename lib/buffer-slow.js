'use strict';

// The buffer APIs answered through validate(): what lib/buffer-gate.js
// installs without the addon and for the shapes it routes. A file of its own
// so the edge entry (lib/host.edge.js), which has no addon to route around,
// takes this and leaves the gate's shape list out.

function toText(input, name) {
  if (typeof input === 'string') return input;
  if (input instanceof Uint8Array) return Buffer.from(input.buffer, input.byteOffset, input.byteLength).toString('utf8');
  throw new TypeError(`${name}() requires a Buffer, Uint8Array, or string. For parsed objects, use isValidObject().`);
}

// Replaces the instance's buffer APIs with versions that decode the bytes and
// ask isValidJSON(), which answers as validate() does on the parsed value and
// reads text the scanner covers without parsing it (a small document went from
// 350 to 155 ns without the addon). Its own native route is behind this same
// gate, so a schema routed here never reaches the walker through it.
// `isValidText`: what answers a document's text, the validator's own
// isValidJSON unless given (lib/native-attach.js gives it for the documents
// the addon leaves to JS).
function installSlowBufferApis(validator, isValidText = (text) => validator.isValidJSON(text)) {
  validator.isValid = (input) => isValidText(toText(input, 'isValid'));
  // The length is the caller's, so it is held to the buffer: a view past its
  // end read the bytes of whatever shared the pool, and answered on them.
  validator.isValidPrepadded = (paddedBuffer, jsonLength) => {
    if (!(paddedBuffer instanceof Uint8Array) || !Number.isInteger(jsonLength) || jsonLength < 0 || jsonLength > paddedBuffer.byteLength) return false;
    return isValidText(Buffer.from(paddedBuffer.buffer, paddedBuffer.byteOffset, jsonLength).toString('utf8'));
  };
  const ndjson = (input, name) => {
    const lines = toText(input, name).split('\n');
    const out = [];
    for (const line of lines) {
      if (line === '') continue; // the native loop skips zero-length lines only
      out.push(isValidText(line));
    }
    return out;
  };
  validator.isValidNDJSON = (input) => ndjson(input, 'isValidNDJSON');
  validator.isValidParallel = (input) => ndjson(input, 'isValidParallel');
  validator.countValid = (input) => {
    let n = 0;
    for (const ok of ndjson(input, 'countValid')) if (ok) n++;
    return n;
  };
  validator.batchIsValid = (buffers) => {
    let n = 0;
    for (const b of buffers) {
      if (!(b instanceof Uint8Array)) throw new TypeError('batchIsValid() requires Buffer or Uint8Array elements');
      if (isValidText(toText(b, 'batchIsValid'))) n++;
    }
    return n;
  };
}

module.exports = { installSlowBufferApis };
