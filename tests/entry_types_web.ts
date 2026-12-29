// Type-checked by tests/test_entry_types.js without the Node types and with
// the declaration files read in full (--types with nothing, no
// --skipLibCheck), as a web project's compiler reads them.
import { defineSchema, Validator } from 'ata-validator/v2'
import { Validator as V1, createPaddedBuffer, parseJSON } from 'ata-validator/v1'
import type Ata from 'ata-validator/compat'
import type {} from 'ata-validator/ir'
import type {} from 'ata-validator/build'

const v = new Validator(defineSchema({ type: 'object', properties: { n: { type: 'number' } }, required: ['n'] }))
const r = v.validate({ n: 1 })
if (r.valid) { const n: number = r.data.n; void n }
const one = new V1({ type: 'string' })
const bytes = new TextEncoder().encode('"a"')
const answers: boolean[] = [one.isValid(bytes), one.isValid('"a"'), one.validateAndParse('"a"').valid]
const { buffer, length } = createPaddedBuffer('"a"')
const padded: Uint8Array = buffer
void answers; void padded; void length; void parseJSON('1'); void (0 as unknown as Ata)
// @ts-expect-error: not text and not bytes
one.isValid(1)
