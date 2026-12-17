// The linear-time pattern engine, for a pattern the platform RegExp does not
// run in linear time.
import { compileSafe } from '../linear.mjs'
export const patterns = { name: 'patterns', e: { safe: compileSafe } }
