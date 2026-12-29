// Generated code for a validator that gets hot: the full Validator takes its
// calls over. Its errors carry the closest branch and come in the order of the
// schema, so this piece registers the two pieces that give the same here,
// and a validator's errors keep their shape when it gets hot.
import feature from '../../../features/codegen.js'
import { shipped } from '../helpers/feature.mjs'
import { branches } from './branches.mjs'
import { order } from './order.mjs'
const p = /* @__PURE__ */ shipped(feature.codegen)
export const codegen = /* @__PURE__ */ (() => ({ ...p, web: (api) => { api.Validator.use(branches, order); p.web(api) } }))()
