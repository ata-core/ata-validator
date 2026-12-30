// The uniqueItems keyword over the duplicate search, the ES module the build
// path already ships (lib/kernels/unique.mjs, generated from lib/unique-items.js).
import { duplicatePair, allDistinct } from '../../../kernels/unique.mjs'
import { unique } from '../helpers/unique.mjs'
export const uniqueItems = { name: 'uniqueItems', e: { K: { uniqueItems: /* @__PURE__ */ unique(duplicatePair, allDistinct) } } }
