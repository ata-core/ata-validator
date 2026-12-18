// The official meta-schemas, for a schema that references one. They are
// documents by address, so this piece carries the resources. It is also the
// feature the Node 2.0 Validators take (`shared`).
import { resources } from './resources.mjs'
import feature from '../../../features/metaschemas.js'
const META = /"\$(?:ref|dynamicRef|recursiveRef)":"https?:\/\/json-schema\.org\/draft(?:-0[3467]\/schema|\/20(?:19-09|20-12)\/(?:schema|meta\/[\w-]+))["#]/
const map = /* @__PURE__ */ (() => { const m = new Map(); feature.metaschemas.add(m); return m })()
export const metaschemas = /* @__PURE__ */ (() => ({ ...feature.metaschemas, ...resources, name: 'metaschemas', shared: 1, e: { ...resources.e, meta: map, pre: (C) => { if (META.test(JSON.stringify(C.root) || '')) for (const [k, s] of map) { C.registered.add(s); C.doc(s, k) } } } }))()
