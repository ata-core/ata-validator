'use strict'

// validate() is written on an instance once, in its last form.
//
// V8 puts a method into its caller when the property holding it was written
// once. The stub of the first read, the layers a compile puts over each other
// and the exchange at the 64th call each wrote it again, so validate() stayed
// a real call: 7.1 against 2.8 ns for a check of ten names on Node 24. The
// forms before the last are kept in `_early`, which the accessor on the
// prototype answers from.
//
// Only for a plain Validator: in a subclass the instance's own property
// shadows an overriding method from its first super call on, and doing so
// later would change a method in mid-use. A borrowing validator (_shareFrom)
// and one that cannot take properties keep the accessor's own way too.
//
// Installed by whichever loads first: the Node entry, whose first validators
// are there before the code generator is, or the generator.
let done = false

// Made here and not in the accessor: written there, V8 (Node 24) kept new
// validators through its short collections, and the first check of a schema
// took 9.1 us against 7.2.
const first = (self) => (data) => {
  const t = self._coldTwin()
  if (t !== null) return t.validate(data)
  self._ensureCompiled()
  return self.validate(data)
}
module.exports = { validateOnce }

function validateOnce (Validator) {
  if (done) return
  done = true
  const P = Validator.prototype
  const { get, set } = Object.getOwnPropertyDescriptor(P, 'validate')
  const own = (self) => Object.prototype.hasOwnProperty.call(self, 'validate')
  const plain = (self) => Object.getPrototypeOf(self) === P && self._shareFrom === null && Object.isExtensible(self)
  Object.defineProperty(P, 'validate', {
    configurable: true,
    get () {
      if (this._early) return this._early
      if (!plain(this)) return get.call(this)
      return (this._early = first(this))
    },
    set (v) {
      if (this._held) this._early = v
      else set.call(this, v)
    },
  })
  const compile = P._ensureCompiled
  P._ensureCompiled = function () {
    if (this._initialized || own(this) || !plain(this)) return compile.call(this)
    const early = this._early
    let held = 0
    this._held = 1
    try {
      compile.call(this)
      held = this._held
    } finally {
      this._held = 0
      if (held === 0) this._early = early
    }
    // 2: validate() still counts its first calls, and writes the function
    // that takes over from them itself.
    if (held === 1 && this._early && !own(this)) this.validate = this._early
  }
}
