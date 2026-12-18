// The abortEarly option: a rejection is one fixed error, and no walk collects.
const ABORT_EARLY = /* @__PURE__ */ (() => Object.freeze({
  valid: false,
  errors: Object.freeze([Object.freeze(Object.defineProperty({ code: 'ATA9000', message: 'validation failed', keyword: '__abort_early__', path: '' }, '_s', { value: true }))]),
}))()
// First of the steps after the build: the others present what it answers.
const web = ({ AFTER }) => {
  AFTER.unshift((v) => {
    const { isValid } = v._engine
    if (v._options.abortEarly) v._engine = { isValid, validate: (d) => isValid(d) ? { valid: true, data: d, errors: [] } : ABORT_EARLY }
  })
}
export const abortEarly = { name: 'abortEarly', e: 0, web }
