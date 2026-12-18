// The linear-time pattern engine, for a pattern the platform RegExp does not
// run in linear time. The passes read it as compileSafe. It is the copy
// ata-validator/kernels carries (lib/kernels/safe-re.mjs), so the package
// holds one.
import { compileSafe } from '../../../kernels/safe-re.mjs'
export const patterns = { name: 'patterns', compileSafe, e: { safe: compileSafe } }
