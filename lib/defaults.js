'use strict';

// The shared defaults pass with the full engine's pattern matcher.
const core = require('./defaults-core');

// patternProperties keys tested in linear time: the linear-time engine
// (lib/safe-regex.js, which validation uses for these patterns too) for a
// pattern in its subset, the platform RegExp otherwise, as validation does.
// A key that makes a backtracking pattern run for seconds then costs no more
// here than it does to validate. lib/js-compiler.js also hands patterns the
// RegExp runs in linear time to the RegExp, for speed; that check is left
// out here so the closure pass, which lite carries, does not pull it in.
// Loaded on the first pattern; most schemas have none.
const PROP_ESCAPE = /\\[pP]\{/;
function safeKeyMatcher(src) {
  if (!PROP_ESCAPE.test(src)) {
    try {
      const safe = require("./safe-regex");
      if (safe.patternIsSafe(src)) return safe.compileSafe(src);
    } catch {}
  }
  return core.keyPattern(src);
}

module.exports = {
  ...core,
  safeKeyMatcher,
  // A validator with the patternFallback option hands its own key matcher.
  buildDefaultsApplier: (schema, target, match) => core.buildDefaultsApplier(schema, target, match || safeKeyMatcher),
};
