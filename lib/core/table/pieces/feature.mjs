// A feature the 2.0 Validator ships, as a piece. Where it reads a schema in an
// older spelling it asks the registered draft7 feature for the rewrites that
// Validator uses. The draft7 piece here reads such a schema node by node and
// has none of them, so they come with this module, for a validator that has
// the piece registered.
import rewrites from '../../../draft7.js'
import { miss, D7 } from '../engine.mjs'
const seen = new WeakMap()
const old = (api) => {
  if (!seen.has(api)) seen.set(api, { ...api, F: Object.create(api.F, { draft7: { get: () => api.F[D7] ? rewrites : miss('a schema in an older spelling', D7) } }) })
  return seen.get(api)
}
// `shared`: the piece is also the feature the Node 2.0 Validators take.
export const shipped = (feature, e) => ({ ...feature, e, shared: 1, web: (api) => feature.web(old(api)) })
