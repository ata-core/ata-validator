// The official meta-schemas, for a schema that references one. They are
// documents by address, so this piece carries the resources. It is also the
// feature the Node 2.0 Validators take (`shared`).
import { resources } from './resources.mjs'
import { metaE } from '../helpers/meta.mjs'
import feature from '../../../features/metaschemas.js'
const map = /* @__PURE__ */ (() => { const m = new Map(); feature.metaschemas.add(m); return m })()
export const metaschemas = /* @__PURE__ */ (() => ({ ...feature.metaschemas, ...resources, name: 'metaschemas', shared: 1, e: { ...resources.e, ...metaE(map) } }))()
