// The entry as this unit leaves it (row A of the design): the table core with
// the order of the errors, the anyOf and oneOf error and the references that
// fail in place registered, so that a page sees what today's entry answers.
// Not shipped yet, see lib/core/table/entry.mjs.
import { Validator } from './entry.mjs'
import { order } from './pieces/order.mjs'
import { branches } from './pieces/branches.mjs'
import { lax } from './pieces/lax.mjs'
Validator.use(order, branches, lax)
export { Validator }
export { registered } from './entry.mjs'
