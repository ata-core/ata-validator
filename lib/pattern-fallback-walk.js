'use strict'

// The scan behind the patternFallback option, and the hook it leaves for the
// engine (lib/pattern-fallback-scan.js says what counts and why every object
// is read). maker(linear) is given the proof that the platform RegExp runs a
// pattern in linear time, nativeIsLinear of lib/regex-linear.js, and requires
// nothing: the piece of the browser and worker entry
// (lib/core/table/pieces/patternFallback.mjs) hands it the ES module copy of
// that proof, which shares the pattern parser with the patterns piece.

const esc = (k) => k.replace(/~/g, '~0').replace(/\//g, '~1')
const OP = Object.prototype

// The names an engine can read of a schema object: its enumerable keys in
// their order, then any it holds that are not enumerable, then those of its
// prototypes short of Object.prototype.
function namesOf (node) {
  const keys = Object.keys(node)
  if (Array.isArray(node)) return keys
  let p = node
  do {
    const own = Object.getOwnPropertyNames(p)
    if (p !== node || own.length !== keys.length) for (const k of own) if (!keys.includes(k)) keys.push(k)
    p = Object.getPrototypeOf(p)
  } while (p !== null && p !== OP)
  return keys
}

const maker = (nativeIsLinear) => {
  // `mode` is 'reject' or the caller's function. The hook returned answers what
  // runs a pattern: the caller's matcher, or what `compile` gives.
  function make (mode, compile) {
    if (mode !== 'reject' && typeof mode !== 'function') throw new TypeError("patternFallback must be 'platform', 'reject' or a function")
    const matchers = new Map()
    const outside = (src) => {
      // A source no RegExp takes is refused where an engine reads it. Any other
      // error is the engine's own refusal, of a pattern that needs a feature
      // that is not registered: the scan cannot say what would run it.
      try { return compile(src) instanceof RegExp && !nativeIsLinear(src) } catch (e) { if (e instanceof SyntaxError) return false; throw e }
    }
    const get = (src, at) => {
      let m = matchers.get(src)
      if (m) return m
      const what = `the pattern ${JSON.stringify(src)} at ${at}`
      if (mode === 'reject') throw new Error(`patternFallback: ${what} is outside the linear-time engine and would run on a RegExp that can backtrack`)
      let flags = 'u'
      try { new RegExp(src, flags) } catch { flags = '' }
      const r = mode(src, flags)
      if (!r || typeof r.test !== 'function') throw new TypeError(`patternFallback returned no test() for ${what}`)
      matchers.set(src, m = {
        test (s) {
          const v = r.test(s)
          if (v === true || v === false) return v
          throw new TypeError(`patternFallback: test() returned ${typeof v}, not a boolean, for ${what}`)
        },
      })
      return m
    }
    const walk = (node, at, seen) => {
      if (node === null || typeof node !== 'object' || seen.has(node)) return
      seen.add(node)
      for (const k of namesOf(node)) {
        const v = node[k]; const here = at + '/' + esc(k)
        if (k === 'pattern' && typeof v === 'string' && outside(v)) get(v, here)
        if (k === 'patternProperties' && v !== null && typeof v === 'object') for (const p of namesOf(v)) if (outside(p)) get(p, here + '/' + esc(p))
        walk(v, here, seen)
      }
    }
    // What an engine or a pass asks when it compiles a pattern. One the scan
    // found is answered from the map; any other is compiled as the engine
    // compiles it. Where that is the RegExp without the proof, the scan did not
    // see the pattern (the schema was changed after it), and it is refused in
    // either mode, never handed to the RegExp: a function is asked only by the
    // scan, so that which engines a validator answers on is settled by then.
    const hook = (src) => {
      const m = matchers.get(src)
      if (m) return m
      const re = compile(src)
      if (re instanceof RegExp && !nativeIsLinear(src)) throw new Error(`patternFallback: the pattern ${JSON.stringify(src)} was not in the schema when it was scanned, is outside the linear-time engine and would run on a RegExp that can backtrack`)
      return re
    }
    // The removeAdditional feature asks its engine for compilePattern.
    hook.compilePattern = hook
    hook.matchers = matchers
    hook.scan = (doc, id) => walk(doc, (id || '') + '#', new Set())
    // Every document of a `schemas` option: a list of documents with an `$id`,
    // or a map of them by URI.
    hook.scanAll = (schemas) => {
      if (schemas === null || typeof schemas !== 'object') return
      if (Array.isArray(schemas)) for (const d of schemas) hook.scan(d, d && typeof d === 'object' && typeof d.$id === 'string' ? d.$id : '')
      else for (const k of Object.keys(schemas)) hook.scan(schemas[k], k)
    }
    return hook
  }
  return make
}

module.exports = { maker }
