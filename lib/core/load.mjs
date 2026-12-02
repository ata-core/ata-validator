// ata-validator/load: a validator for a schema that arrives at run time, with
// the pieces it needs fetched for it. The Validator of the browser and worker
// entry (lib/core/entry.mjs) holds the engine alone, and a schema that names
// a format, a default, uniqueItems, a reference to a meta-schema or a pattern
// for the linear engine needs a piece registered, and default filling of a
// schema in an older dialect's spelling needs the rewrite (draft7). `load` reads what the
// schema's text names, imports those pieces together, registers them and
// hands back the validator, built. A piece only the build finds missing (a
// pattern the platform RegExp does not run in linear time) is imported then,
// and the build runs again. Each piece is a chunk of its own where the
// bundler splits; a bundle in one file holds them all.
import { Validator, registered as F } from './entry.mjs'

const PIECES = {
  format: () => Promise.all([import('../features/formats.js'), import('../features/uri.js')]),
  patterns: () => import('../features/patterns.js'),
  uniqueItems: () => import('../features/uniqueItems.js'),
  defaults: () => import('../features/defaults.js'),
  metaschemas: () => import('../features/metaschemas.js'),
  draft7: () => import('../features/draft7.js'),
  idna: () => import('../../idna.js'),
}

export async function load (schema, opts) {
  const text = JSON.stringify([schema, opts && opts.schemas]) || ''
  const want = []
  if (!F.formats && text.includes('"format":"')) want.push('format')
  if (!F.uniqueItems && text.includes('"uniqueItems":true')) want.push('uniqueItems')
  if (!F.defaults && !(opts && opts.useDefaults === false) && text.includes('"default"')) want.push('defaults')
  const got = new Set()
  const take = (names) => Promise.all(names.map((n) => (got.add(n), PIECES[n]()))).then((ms) => {
    for (const m of ms.flat()) Validator.use(...Object.values(m.default || m).filter((f) => f && typeof f == 'object' && typeof f.name == 'string'))
  })
  await take(want)
  for (;;) {
    const v = new Validator(schema, opts)
    try { v._build(); return v } catch (e) {
      const m = /^ata2: (format|patterns|uniqueItems|metaschemas|defaults|draft7)/.exec(e && e.message)
      const n = m && (m[1] == 'format' && e.message.includes('/idna') ? 'idna' : m[1])
      if (!n || got.has(n)) throw e
      await take([n])
    }
  }
}
