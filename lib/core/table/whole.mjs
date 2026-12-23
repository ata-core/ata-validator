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
import { verdict } from './pieces/groups.mjs'
import { coerceTypes } from './pieces/coerceTypes.mjs'
import { removeAdditional } from './pieces/removeAdditional.mjs'
import { formatsOff } from './pieces/formatsOff.mjs'
import { abortEarly } from './pieces/abortEarly.mjs'
import { order } from './pieces/order.mjs'
import { branches } from './pieces/branches.mjs'
import { lax } from './pieces/lax.mjs'
import errorMessages from '../../features/errorMessages.js'
import verbose from '../../features/verbose.js'
import richErrors from '../../features/richErrors.js'
import { shipped } from './helpers/feature.mjs'
import idnaImpl from '../../idna-impl.js'

// IDNA2008, what `ata-validator/idna` registers. One already there is left.
const idna = { name: 'idna', e: 0, web: () => { globalThis[Symbol.for('ata-validator.idna')] ||= idnaImpl.__ataIdna } }

// What presents a rejection, without the sort their pieces bring
// (helpers/ordered.mjs): `order` is here, and its lists are in that order.
const present = () => [shipped(errorMessages.errorMessages, { K: { errorMessage: () => {} } }), shipped(verbose.verbose), shipped(richErrors.richErrors)]

// branchCollapse is registered by its name alone: the table core builds the error of a failed
// anyOf or oneOf itself (branches), and the piece holds the Node Validators' code.
export const Validator = /* @__PURE__ */ Table.use(...verdict, { name: 'branchCollapse', e: 0, shared: 1 }, ...present(), coerceTypes, removeAdditional, formatsOff, abortEarly, order, branches, lax, idna)
