// The keyword-table core with the pieces a test names: the registry
// Validator.use builds in lib/core/table/entry.mjs, made anew each time.
import { createRequire } from 'node:module'
import { K } from '../lib/core/table/table.mjs'
import { deepEqual } from '../lib/core/table/pieces/deepEqual.mjs'
import { pattern } from '../lib/core/table/pieces/pattern.mjs'
import { patterns } from '../lib/core/table/pieces/patterns.mjs'
import { uniqueItems } from '../lib/core/table/pieces/uniqueItems.mjs'
import { unevaluated } from '../lib/core/table/pieces/unevaluated.mjs'
import { more } from '../lib/core/table/pieces/more.mjs'
import { draft7 } from '../lib/core/table/pieces/draft7.mjs'
import { resources } from '../lib/core/table/pieces/resources.mjs'
import { dynamic } from '../lib/core/table/pieces/dynamic.mjs'
import { metaschemas } from '../lib/core/table/pieces/metaschemas.mjs'
import { order } from '../lib/core/table/pieces/order.mjs'
import { branches } from '../lib/core/table/pieces/branches.mjs'
import { lax } from '../lib/core/table/pieces/lax.mjs'
import '../idna.mjs'
import { formats } from '../lib/core/table/pieces/formats.mjs'
import { abortEarly } from '../lib/core/table/pieces/abortEarly.mjs'
import { defaults } from '../lib/core/table/pieces/defaults.mjs'
import { coerceTypes } from '../lib/core/table/pieces/coerceTypes.mjs'
import { removeAdditional } from '../lib/core/table/pieces/removeAdditional.mjs'
import { richErrors } from '../lib/core/table/pieces/richErrors.mjs'
import { verbose } from '../lib/core/table/pieces/verbose.mjs'
import { errorMessages } from '../lib/core/table/pieces/errorMessages.mjs'
const require = createRequire(import.meta.url)
// IDNA2008 registered, so that idn-hostname and idn-email are checks.
require('../idna.js')
const { uri } = require('../lib/features/uri.js')
export const PIECE = { pattern, patterns, deepEqual, uniqueItems, unevaluated, more, draft7, resources, dynamic, metaschemas, formats, uri, order, branches, lax }
// The pieces the class reads, not the engine: an option each, and the messages.
export const OPTIONS = { abortEarly, defaults, coerceTypes, removeAdditional, richErrors, verbose, errorMessages }
export const ALL = Object.keys(PIECE)
// The pieces that carry the resources piece.
export const CARRIES = { dynamic: ['resources'], metaschemas: ['resources'] }
export const registry = (names, table = K, pieces = PIECE) => {
  const P = { K: { __proto__: null, ...table }, checks: {}, pre: [] }
  for (const n of names) {
    const { checks, e } = pieces[n]
    for (const k of Object.keys(checks || {})) P.checks[k] = checks[k]
    for (const k in e) k === 'K' ? Object.assign(P.K, e.K) : k === 'pre' ? P.pre.push(e.pre) : P[k] = e[k]
  }
  return P
}
export const named = (m) => { const x = /^ata2: [^]* needs 'ata-validator\/features\/(\w+)'$/.exec(m); return x ? x[1] : /^ata2: cannot resolve/.test(m) ? 'lax' : null }
