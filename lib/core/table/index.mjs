// The entry the browser and worker builds will take. It registers the order of
// the errors and the anyOf and oneOf error with the closest branch. A reference
// that names nothing is refused here: the lax piece, which fails it where it
// stands, is imported by the page that wants it. Not shipped yet, see
// lib/core/table/entry.mjs.
import { Validator } from './entry.mjs'
import { order } from './pieces/order.mjs'
import { branches } from './pieces/branches.mjs'
Validator.use(order, branches)
export { Validator }
export { registered } from './entry.mjs'
