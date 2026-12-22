import feature from '../../../features/removeAdditional.js'
import { targetsOf } from '../../../kernels/local-refs.mjs'
import { pass } from '../helpers/passes.mjs'
export const removeAdditional = /* @__PURE__ */ pass(feature.removeAdditional, targetsOf)
