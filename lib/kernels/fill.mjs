// The shared default pass, for a schema whose defaults the IR does not
// specialize (a cycle, or a default behind patternProperties). A module of
// its own, which a bundle leaves out when no default needs it. The pass is
// lib/defaults.js as an ES module (./defaults.mjs, generated); the key
// matcher here is that file's own: a patternProperties key on the linear
// engine where the pattern is in its subset, the platform RegExp otherwise.
import { buildDefaultsApplier as build, keyPattern } from './defaults.mjs'
import { targetsOf } from './local-refs.mjs'
import { compileSafe, patternIsSafe } from './safe-re.mjs'
const PROP_ESCAPE = /\\[pP]\{/
const safeKeyMatcher = (src) => {
  if (!PROP_ESCAPE.test(src)) {
    try { if (patternIsSafe(src)) return compileSafe(src) } catch {}
  }
  return keyPattern(src)
}
export const buildDefaultsApplier = (schema, keyMatcher) => build(schema, targetsOf(schema), keyMatcher || safeKeyMatcher)
// The pass with the module's own matchers, by pattern (a module whose
// patterns are pattern tables, lib/ir/emit.mjs), the platform RegExp for the
// others: a bundle of it carries no engine.
export const buildDefaultsApplierWith = (schema, matchers) => build(schema, targetsOf(schema), (p) => matchers.get(p) || keyPattern(p))
