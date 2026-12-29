'use strict';

// Only coerceTypes and removeAdditional need this matcher. Both throw
// when neither RegExp spelling compiles. Defaults has its own fallback.
module.exports = function keyMatcher (api) {
  const plain = (src) => { try { return new RegExp(src, 'u'); } catch { return new RegExp(src); } };
  return (src) => {
    if (api.onPlatform(src)) return plain(src);
    const safe = api.F.patterns;
    if (!safe) throw new Error("ata2: patterns, Validator.use(patterns) after import { patterns } from 'ata-validator/features/patterns' (or load(schema) from 'ata-validator/load')");
    try { return safe.compileSafe(src); } catch {}
    return plain(src);
  };
};
