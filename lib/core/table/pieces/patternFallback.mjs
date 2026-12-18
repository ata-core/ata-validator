// patternFallback is an option of the Node Validators (`shared`). The table
// core sends a pattern the platform RegExp does not run in linear time to the
// patterns piece, and refuses this one by its name.
import feature from '../../../features/patternFallback.js'
import { no } from '../engine.mjs'
export const patternFallback = /* @__PURE__ */ (() => ({ ...feature.patternFallback, e: 0, shared: 1, web: () => no('feature patternFallback is not one this Validator takes') }))()
