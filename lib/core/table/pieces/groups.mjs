// Every piece a verdict can need, for a page that takes them all: what
// `all` of the Node Validators' groups is for them. Not lax, branches and
// order, which change what a rejection reports, and not the options.
// `verdict` is the list without branchCollapse, whose code only the Node
// Validators read: whole.mjs registers that one by name.
import { formats } from './formats.mjs'
import { uri } from '../../../features/uri.mjs'
import { draft7 } from './draft7.mjs'
import { defaults } from './defaults.mjs'
import { uniqueItems } from './uniqueItems.mjs'
import { branchCollapse } from './branchCollapse.mjs'
import { patterns } from './patterns.mjs'
import { pattern } from './pattern.mjs'
import { deepEqual } from './deepEqual.mjs'
import { more } from './more.mjs'
import { unevaluated } from './unevaluated.mjs'
import { dynamic } from './dynamic.mjs'
import { resources } from './resources.mjs'
import { metaschemas } from './metaschemas.mjs'
export const verdict = [formats, uri, draft7, defaults, uniqueItems, patterns, pattern, deepEqual, more, unevaluated, dynamic, resources, metaschemas]
export const all = /* @__PURE__ */ verdict.concat(branchCollapse)
