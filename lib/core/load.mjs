// ata-validator/load in a browser or worker, and ata-validator/v2/load: a
// validator for a schema that arrives at run time, with the pieces it needs
// fetched for it. The Validator on the table
// core (lib/core/table/entry.mjs), imported here with nothing registered, holds the engine alone and refuses a schema
// that needs a piece it does not have, at the first call, naming the piece:
// `ata2: <what> needs 'ata-validator/features/<name>'`, or
// `ata2: format <name> needs 'ata-validator/idna'`. `load` builds the
// validator, imports the piece a refusal names, registers it and builds again,
// until the schema builds or is refused for another reason. Each piece is a
// chunk of its own where the bundler splits.
//
// It never fetches lax, branches or order: those change what a rejection
// reports, or how a reference that names nothing is answered, and no schema
// needs them. A page that wants them registers them itself.
import { Validator } from './table/entry.mjs'

const PIECES = {
  __proto__: null,
  pattern: () => import('./table/pieces/pattern.mjs'),
  patterns: () => import('./table/pieces/patterns.mjs'),
  deepEqual: () => import('./table/pieces/deepEqual.mjs'),
  uniqueItems: () => import('./table/pieces/uniqueItems.mjs'),
  more: () => import('./table/pieces/more.mjs'),
  unevaluated: () => import('./table/pieces/unevaluated.mjs'),
  draft7: () => import('./table/pieces/draft7.mjs'),
  resources: () => import('./table/pieces/resources.mjs'),
  dynamic: () => import('./table/pieces/dynamic.mjs'),
  metaschemas: () => import('./table/pieces/metaschemas.mjs'),
  formats: () => import('./table/pieces/formats.mjs'),
  uri: () => import('../features/uri.mjs'),
  errorMessages: () => import('./table/pieces/errorMessages.mjs'),
  defaults: () => import('./table/pieces/defaults.mjs'),
  coerceTypes: () => import('./table/pieces/coerceTypes.mjs'),
  removeAdditional: () => import('./table/pieces/removeAdditional.mjs'),
  richErrors: () => import('./table/pieces/richErrors.mjs'),
  verbose: () => import('./table/pieces/verbose.mjs'),
  abortEarly: () => import('./table/pieces/abortEarly.mjs'),
  formatsOff: () => import('./table/pieces/formatsOff.mjs'),
  patternFallback: () => import('./table/pieces/patternFallback.mjs'),
  idna: () => import('../../idna.mjs'),
}

// The piece form and the idna form of tests/refusal-format.lock.json.
export const NEEDS = /^ata2: [\s\S]+ needs 'ata-validator\/(?:features\/(\w+)|(idna))'$/

export async function load (schema, opts) {
  const got = new Set()
  for (;;) {
    let v
    try { v = new Validator(schema, opts); v._build(); return v } catch (e) {
      const m = NEEDS.exec(e && e.message)
      // patternFallback is refused as an option the constructor does not know.
      const n = m ? m[1] || m[2] : e && e.message == 'ata2: option patternFallback' && 'patternFallback'
      if (!n || got.has(n) || !PIECES[n]) throw e
      got.add(n)
      const mod = await PIECES[n]()
      Validator.use(...Object.values(mod).filter((f) => f && typeof f == 'object' && typeof f.name == 'string'))
    }
  }
}
