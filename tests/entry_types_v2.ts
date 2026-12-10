// Type-checked by tests/test_entry_types.js with Node's resolution and with a
// bundler's, with no condition set: `ata-validator/v2` is the 2.0 entry
// (index.v2.d.ts) everywhere, `ata-validator/v2/load` its `load`, and
// `ata-validator/v2/verdict-core` the 2.0 Validator without defineSchema.
import { Validator, defineSchema, type ValidatorOptions, type Infer } from 'ata-validator/v2'
// @ts-expect-error: the 2.0 entry exports Validator and defineSchema only
import { validate } from 'ata-validator/v2'
import { load } from 'ata-validator/v2/load'
import { Validator as Core } from 'ata-validator/v2/verdict-core'
// @ts-expect-error: verdict-core exports Validator alone
import { defineSchema as coreDefine } from 'ata-validator/v2/verdict-core'
import { formats } from 'ata-validator/features/formats'

const C: typeof Validator = Validator.use(formats)
const user = defineSchema({ type: 'object', properties: { id: { type: 'integer' }, email: { type: 'string', format: 'email' } }, required: ['id'] })
type User = Infer<typeof user>
const opts: ValidatorOptions = { richErrors: false }
const v = new C(user, opts)
const r = v.validate({ id: 1 })
if (r.valid) { const id: number = r.data.id; const u: User = r.data; void id; void u }
// @ts-expect-error: a malformed schema is a type error inside defineSchema
defineSchema({ type: 'object', minProperties: 'two' })
// @ts-expect-error: the buffer methods are not on the 2.0 Validator
v.isValid('{}')
// @ts-expect-error: nor the options it refuses
new Validator({}, { engine: 'interpreter' })
async function later () { const w = await load({ type: 'string', format: 'email' } as const); const ok: boolean = w.isValidObject('a@b.co'); void ok }
const k = new Core({ type: 'string' })
void later; void k; void validate; void coreDefine
