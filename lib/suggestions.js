'use strict';

const { levenshtein } = require('./levenshtein');
const { resolvePointer: walk, UNRESOLVED } = require('./pointer');

// Hand-coded format hints. Keep <=60 chars per text.
const FORMAT_HINTS = {
  email: (val) => {
    if (typeof val !== 'string') return null;
    const at = val.indexOf('@');
    if (at < 0) return "missing '@' and domain part";
    if (val.indexOf('@', at + 1) >= 0) return "multiple '@' characters";
    if (val.indexOf('.', at) < 0) return 'domain part missing dot';
    return null;
  },
  date: (val) => {
    if (typeof val !== 'string') return null;
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(val);
    if (!m) return 'expected YYYY-MM-DD layout';
    const mo = +m[2]; if (mo < 1 || mo > 12) return 'month must be 01-12';
    const d = +m[3]; if (d < 1 || d > 31) return 'day must be 01-31';
    return null;
  },
  uuid: (val) => {
    if (typeof val !== 'string') return null;
    if (!/^[0-9a-fA-F-]+$/.test(val)) return 'expected hex digits and dashes';
    return 'expected 8-4-4-4-12 hex layout';
  },
  ipv4: (val) => typeof val === 'string' ? 'expected four 0-255 octets separated by dots' : null,
};

// Edits that still read as a typo of a name this long. With a flat two, a
// missing `name` was "corrected" to `age`, and `c` to `a`.
function typoBudget (name) {
  const n = name.length;
  return n < 3 ? 0 : n < 5 ? 1 : 2;
}

// The letters of a word as bits, by their low five bits.
function letters (word) {
  let bits = 0;
  for (let i = 0; i < word.length; i++) bits |= 1 << (word.charCodeAt(i) & 31);
  return bits;
}

// The one string candidate nearest `target` within the budget, or null when
// none is near enough or two are equally near.
function nearest (target, candidates) {
  const budget = typoBudget(target);
  if (budget === 0) return null;
  const own = letters(target);
  let best = null;
  let bestDist = budget + 1;
  let tied = false;
  for (const c of candidates) {
    if (typeof c !== 'string' || Math.abs(c.length - target.length) > budget) continue;
    // One edit takes away at most one letter the other word lacks, so a word
    // with more of them than the budget is out before its distance is
    // computed. Two letters on one bit only let it through to that.
    const its = letters(c);
    let less = own & ~its;
    let more = its & ~own;
    for (let i = budget; i > 0; i--) { less &= less - 1; more &= more - 1; }
    if ((less | more) !== 0) continue;
    const d = levenshtein(target, c, budget);
    if (d === 0) continue;
    if (d < bestDist) { best = c; bestDist = d; tied = false; }
    else if (d === bestDist) tied = true;
  }
  return tied ? null : best;
}

function suggestEnumTypo (received, enumValues) {
  if (typeof received !== 'string') return null;
  if (!Array.isArray(enumValues) || enumValues.length > 30) return null;
  const best = nearest(received, enumValues);
  return best === null ? null : { text: `did you mean \`${best}\`?`, kind: 'typo' };
}

// The widest container a typo hint is offered on. `suggestEnumTypo` caps its
// candidate list for the same two reasons: past a certain width the nearest
// key stops being evidence of a typo, and the scan is a distance computation
// per key on a value the caller has already rejected.
const MAX_TYPO_CANDIDATES = 64;

function suggestRequiredTypo (missing, presentKeys) {
  if (!missing || presentKeys.length > MAX_TYPO_CANDIDATES) return null;
  const best = nearest(missing, presentKeys);
  return best === null ? null : { text: `did you mean \`${missing}\` instead of \`${best}\`?`, kind: 'similar-key' };
}

function suggestFormat (format, raw) {
  const fn = FORMAT_HINTS[format];
  const text = fn && fn(raw);
  return text ? { text, kind: 'format' } : null;
}

function suggestCoercion (expectedType, raw) {
  if (typeof raw !== 'string') return null;
  const whole = expectedType === 'integer';
  const fits = whole ? /^-?\d+$/.test(raw)
    : expectedType === 'number' ? /^-?\d+(\.\d+)?$/.test(raw)
      : expectedType === 'boolean' && (raw === 'true' || raw === 'false');
  return fits ? { text: `value would coerce; enable \`coerceTypes\` or pass ${whole ? 'an' : 'a'} ${expectedType}`, kind: 'coercion' } : null;
}

/**
 * Apply suggestion sources in priority order. Returns the first hit, or null.
 * @param err Enriched ValidationError (with `received`, `params`, `keyword`)
 * @param data The full input data (for required-typo)
 * @param at The value at `err.path`, already resolved by the caller, or
 *   UNRESOLVED when the caller has none to offer
 */
function suggestFor (err, data, at = UNRESOLVED) {
  const params = err.params || {};
  // The offending value itself. The caller resolves it once per error and
  // passes it here rather than having each source walk the document again.
  // A caller that passes only an enriched error falls back to un-quoting the
  // repr, which is what every source used to read.
  const raw = at !== UNRESOLVED ? at : parseReceived(err.received);
  switch (err.keyword) {
    case 'enum': return suggestEnumTypo(raw, params.allowedValues);
    case 'format': return suggestFormat(params.format, raw);
    case 'type': return suggestCoercion(params.type, raw);
    case 'required': {
      // A `required` error names the object the property is missing from,
      // on every engine, so its keys are the candidates. The value the
      // caller resolved is that object. A path that ends in the missing
      // name was once read as the name's own place and the hint taken from
      // the object one level up: under {"additionalProperties": {"required":
      // ["function"]}} the error at /function named a key of the root.
      const parent = at !== UNRESOLVED ? at : walk(data, err.path || '');
      if (parent && typeof parent === 'object') return suggestRequiredTypo(params.missingProperty, Object.keys(parent));
    }
  }
  return null;
}

function parseReceived (r) {
  if (typeof r === 'string' && r.startsWith('"')) { try { return JSON.parse(r); } catch {} }
  return r;
}

module.exports = { suggestFor, suggestEnumTypo, suggestRequiredTypo, suggestFormat, suggestCoercion };
