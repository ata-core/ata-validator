import feature from '../../../features/verbose.js'
import { shipped } from '../helpers/feature.mjs'
import { ordered } from '../helpers/ordered.mjs'
export const verbose = /* @__PURE__ */ ordered(/* @__PURE__ */ shipped(feature.verbose))
