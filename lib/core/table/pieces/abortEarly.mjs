// The abortEarly option: a rejection is one fixed error, and no walk collects.
const ABORT_EARLY = /* @__PURE__ */ (() => Object.freeze({
  valid: false,
  errors: Object.freeze([Object.freeze(Object.defineProperty({ code: 'ATA9000', message: 'validation failed', keyword: '__abort_early__', path: '' }, '_s', { value: true }))]),
}))()
// First of the steps after the build: the others present what it answers.
const web = ({ AFTER }) => {
  AFTER.unshift((v, b) => {
    const { isValid } = v._engine
    // b.e as in helpers/passes.mjs, whichever of the two pieces came first.
    if (v._options.abortEarly) b.e = v._engine = { isValid, validate: (d) => isValid(d) ? { valid: true, data: d, errors: [] } : ABORT_EARLY }
  })
}
export const abortEarly = { name: 'abortEarly', e: 0, web }
