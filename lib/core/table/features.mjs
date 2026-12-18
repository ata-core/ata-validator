// featuresFor() on the table core: the pieces a schema needs, found as the
// first call finds them. The schema is built on its own registry with the
// pieces named so far; a refusal that names a piece adds it, and the schema
// is built again, until it builds. A refusal of any other form is thrown, as
// the first call would throw it: an unknown option, a reference that names
// nothing (`lax` is never answered, nor `branches` and `order`, which change a
// rejection and no verdict), a piece already added.
//
// A format is answered as the piece of that one format, and the names go
// through joinFeatures(), which takes a group where it is smaller on a page.
// IDNA2008 is loaded here, so idn-hostname and idn-email are answered as their
// pieces; a page that uses them imports 'ata-validator/idna' as well.
import '../../../idna.mjs'
import { compile } from './engine.mjs'
import { K } from './table.mjs'
import { OPT } from './entry.mjs'
import { joinFeatures } from '../../../features/index.mjs'
import { pattern } from './pieces/pattern.mjs'
import { patterns } from './pieces/patterns.mjs'
import { deepEqual } from './pieces/deepEqual.mjs'
import { uniqueItems } from './pieces/uniqueItems.mjs'
import { unevaluated } from './pieces/unevaluated.mjs'
import { more } from './pieces/more.mjs'
import { draft7 } from './pieces/draft7.mjs'
import { resources } from './pieces/resources.mjs'
import { dynamic } from './pieces/dynamic.mjs'
import { metaschemas } from './pieces/metaschemas.mjs'
import { errorMessages } from './pieces/errorMessages.mjs'
import { formats } from './pieces/formats.mjs'
import { uri } from './pieces/uri.mjs'
import { formatDate } from './pieces/formatDate.mjs'
import { formatDateTime } from './pieces/formatDateTime.mjs'
import { formatDuration } from './pieces/formatDuration.mjs'
import { formatEmail } from './pieces/formatEmail.mjs'
import { formatHostname } from './pieces/formatHostname.mjs'
import { formatIdnEmail } from './pieces/formatIdnEmail.mjs'
import { formatIdnHostname } from './pieces/formatIdnHostname.mjs'
import { formatIpv4 } from './pieces/formatIpv4.mjs'
import { formatIpv6 } from './pieces/formatIpv6.mjs'
import { formatIri } from './pieces/formatIri.mjs'
import { formatIriReference } from './pieces/formatIriReference.mjs'
import { formatJsonPointer } from './pieces/formatJsonPointer.mjs'
import { formatRegex } from './pieces/formatRegex.mjs'
import { formatRelativeJsonPointer } from './pieces/formatRelativeJsonPointer.mjs'
import { formatTime } from './pieces/formatTime.mjs'
import { formatUri } from './pieces/formatUri.mjs'
import { formatUriReference } from './pieces/formatUriReference.mjs'
import { formatUriTemplate } from './pieces/formatUriTemplate.mjs'
import { formatUrl } from './pieces/formatUrl.mjs'
import { formatUuid } from './pieces/formatUuid.mjs'

export const PIECES = { __proto__: null, pattern, patterns, deepEqual, uniqueItems, unevaluated, more, draft7, resources, dynamic, metaschemas, errorMessages, formats, uri, formatDate, formatDateTime, formatDuration, formatEmail, formatHostname, formatIdnEmail, formatIdnHostname, formatIpv4, formatIpv6, formatIri, formatIriReference, formatJsonPointer, formatRegex, formatRelativeJsonPointer, formatTime, formatUri, formatUriReference, formatUriTemplate, formatUrl, formatUuid }
// A piece that brings another with it, which is then not named.
const CARRIES = { dynamic: 'resources', metaschemas: 'resources' }
// A pattern in a refusal may hold a line break.
const PIECE = /^ata2: ([^]+) needs 'ata-validator\/features\/(\w+)'$/
const featureOf = (name) => ('format-' + name).replace(/-./g, (m) => m[1].toUpperCase())

// The registry Validator.use() builds (lib/core/table/entry.mjs), made anew for these pieces.
const registry = (names) => {
  const P = { K: { __proto__: null, ...K }, checks: {}, pre: [] }
  for (const n of names) {
    const { checks, e } = PIECES[n]
    Object.defineProperties(P.checks, Object.getOwnPropertyDescriptors(checks || {}))
    for (const k in e) k == 'K' ? Object.assign(P.K, e.K) : k == 'pre' ? P.pre.push(e.pre) : P[k] = e[k]
  }
  return P
}

export function featuresFor (schema, options, schemas) {
  const o = options || {}; const got = new Set()
  // The options, as the constructor reads them.
  for (const k of Object.keys(o)) {
    const f = OPT[k]
    if (o[k] === undefined || f === 1) continue
    if (f === undefined) throw new Error('ata2: option ' + k)
    if (k == 'assertFormat' ? o[k] === false : o[k]) got.add(f || k)
  }
  // Documents given by addSchema() are the resources piece's.
  if (schemas && schemas.length) got.add('resources')
  const all = [...(schemas || [])]
  const docs = o.schemas === undefined ? (all.length ? all : undefined) : Array.isArray(o.schemas) ? [...o.schemas, ...all] : all.length ? [...Object.values(o.schemas), ...all] : o.schemas
  for (;;) {
    try {
      compile(schema, { ...registry([...got].filter((n) => n in PIECES)), formats: o.formats, schemas: docs })
      break
    } catch (e) {
      const m = PIECE.exec(e && e.message)
      if (!m) throw e
      const f = /^format (\S+)$/.exec(m[1])
      const n = f && (m[2] == 'formats' || m[2] == 'uri') ? featureOf(f[1]) : m[2]
      if (got.has(n) || !(n in PIECES) && !(n in OPT_PIECES)) throw e
      got.add(n)
    }
  }
  for (const [n, c] of Object.entries(CARRIES)) if (got.has(n)) got.delete(c)
  return joinFeatures([...got])
}
// The pieces of the options, which the engine does not read.
const OPT_PIECES = { __proto__: null, abortEarly: 1, defaults: 1, coerceTypes: 1, removeAdditional: 1, richErrors: 1, verbose: 1, formatsOff: 1 }
