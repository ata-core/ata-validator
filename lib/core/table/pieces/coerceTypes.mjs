import feature from '../../../features/coerceTypes.js'
import { targetsOf } from '../../../kernels/local-refs.mjs'
import { pass } from '../helpers/passes.mjs'
export const coerceTypes = /* @__PURE__ */ pass(feature.coerceTypes, targetsOf)
