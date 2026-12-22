import feature from '../../../features/defaults.js'
import { targetsOf } from '../../../kernels/local-refs.mjs'
import { pass } from '../helpers/passes.mjs'
export const defaults = /* @__PURE__ */ pass(feature.defaults, targetsOf)
