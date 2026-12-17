// The entry the browser and worker builds will take. It registers the order of
// the errors. What else changes a rejection and no verdict is imported by the
// page that wants it: lax (a reference that names nothing fails where it
// stands, and is refused without it) and branches (the closest branch under an
// anyOf or oneOf error, which is one plain error without it). Not shipped yet,
// see lib/core/table/entry.mjs.
import { Validator } from './entry.mjs'
import { order } from './pieces/order.mjs'
Validator.use(order)
export { Validator }
export { registered } from './entry.mjs'
