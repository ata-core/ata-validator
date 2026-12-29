// ata-validator/v2/web on the table core: compile(schema, options), as
// lib/core/web.d.ts declares it, for the wrappers of the integrations. Each
// call builds its own registry from what it is handed, so a wrapper changes
// nothing of the page's Validator, whose use() registers for the whole bundle.
//
// The options of 2.0.0-rc.1 keep their meaning: `checks` and `formats` the
// format checks, `safe` the linear pattern engine, `dup` the duplicate search,
// `meta` the official meta-schemas (with the documents by address they need),
// `em` the errorMessage keyword left to the caller. A schema that references a
// meta-schema needs the resources piece besides `meta`. `pieces` adds the pieces
// of ata-validator/features that a schema may need besides: pattern,
// deepEqual, more, unevaluated, dynamic, resources, draft7, and lax, branches
// and order for how a rejection is reported. Only what a piece hands the
// engine is read; the options of the Validator (defaults, coerceTypes and the
// others) are not pieces here. A schema that needs what it was not handed is
// refused with an Error whose message starts with "ata2:" and names the piece.
import { compile as build } from './engine.mjs'
import { K } from './table.mjs'
import { unique } from './helpers/unique.mjs'
import { metaE } from './helpers/meta.mjs'

export function compile (schema, o = {}) {
  // The keyword table without a prototype: a keyword named like a method of Object is no handler.
  const P = { K: Object.assign({ __proto__: null }, K), checks: {}, pre: [] }
  const add = (e, checks) => {
    Object.defineProperties(P.checks, Object.getOwnPropertyDescriptors(checks || {}))
    for (const k in e) k == 'K' ? Object.assign(P.K, e.K) : k == 'pre' ? P.pre.push(e.pre) : P[k] = e[k]
  }
  add(0, o.checks)
  if (o.safe) P.safe = o.safe
  if (o.dup) P.K.uniqueItems = unique(o.dup)
  if (o.meta) add(metaE(new Map(o.meta)))
  if (o.em) P.K.errorMessage = () => {}
  for (const f of o.pieces || []) add(f.e, f.checks)
  return build(schema, { ...P, formats: o.formats, schemas: o.schemas })
}
