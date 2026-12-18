// The uri, uri-reference, iri and iri-reference checks, the module the Node
// Validators take as well (`shared`).
import { uri as feature } from '../../../features/uri.mjs'
export const uri = /* @__PURE__ */ (() => ({ ...feature, e: 0, shared: 1 }))()
