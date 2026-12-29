// The Validator of a browser or worker bundle's `ata-validator`
// (index.v2.browser.mjs): the table core's own class (entry.mjs) with every
// piece registered, so that any schema is answered and any option taken with
// the errors the Node entry gives. A page that wants only the pieces it names
// imports `ata-validator/v2`, the same class with none.
//
// patternFallback is not here: no schema needs it, a 1.x page imported it by
// itself too, and the option is refused by name until its piece is registered.
//
// The registration is the value of the export, not a statement beside it: a
// bundler keeps it exactly where the Validator is used. A module that imports
// defineSchema alone, or a page whose validators the build plugin compiled,
// carries none of this.
import { Validator as Table } from './entry.mjs'
import { formats } from './pieces/formats.mjs'
import { uri } from '../../features/uri.mjs'
import { draft7 } from './pieces/draft7.mjs'
import { defaults } from './pieces/defaults.mjs'
import { uniqueItems } from './pieces/uniqueItems.mjs'
import { patterns } from './pieces/patterns.mjs'
import { pattern } from './pieces/pattern.mjs'
import { deepEqual } from './pieces/deepEqual.mjs'
import { more } from './pieces/more.mjs'
import { unevaluated } from './pieces/unevaluated.mjs'
import { dynamic } from './pieces/dynamic.mjs'
import { resources } from './pieces/resources.mjs'
import { formatsOff } from './pieces/formatsOff.mjs'
import { abortEarly } from './pieces/abortEarly.mjs'
import { order } from './pieces/order.mjs'
import { branches } from './pieces/branches.mjs'
import { lax } from './pieces/lax.mjs'
import errorCode from '../../features/errorCode.js'
import { shipped } from './helpers/feature.mjs'

// TRIAL (perf/root-common-set): what most pages need. Out, each refused by
// name until the page registers it: idna, metaschemas, coerceTypes,
// removeAdditional, verbose, errorMessage, richErrors.
export const Validator = /* @__PURE__ */ Table.use(formats, uri, draft7, defaults, uniqueItems, patterns, pattern, deepEqual, more, unevaluated, dynamic, resources, { name: 'branchCollapse', e: 0, shared: 1 }, shipped(errorCode.richErrors), formatsOff, abortEarly, order, branches, lax)
