// The entry the browser and worker builds will take: the class with nothing
// registered. What changes a rejection and no verdict is imported by the page
// that wants it: lax (a reference that names nothing fails where it stands,
// and is refused without it), branches (the closest branch under an anyOf or
// oneOf error, which is one plain error without it) and order (errors in the
// order of the schema, in the table's without it). Not shipped yet, see
// lib/core/table/entry.mjs.
export { Validator, registered } from './entry.mjs'
