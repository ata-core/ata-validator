// Standard Schema: the table core has `~standard` of its own, so this piece
// adds nothing there. It is the feature the Node Validators take (`shared`).
import feature from '../../../features/standardSchema.js'
export const standardSchema = /* @__PURE__ */ (() => ({ ...feature.standardSchema, e: 0, shared: 1 }))()
