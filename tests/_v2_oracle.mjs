// What the tests of the table core hold it to: the 2.0 Validator on the small
// engine (lib/validator-full.js), another engine with the same surface, as
// scripts/gate.js holds the table web engine to it. `compile` is that
// Validator called as lib/core/table/web.mjs is: plain errors and no default
// filled. A module of its own, as the features register for the process.
import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)
export const { Validator } = require('../index.v2.full.js')
Validator.use(require('../lib/features/metaschemas.js').metaschemas)
export const compile = (schema, { schemas, em }) => {
  if (em) Validator.use(require('../lib/features/errorMessages.js').errorMessages)
  const v = new Validator(schema, { schemas, richErrors: false, useDefaults: false })
  v.isValidObject(null)
  return { isValid: (d) => v.isValidObject(d), validate: (d) => v.validate(d) }
}
