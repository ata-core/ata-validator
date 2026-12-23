// The errorMessage keyword: the engine takes it, and the feature the 2.0
// Validator ships rewrites the messages.
import feature from '../../../features/errorMessages.js'
import { shipped } from '../helpers/feature.mjs'
import { ordered } from '../helpers/ordered.mjs'
export const errorMessages = /* @__PURE__ */ ordered(/* @__PURE__ */ shipped(feature.errorMessages, { K: { errorMessage: () => {} } }))
