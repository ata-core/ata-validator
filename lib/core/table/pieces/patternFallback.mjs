// The patternFallback option: what a pattern ata cannot show to run in linear
// time gets. 'reject' refuses the schema, naming the pattern and its location,
// and a function (source, flags) => ({ test }) answers for each such pattern.
// The scan and the hook are lib/pattern-fallback-walk.js, shared with the Node
// Validators, which take this piece too (`shared`, by its install()).
//
// The hook stands where the engine keeps a validator's compiled patterns
// (`rx`, read by regex() in pattern.mjs), so every pattern the engine compiles
// is asked of it, and the passes over a document (removeAdditional, defaults)
// compile their patternProperties keys with it. It is made per validator:
// nothing it holds is seen by another. A pattern counts when regex() itself,
// asked beside it, gives the platform RegExp and lib/core/regex-linear.mjs does
// not show that the RegExp runs it in linear time.
//
// A schema whose patterns need the pattern or the patterns piece is refused by
// that piece's name while it is not registered, as without the option: only
// the linear engine can say which patterns it takes, so none is handed to the
// caller's function, or to the RegExp, on a guess. The scan asks this of every
// pattern in the documents, reached by a reference or not, and is made again at
// the next call.
import walk from '../../../pattern-fallback-walk.js'
import install from '../../../pattern-fallback-install.js'
import { nativeIsLinear } from '../../regex-linear.mjs'
import { miss } from '../engine.mjs'

const PF = 'patternFallback'
const web = ({ OPT, BEFORE, P, Validator }) => {
  // Known from here on, and settled at the validator's first use.
  OPT[PF] = 1
  const hookOf = (v) => {
    const mode = v._options[PF]
    if (v._pf || mode === undefined || mode === 'platform') return v._pf
    const C = {}
    const hook = make(mode, (src) => { C.safe = P.safe; return (P.regex || miss('pattern', 'pattern'))(C, src) })
    hook.scan(v._rawSchema)
    hook.scanAll(v._options.schemas)
    for (const d of v._added || []) hook.scan(d, d.$id)
    // Asked as the engine asks its Map of compiled patterns.
    hook.get = hook
    return v._pf = hook
  }
  // Before the passes, which are added at the end.
  BEFORE.unshift((v, b) => { b.rx = hookOf(v) })
  // featuresFor() has no class to hand over.
  if (!Validator) return
  const { addSchema } = Validator.prototype
  Validator.prototype.addSchema = function (schema) {
    const hook = hookOf(this)
    hook && hook.scan(schema, schema && typeof schema.$id == 'string' ? schema.$id : '')
    addSchema.call(this, schema)
  }
}
const make = /* @__PURE__ */ walk.maker(nativeIsLinear)
export const patternFallback = /* @__PURE__ */ (() => ({ name: PF, install: install.installer(make), e: 0, shared: 1, web }))()
