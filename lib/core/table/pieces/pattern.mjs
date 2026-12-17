// `pattern` and `patternProperties` on the platform RegExp, behind the test
// that a pattern runs there in linear time. One that does not is the patterns
// piece's (the linear engine), and is refused without it.
import { isStr, miss } from '../engine.mjs'
import { props } from '../kw.mjs'
import { onPlatform } from '../../web-linear.mjs'
const regex = (C, src) => {
  const m = C.rx ||= new Map()
  let re = m.get(src)
  if (!re) {
    const plain = () => { try { return new RegExp(src, 'u') } catch { return new RegExp(src) } }
    if (onPlatform(src)) re = plain()
    else { const safe = C.safe || miss('pattern ' + src, 'patterns'); try { re = safe(src) } catch { re = plain() } }
    m.set(src, re)
  }
  return re
}
const pattern_ = (x, er, k, B) => {
  const re = regex(B.C, x); const msg = 'must match pattern "' + x + '"'
  return (v, A, X) => !isStr(v) || re.test(v) || X && er(X, k, { pattern: x }, msg)
}
export const pattern = { name: 'pattern', e: { K: { pattern: pattern_, patternProperties: props }, regex, onPlatform } }
