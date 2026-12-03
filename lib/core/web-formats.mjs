// The format checks the browser and worker entry (lib/core/entry.mjs) carries
// itself, so that a schema with a common format is never refused: email, uri,
// date-time, date, time, uuid, ipv4 and hostname, each the check of its own
// piece (the ES module twins of lib/features/format<Name>.js). Every other
// format is a piece the page registers, or that load() fetches.
import { formatEmail } from '../features/formatEmail.mjs'
import { formatUri } from '../features/formatUri.mjs'
import { formatDateTime } from '../features/formatDateTime.mjs'
import { formatDate } from '../features/formatDate.mjs'
import { formatTime } from '../features/formatTime.mjs'
import { formatUuid } from '../features/formatUuid.mjs'
import { formatIpv4 } from '../features/formatIpv4.mjs'
import { formatHostname } from '../features/formatHostname.mjs'

export const common = Object.freeze({ ...formatEmail.checks, ...formatUri.checks, ...formatDateTime.checks, ...formatDate.checks, ...formatTime.checks, ...formatUuid.checks, ...formatIpv4.checks, ...formatHostname.checks })
