// Type-checked by tests/test_entry_types.js with the Node types: bytes are
// Node's Buffer where they are there.
import { Validator, createPaddedBuffer, parseJSON } from 'ata-validator'

const { buffer }: { buffer: Buffer } = createPaddedBuffer('"a"')
const b: Buffer = buffer
const s: string = buffer.toString('utf8', 0, 1)
const shared: Buffer = Buffer.from(new SharedArrayBuffer(1))
const w = new Validator({ type: 'string' })
const all: (boolean | boolean[] | number)[] = [w.isValid(b), w.isValid(shared), w.isValidPrepadded(shared, 1), w.isValidParallel(b), w.isValidNDJSON(shared), w.batchIsValid([b, shared]), w.validateAndParse(b).valid]
void s; void all; void parseJSON(b)
// @ts-expect-error: text is not a Buffer
w.isValidParallel('a')
