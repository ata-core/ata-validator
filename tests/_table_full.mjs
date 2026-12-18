// The table core with every piece but lax registered, the options' pieces
// and the messages included: the Validator the tests that compare engines
// take for it. A module of its own, as Validator.use() registers for the
// whole module graph; a test that also wants the core bare imports
// lib/core/table/entry.mjs in a process of its own.
import { Validator } from '../lib/core/table/entry.mjs'
import { PIECE, OPTIONS } from './_table_pieces.mjs'
import { formatsOff } from '../lib/core/table/pieces/formatsOff.mjs'
Validator.use(...Object.entries(PIECE).filter(([n]) => n !== 'lax').map(([, p]) => p), ...Object.values(OPTIONS), formatsOff)
export { Validator }
