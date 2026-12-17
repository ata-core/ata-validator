// The linear-time pattern engine, for a pattern the platform RegExp does not
// run in linear time. The passes read it as compileSafe.
import { compileSafe } from '../linear.mjs'
export const patterns = { name: 'patterns', compileSafe, e: { safe: compileSafe } }
