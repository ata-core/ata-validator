// The options that change a document before the engine sees it: each is the
// feature the 2.0 Validator ships, with the step that runs them, which the
// three share. In the Validator's order: removeAdditional, coerceTypes,
// defaults. A feature registered without this step has nowhere to put its pass
// (`b.pass`), and the first call throws.
import { shipped } from './feature.mjs'
const seen = new WeakSet()
const share = ({ BEFORE, AFTER }) => {
  if (seen.has(AFTER)) return
  seen.add(AFTER)
  BEFORE.unshift((v, b) => { b.pass = [] })
  // Before any step that presents the errors: those get the changed document.
  AFTER.unshift((v, b) => {
    const run = b.pass.filter(Boolean)
    if (!run[0]) return
    const fill = run[1] ? (d) => { for (const f of run) f(d) } : run[0]
    // `b.e`: the engine without the passes, for errors read after they ran.
    const e = b.e = v._engine
    v._engine = { isValid: (d) => (fill(d), e.isValid(d)), validate: (d) => (fill(d), e.validate(d)) }
  })
}
// `targetsOf`: what a `$ref` names, for the two passes that follow one.
export const pass = (feature, targetsOf) => { const p = shipped({ ...feature, web: (api) => feature.web(api, targetsOf) }); return { ...p, web: (api) => { share(api); p.web(api) } } }
