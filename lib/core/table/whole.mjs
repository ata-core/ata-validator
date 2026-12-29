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
import { formatDate } from '../../features/formatDate.mjs'
import { formatDateTime } from '../../features/formatDateTime.mjs'
import { formatTime } from '../../features/formatTime.mjs'
import { formatDuration } from '../../features/formatDuration.mjs'
import { formatEmail } from '../../features/formatEmail.mjs'
import { formatHostname } from '../../features/formatHostname.mjs'
import { formatIpv4 } from '../../features/formatIpv4.mjs'
import { formatIpv6 } from '../../features/formatIpv6.mjs'
import { formatUri } from '../../features/formatUri.mjs'
import { formatUriReference } from '../../features/formatUriReference.mjs'
import { formatRegex } from '../../features/formatRegex.mjs'
import { formatUuid } from '../../features/formatUuid.mjs'
import { formatUrl } from '../../features/formatUrl.mjs'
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
import { errorCode } from './pieces/errorCode.mjs'

// TRIAL (perf/root-common-set): what most pages need. Out, each refused by
// name until the page registers it: idna, metaschemas, coerceTypes,
// removeAdditional, verbose, errorMessage, richErrors.
// The format checks are the thirteen that schemas in the wild name, one piece
// each, so the group module that holds all of them stays out. The rest are
// refused by name until the page registers their piece: json-pointer,
// relative-json-pointer, uri-template, iri, iri-reference, idn-hostname,
// idn-email.
export const Validator = /* @__PURE__ */ Table.use(formatDate, formatDateTime, formatTime, formatDuration, formatEmail, formatHostname, formatIpv4, formatIpv6, formatUri, formatUriReference, formatRegex, formatUuid, formatUrl, draft7, defaults, uniqueItems, patterns, pattern, deepEqual, more, unevaluated, dynamic, resources, { name: 'branchCollapse', e: 0, shared: 1 }, errorCode, formatsOff, abortEarly, order, branches, lax)
