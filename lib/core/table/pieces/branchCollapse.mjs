// branchCollapse adds nothing to the table core, whose verdicts need no group
// of the small engine. It is the feature the Node Validators take (`shared`).
import feature from '../../../features/branchCollapse.js'
export const branchCollapse = /* @__PURE__ */ (() => ({ ...feature.branchCollapse, e: 0, shared: 1 }))()
