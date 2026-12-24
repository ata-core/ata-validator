'use strict'

// validate() of a standalone module as one program: one walk that decides and
// reports. The module carried the verdict and, for a rejected document, a
// second walk that collected the errors, each with its own copy of every
// guard, and every error was written out in full where it is reported.
//
// Here a value's type check opens the block its keywords stand in, so nothing
// under it asks again; a property is read once; the error list is made by the
// first error; and an error is a call to its keyword's helper, which holds the
// text all errors of that keyword share.
//
// Only the keywords read below are written. Any other keyword of the
// specification, and a value of a shape not expected, declines the whole schema
// (null) and the module keeps its two functions: a keyword passed over here
// would be a constraint that module does not check. isValid() is the verdict
// function either way.
//
// The checks of single values (pattern, format), and of the subschemas that
// only answer yes or no (`not`, `if`, `contains`), are the verdict generator's
// own lines. An anyOf or oneOf is decided by its branches' verdicts, and
// reported by the function every other error generator reports it with.

const C = require('./js-compiler')._internal
const E = require('./js-compiler-errors')._internal
const { codeFor } = require('./error-codes')
const { ordinalFor } = require('./schema-order')

const DECLINE = Symbol('decline')
const decline = () => { throw DECLINE }
const J = JSON.stringify

const TYPES = new Set(['object', 'array', 'string', 'number', 'integer', 'boolean', 'null'])
const NOTES = new Set(['title', 'description', 'default', 'examples', '$comment', 'deprecated', 'readOnly', 'writeOnly', 'contentEncoding', 'contentMediaType', 'errorMessage'])
const ROOT_NOTES = new Set(['$id', '$schema', '$defs', 'definitions'])
const OBJECT = ['required', 'minProperties', 'maxProperties', 'additionalProperties', 'dependentRequired', 'properties', 'patternProperties', 'propertyNames']
const ARRAY = ['minItems', 'maxItems', 'uniqueItems', 'items', 'prefixItems', 'contains', 'minContains', 'maxContains']
const STRING = ['minLength', 'maxLength', 'pattern', 'format']
const NUMBER = ['minimum', 'maximum', 'exclusiveMinimum', 'exclusiveMaximum', 'multipleOf']
const KNOWN = new Set(['type', 'enum', 'const', '$ref', 'allOf', 'anyOf', 'oneOf', 'not', 'if', 'then', 'else', ...OBJECT, ...ARRAY, ...STRING, ...NUMBER])

// Words of the specification, any draft's, that are none of the above. A word
// no draft defines constrains nothing in any engine and is passed over.
const OLDER = ['id', 'divisibleBy', 'disallow', 'extends', 'dependencies', 'additionalItems', '$recursiveRef', '$recursiveAnchor']
let reserved = null
const isReserved = (k) => (reserved || (reserved = new Set([...require('./strict-check').specKeywords(), ...OLDER]))).has(k)

// Past these the program would be a function V8 does not optimize, or a
// reference written out in many places would cost more than a function.
const TEXT_MAX = 24000
const DEPTH_MAX = 24
const SWITCH_MAX = 64

// Per keyword: the parameters of its helper after (list, instancePath,
// schemaPath), `params` and `message` as the error generators write them.
const limit = (text, unit) => ['n', '{limit:n}', `"must NOT have ${text} than "+n+" ${unit}"`]
const bound = (op) => ['n', `{comparison:"${op}",limit:n}`, `"must be ${op} "+n`]
const ERRORS = {
  type: ['t', '{type:t}', '"must be "+t'],
  types: ['t', '{type:t}', '"must be "+t.join(", ")', 'type', 'type'],
  required: ['k', '{missingProperty:k}', '"must have required property \'"+k+"\'"'],
  dependentRequired: ['k', '{missingProperty:k}', '"must have required property \'"+k+"\'"', 'required'],
  additionalProperties: ['k', '{additionalProperty:k}', '"must NOT have additional properties"'],
  enum: ['v', '{allowedValues:v}', '"must be equal to one of the allowed values"'],
  const: ['v', '{allowedValue:v}', '"must be equal to constant"'],
  minimum: bound('>='),
  maximum: bound('<='),
  exclusiveMinimum: bound('>'),
  exclusiveMaximum: bound('<'),
  multipleOf: ['n', '{multipleOf:n}', '"must be multiple of "+n'],
  minLength: limit('fewer', 'characters'),
  maxLength: limit('more', 'characters'),
  minItems: limit('fewer', 'items'),
  maxItems: limit('more', 'items'),
  minProperties: limit('fewer', 'properties'),
  maxProperties: limit('more', 'properties'),
  pattern: ['r', '{pattern:r}', '\'must match pattern "\'+r+\'"\''],
  not: ['', '{}', '"must NOT be valid"'],
  contains: ['n', '{minContains:n}', '"must contain at least "+n+" valid item(s)"'],
  contained: ['n,m', '{minContains:n,maxContains:m}', '"must NOT contain more than "+m+" valid item(s)"', 'contains', 'contains'],
  uniqueItems: ['j,i', '{i,j}', '"must NOT have duplicate items (items ## "+j+" and "+i+" are identical)"'],
}

// _o: the value read for a name, if the name is the object's own. _j: the
// errors of a branch keyword after those before it.
const JOIN = 'function _j(e,l){if(e===null)return l;for(const x of l)e.push(x);return e}'
const OWN_VALUE = 'function _o(o,k,c){return _h(o,k)?c:undefined}'

const segment = (s) => s.replace(/~/g, '~0').replace(/\//g, '~1')
const byLength = (names) => {
  const by = new Map()
  for (const n of names) by.set(n.length, [...(by.get(n.length) || []), n])
  return [...by]
}
// A path as the error generators hold it, text for a single-quoted literal.
const quoted = (s) => s.replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/[\u0000-\u001f\u2028\u2029]/g, (c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'))
const isObject = (x) => x !== null && typeof x === 'object' && !Array.isArray(x)
const size = (n) => Number.isInteger(n) && n >= 0 ? n : decline()
const number = (n) => typeof n === 'number' && Number.isFinite(n) && !Object.is(n, -0) ? n : decline()

// The instance path as source text: a literal while every step is known.
const step = (p, s) => p.startsWith('"') && p.endsWith('"') && !p.includes('"+') ? J(JSON.parse(p) + '/' + s) : p + '+' + J('/' + s)
const stepBy = (p, code) => step(p, '') + '+' + code

function moduleProgram (schema, opts) {
  try { return write(schema, opts || {}) } catch (e) {
    if (e === DECLINE || C.DECLINE === e) return null
    throw e
  }
}

function write (input, opts) {
  if (!isObject(input)) return null
  const root = C.prepareForCodegen(input, null)
  const defs = root.$defs || root.definitions || null
  // The bails every generator makes: a reference that is not resolved here
  // would be written as nothing.
  if (!C.sharedCodegenGate(root, null) || C.hasUnresolvableRef(root, defs, {}, null, new Set()) || C.needsBaseTracking(root, null, new Set())) return null
  // `looped`: the verdicts written here are all of branches (genBranch).
  const ctx = { looped: -Infinity, varCounter: 0, preamble: [], helperCode: [], shared: [], closureVars: [], closureVals: [], refStack: new Set(), schemaMap: null, anchors: {}, rootDefs: defs, rootE: root, noOrdinal: !opts.ordinals, rootSchema: input, userFormats: null, opFrozen: false }
  const used = new Map()
  const predicates = new Map()
  const late = []
  const refs = []
  // Whether a value passes a subschema whose errors nobody reads.
  const holds = (sub, v) => {
    if (typeof sub === 'boolean') return String(sub)
    if (!isObject(sub)) decline()
    const fails = failing(sub, null, v)
    return fails === null ? 'true' : `!(${fails})`
  }
  let length = 0
  let depth = 0
  const id = (prefix) => prefix + ctx.varCounter++

  // The walks over an object's names the text being written is inside of. A name
  // the object inherits is not its own, and asking which is which costs as much
  // as a walk of three names (6 of 12 ns), so it is asked where an error is
  // written and nowhere else (`_in`).
  const walked = []
  // A question about a declared name is a mark until the node is written: past
  // LATE_MAX errors under its optional names it is asked once, ahead, and the
  // marks come to nothing (`settle`).
  const marks = []
  let looped = 0
  const each = (...of) => {
    looped++
    const text = node(...of)
    looped--
    return text
  }
  const settle = (text) => text.replace(/\x01(\d+)\x02/g, (_, n) => marks[n])
  const report = (text) => {
    if (walked.length === 0) return `_e=${text};\n`
    return `${walked.join('')}(_e=${text});\n`
  }
  const error = (kind, p, sp, args) => {
    const [params, , , keyword = kind, suffix = kind] = ERRORS[kind]
    const name = '_E' + kind
    let tail = args === '' ? '' : ',' + args
    used.set(name, { kind, params, keyword, suffix })
    if (opts.ordinals) tail += ',' + ordinal(sp + '/' + suffix)
    return report(`${name}(_e,${p},${J(sp)}${tail})`)
  }
  // The code of a format error depends on the format.
  const formatError = (p, sp, format) => {
    used.set('_Eformat', { kind: 'format' })
    return report(`_Eformat(_e,${p},${J(sp)},${J(format)},${J(codeFor('format', format))}${opts.ordinals ? ',' + ordinal(sp + '/format') : ''})`)
  }
  const ordinal = (sp) => { const o = ordinalFor(input, sp); return o === null ? 'undefined' : String(o) }

  // A keyword of one value as the verdict generator writes it: a function of
  // its own, or the condition alone where that is all there is.
  const failing = (sub, type, v) => {
    const key = J([type, sub])
    let made = predicates.get(key)
    if (made === undefined) {
      const lines = []
      C.nestedGenCode(type === null ? sub : { type, ...sub }, '_s', lines, ctx)
      if (lines.length === 0) made = null
      else {
        // The caller has tested the type: the generator's own test goes.
        const text = lines.filter((l) => type === null || l !== `if(typeof _s!=='string')return false`).join('\n')
        const one = /^if\(!([\w$]+)\(_s\)\)return false$/.exec(text) || /^if\(!([\w$]+\.test)\(_s\)\)return false$/.exec(text)
        if (one !== null) made = one[1]
        else {
          made = id('_k')
          ctx.preamble.push(`function ${made}(_s){${text}\nreturn true}`)
        }
      }
      predicates.set(key, made)
    }
    return made === null ? null : `!${made}(${v})`
  }
  // A pattern some other module of the package holds an automaton for is its
  // expression here: the automaton alone is larger than a module.
  const expression = (pattern) => {
    const key = 'expr ' + pattern
    let name = predicates.get(key)
    if (name === undefined) {
      if (C.useSafeEngine(pattern)) decline()
      name = id('_r')
      const flags = C.reFlagArg(J(pattern))
      ctx.preamble.push(`const ${name}=new RegExp(${J(pattern)}${flags});`)
      predicates.set(key, name)
    }
    return name
  }
  const patternFails = (pattern, v) => {
    if (C.useSafeEngine(pattern)) decline()
    if (C.mayHaveScanner(pattern)) return `!${expression(pattern)}.test(${v})`
    return failing({ pattern }, 'string', v)
  }
  const keyMatches = (pattern, k) => C.fastPrefixCheck(pattern, k) || `${expression(pattern)}.test(${k})`

  const node = (s, v, p, sp) => {
    if (s === true) return ''
    if (!isObject(s)) decline()
    if (++depth > DEPTH_MAX) decline()
    const keys = Object.keys(s)
    for (const k of keys) if (!KNOWN.has(k) && !NOTES.has(k) && isReserved(k) && !(sp === '#' && s === root && ROOT_NOTES.has(k))) decline()
    let out = ''
    if (s.$ref !== undefined) {
      // Prepared for the generators, every reference names a definition of the
      // root, by the name as it stands there.
      const m = typeof s.$ref === 'string' ? /^#\/(?:\$defs|definitions)\/([^]+)$/.exec(s.$ref) : null
      const target = m !== null && defs !== null && !(root.$defs && root.definitions) ? C.defOf(defs, m[1]) : undefined
      if (target === undefined || refs.includes(target)) decline()
      if (isObject(target) && (target.$id !== undefined || target.$anchor !== undefined)) decline()
      refs.push(target)
      out = node(target, v, p, sp)
      refs.pop()
      const { $ref, ...beside } = s
      if (Object.keys(beside).some((k) => KNOWN.has(k))) out = (out === '' ? '' : `{${out}}`) + node(beside, v, p, sp)
      depth--
      return out
    }
    const has = (list) => list.some((k) => s[k] !== undefined)
    let type = null
    if (s.type !== undefined) {
      const list = Array.isArray(s.type) ? s.type : [s.type]
      if (list.length === 0 || !list.every((t) => TYPES.has(t))) decline()
      if (list.length === 1) type = list[0]
      const fails = list.map((t) => ({
        object: `(typeof ${v}!=="object"||${v}===null||Array.isArray(${v}))`,
        array: `!Array.isArray(${v})`,
        string: `typeof ${v}!=="string"`,
        number: `!Number.isFinite(${v})`,
        integer: `!Number.isInteger(${v})`,
        boolean: `typeof ${v}!=="boolean"`,
        null: `${v}!==null`,
      }[t])).join('&&')
      out += `if(${fails.startsWith('(') && list.length === 1 ? fails.slice(1, -1) : fails})${Array.isArray(s.type) ? error('types', p, sp, J(s.type)) : error('type', p, sp, J(type))}`
    }
    // The error of a type that is known to have passed: `else` where nothing
    // stands between the two, a test of its own otherwise.
    let after = out !== '' && type !== 'number' && type !== 'integer'
    if (s.enum != null) {
      if (!Array.isArray(s.enum)) decline()
      out += `if(!(${C.enumCondition(ctx, s.enum, v)}))${error('enum', p, sp, J(s.enum))}`
      after = false
    }
    if (s.const !== undefined) {
      out += `if(!(${C.enumCondition(ctx, [s.const], v)}))${error('const', p, sp, J(s.const))}`
      after = false
    }
    const family = (name, keywords, guard, body) => {
      if (!has(keywords)) return
      const text = body()
      if (text !== '') out += `${after && type === name ? 'else' : `if(${guard})`}{${text}}`
    }
    // The family of the node's own type first, so its `else` follows the test.
    const families = [
      ['object', OBJECT, `typeof ${v}==="object"&&${v}!==null&&!Array.isArray(${v})`, () => objectKeywords(s, v, p, sp)],
      ['string', STRING, `typeof ${v}==="string"`, () => stringKeywords(s, v, p, sp)],
      ['number', NUMBER, `typeof ${v}==="number"`, () => numberKeywords(s, v, p, sp)],
      ['array', ARRAY, `Array.isArray(${v})`, () => arrayKeywords(s, v, p, sp)],
    ]
    families.sort((a, b) => (b[0] === type) - (a[0] === type))
    for (const f of families) family(...f)
    if (s.allOf !== undefined) {
      if (!Array.isArray(s.allOf) || s.allOf.length === 0) decline()
      s.allOf.forEach((b, i) => { const text = node(b, v, p, sp + '/allOf/' + i); if (text !== '') out += `{${text}}` })
    }
    for (const k of ['anyOf', 'oneOf']) if (s[k] !== undefined) out += branchKeyword(k, s[k], v, p, sp)
    if (s.not !== undefined) out += `if(${holds(s.not, v)})${error('not', p, sp, '')}`
    if (s.if !== undefined) {
      const yes = s.then === undefined ? '' : node(s.then, v, p, sp + '/then')
      const no = s.else === undefined ? '' : node(s.else, v, p, sp + '/else')
      if (yes !== '' || no !== '') out += `if(${holds(s.if, v)}){${yes}}${no === '' ? '' : `else{${no}}`}`
    }
    depth--
    if ((length = Math.max(length, out.length)) > TEXT_MAX) decline()
    return out
  }

  // The branches' verdicts say whether the keyword holds; what is reported
  // when it does not is a function called only then, holding the text
  // emitBranchCollapse writes for every engine.
  function branchKeyword (k, branches, v, p, sp) {
    if (!Array.isArray(branches) || branches.length === 0) decline()
    const passes = branches.map((b) => holds(b, v))
    const lines = []
    E.emitBranchCollapse(branches, k, 'd', 'p', lines, ctx, quoted(sp))
    const name = id('_b')
    if (!ctx.preamble.includes(JOIN)) ctx.preamble.push(JOIN)
    late.push(`function ${name}(d,p){const _e=[],_all=true;${lines.join('\n')}\nreturn _e}`)
    const bad = k === 'anyOf' ? `!(${passes.join('||')})` : passes.length === 2 ? `(${passes[0]})===(${passes[1]})` : `${passes.map((t) => `(${t}?1:0)`).join('+')}!==1`
    return `if(${bad})${report(`_j(_e,${name}(${v},${p}))`)}`
  }

  function stringKeywords (s, v, p, sp) {
    let out = ''
    if (s.minLength !== undefined) {
      const n = size(s.minLength)
      if (n > 0) out += `if(${v}.length<${n}${n > 1 ? `||${v}.length<${2 * n}&&${C.cpShort(v, n)}` : ''})${error('minLength', p, sp, n)}`
    }
    if (s.maxLength !== undefined) {
      const n = size(s.maxLength)
      out += `if(${v}.length>${n}${n > 0 ? `&&(${v}.length>${2 * n}||_cpLen(${v})>${n})` : ''})${error('maxLength', p, sp, n)}`
    }
    if (s.pattern !== undefined) {
      if (typeof s.pattern !== 'string') decline()
      const fails = s.pattern === '' ? null : patternFails(s.pattern, v)
      if (fails !== null) out += `if(${fails})${error('pattern', p, sp, J(s.pattern))}`
    }
    if (s.format !== undefined) {
      if (typeof s.format !== 'string') decline()
      const fails = Object.hasOwn(C.FORMAT_CODEGEN, s.format) ? failing({ format: s.format }, 'string', v) : null
      if (fails !== null) out += `if(${fails})${formatError(p, sp, s.format)}`
    }
    return out
  }

  function numberKeywords (s, v, p, sp) {
    let out = ''
    for (const [k, op] of [['minimum', '>='], ['maximum', '<='], ['exclusiveMinimum', '>'], ['exclusiveMaximum', '<']]) {
      if (s[k] !== undefined) out += `if(!(${v}${op}${number(s[k])}))${error(k, p, sp, number(s[k]))}`
    }
    if (s.multipleOf !== undefined) {
      const m = number(s.multipleOf)
      if (m <= 0) decline()
      out += `if(${C.multipleOfBad(ctx, v, m)})${error('multipleOf', p, sp, m)}`
    }
    return out
  }

  function arrayKeywords (s, v, p, sp) {
    let out = ''
    if (s.minItems !== undefined && size(s.minItems) > 0) out += `if(${v}.length<${s.minItems})${error('minItems', p, sp, s.minItems)}`
    if (s.maxItems !== undefined) out += `if(${v}.length>${size(s.maxItems)})${error('maxItems', p, sp, s.maxItems)}`
    if (s.uniqueItems !== undefined && typeof s.uniqueItems !== 'boolean') decline()
    if (s.uniqueItems === true) {
      const j = id('_j')
      out += `{const ${j}=${emitUqp()}(${v});if(${j}>=0)${error('uniqueItems', p, sp, `${j},_uqpI`)}}`
    }
    if (s.contains !== undefined) {
      const min = s.minContains === undefined ? 1 : size(s.minContains)
      const max = s.maxContains === undefined ? null : size(s.maxContains)
      const n = id('_n')
      const x = id('_x')
      out += `{let ${n}=0;for(const ${x} of ${v})if(${holds(s.contains, x)})${n}++;`
      if (min > 0) out += `if(${n}<${min})${error('contains', p, sp, min)}`
      if (max !== null) out += `if(${n}>${max})${error('contained', p, sp, `${min},${max}`)}`
      out += '}'
    }
    if (s.prefixItems !== undefined) {
      if (!Array.isArray(s.prefixItems)) decline()
      s.prefixItems.forEach((sub, i) => {
        const x = id('_x')
        const text = node(sub, x, step(p, i), sp + '/prefixItems/' + i)
        if (text !== '') out += `if(${v}.length>${i}){const ${x}=${v}[${i}];${text}}`
      })
    }
    if (s.items !== undefined) {
      const i = id('_i')
      const x = id('_x')
      const text = each(s.items, x, stepBy(p, i), sp + '/items')
      // The length is read once for each run over the elements: beside a call
      // that builds an error V8 reads it again for every element, and an array
      // of strings took twice as long on Node 22 and 24. An array that grew
      // meanwhile (an accessor) is walked on, and one that shrank ends there.
      const n = id('_m'), gone = `${i}>=${v}.length`
      // Asked where the type fails, off the path of an accepted element.
      const typed = /^(if\((?:[^\n])*?\))((?:(?:_in\(\w+,\w+\)\|\||\x01\d+\x02)+\()?_e=_Etype\(_e,[^\n]*;)\n/.exec(text)
      const inside = typed !== null ? `${typed[1]}{if(${gone})break;${typed[2]}}\n${text.slice(typed[0].length)}` : `if(${x}===undefined&&${gone})break;${text}`
      if (text !== '') out += `for(let ${i}=${s.prefixItems ? s.prefixItems.length : 0},${n};${i}<(${n}=${v}.length);)for(;${i}<${n};${i}++){const ${x}=${v}[${i}];${inside}}`
    }
    return out
  }

  function objectKeywords (s, v, p, sp) {
    let out = ''
    const props = s.properties === undefined ? {} : isObject(s.properties) ? s.properties : decline()
    const names = Object.keys(props)
    const required = s.required == null ? [] : Array.isArray(s.required) && s.required.every((k) => typeof k === 'string') ? s.required : decline()
    const patterns = s.patternProperties === undefined ? [] : isObject(s.patternProperties) ? Object.entries(s.patternProperties) : decline()
    const depends = s.dependentRequired === undefined ? [] : isObject(s.dependentRequired) ? Object.entries(s.dependentRequired) : decline()
    for (const k of [...names, ...required, ...depends.map((d) => d[0])]) if (k === '__proto__') decline()

    // Every declared or required name is read once. An ordinary object under an
    // Object.prototype without these names has nothing to inherit them from,
    // and any other object is asked per name. The prototype is asked for right
    // after the first read, where the engine knows the object's shape already,
    // as in the verdict's walk (protoIs in lib/js-compiler.js; its absent read
    // halves this for lists of two to four shapes and costs a process with 300
    // modules and eight shapes or more 40%, so it is not used). Each name is
    // looked for in Object.prototype right after it is read: a getter or a
    // proxy may put one there for that read and take it off at the next. `undefined` stands for a name that is not there, as
    // a key holding undefined does.
    const local = new Map()
    const bodies = new Map()
    // The count of a closed object below stands on values that are its own.
    const counted = s.additionalProperties === false && s.propertyNames === undefined && patterns.length === 0 && names.length > 8
    // In the elements of an array or a map the prototype is a call for each
    // (genNode's properties in js-compiler.js).
    // With no name required an inherited value that passes changes nothing, so
    // the question waits for one that is refused (`report`).
    let late = looped > 0 && C.targetEngine() === 'v8' && required.length === 0 && depends.length === 0 && !counted && !names.some((n) => C.PROTO_NAMES.has(n))
    const firstMark = marks.length
    for (const k of names) {
      const c = id('_c')
      if (late) walked.push(`\x01${marks.push(`(Object.getPrototypeOf(${v})!==_OP||${J(k)} in _S)&&_in(${v},${J(k)})||`) - 1}\x02`)
      const text = node(props[k], c, step(p, segment(k)), sp + '/properties/' + segment(k))
      if (late) walked.pop()
      if (text !== '') { bodies.set(k, [c, text]); local.set(k, c) }
    }
    if (late) {
      const own = new Set()
      for (let n = firstMark; n < marks.length; n++) if (marks[n].includes(`_in(${v},`)) own.add(n)
      let asked = 0
      for (const [, text] of bodies.values()) for (const m of text.matchAll(/\x01(\d+)\x02/g)) if (own.has(+m[1])) asked++
      if (asked > C.LATE_MAX) {
        late = false
        for (const n of own) marks[n] = ''
      } else if (asked > 0) {
        C.useOwnHelper(ctx, '_PN')
        C.useOwnHelper(ctx, '_in')
      }
    }
    for (const [k, list] of depends) {
      if (!Array.isArray(list) || !list.every((x) => typeof x === 'string' && x !== '__proto__')) decline()
      for (const x of [k, ...list]) if (!local.has(x)) local.set(x, id('_c'))
    }
    for (const k of required) if (!local.has(k)) local.set(k, id('_c'))
    if (local.size) {
      const read = [...local]
      if (late) out += `const ${read.map(([k, c]) => `${c}=${v}[${J(k)}]`).join(',')};\n`
      else {
        C.useOwnHelper(ctx, '_PN')
        C.useOwnHelper(ctx, '_h')
        ctx.preamble.includes(OWN_VALUE) || ctx.preamble.push(OWN_VALUE)
        const other = id('_q')
        out += read.map(([k, c], i) => `${i === 0 ? 'let ' : ''}${c}=${v}[${J(k)}]` + (i === 0 ? `,${other}=Object.getPrototypeOf(${v})!==_OP||${J(k)} in _S${read.slice(1).map((r) => ',' + r[1]).join('')};` : `;${other}=${other}||${J(k)} in _S;`)).join('')
        out += `if(${other}){${read.map(([k, c]) => `${c}=_o(${v},${J(k)},${c});`).join('')}}\n`
      }
    }
    // A required name's own checks go in the other half of the question whether
    // it is there, so that is asked once.
    const asked = new Set()
    for (const k of required) {
      const own = asked.has(k) ? undefined : bodies.get(k)
      asked.add(k)
      out += `if(${local.get(k)}===undefined)${error('required', p, sp, J(k))}`
      if (own !== undefined) out += `else{${own[1]}}`
    }
    if (s.minProperties !== undefined && size(s.minProperties) > 0) out += `if(Object.keys(${v}).length<${s.minProperties})${error('minProperties', p, sp, s.minProperties)}`
    if (s.maxProperties !== undefined) out += `if(Object.keys(${v}).length>${size(s.maxProperties)})${error('maxProperties', p, sp, s.maxProperties)}`

    // One walk over the names for every keyword that reads them.
    const extra = s.additionalProperties
    const k = id('_n')
    C.useOwnHelper(ctx, '_in')
    walked.push(`_in(${v},${k})||`)
    let walk = ''
    if (s.propertyNames !== undefined && s.propertyNames !== true) {
      const text = node(s.propertyNames, k, p, sp + '/propertyNames')
      if (text !== '') walk += text
    }
    const matched = []
    for (const [pattern, sub] of patterns) {
      // Asked again below where a name no pattern matches is additional.
      let test = keyMatches(pattern, k)
      if (extra !== undefined && extra !== true) {
        const m = id('_m')
        walk += `const ${m}=${test};`
        test = m
      }
      matched.push(test)
      const x = id('_x')
      ctx.preamble.includes(C.PTR_ESC_HELPER) || ctx.preamble.push(C.PTR_ESC_HELPER)
      const text = each(sub, x, stepBy(p, `_pe(${k})`), sp + '/patternProperties/' + segment(pattern))
      if (text !== '') walk += `if(${test}){const ${x}=${v}[${k}];${text}}`
    }
    if (extra !== undefined && extra !== true) {
      const x = id('_x')
      // Up to a length, few comparisons behind a switch over the names' lengths
      // are cheaper than one lookup in a set, as in the verdict's walk. This is
      // the last thing the walk asks of a name, so a declared one goes on.
      const listed = names.length > 8 && names.length <= SWITCH_MAX
      let test = listed ? '' : names.length > 8 ? `!${nameSet(names)}.has(${k})` : names.map((n) => `${k}!==${J(n)}`).join('&&')
      for (const m of matched) test += `${test === '' ? '' : '&&'}!(${m})`
      const among = (text) => listed ? `switch(${k}.length){${byLength(names).map(([n, same]) => `case ${n}:if(${same.map((x) => `${k}===${J(x)}`).join('||')})continue;break;`).join('')}}${text}` : text
      if (extra === false) walk += among(`${test === '' ? '' : `if(${test})`}${error('additionalProperties', p, sp, k)}`)
      else {
        ctx.preamble.includes(C.PTR_ESC_HELPER) || ctx.preamble.push(C.PTR_ESC_HELPER)
        const text = each(extra, x, stepBy(p, `_pe(${k})`), sp + '/additionalProperties')
        if (text !== '') walk += among(`${test === '' ? '' : `if(${test})`}{const ${x}=${v}[${k}];${text}}`)
      }
    }
    walked.pop()
    if (walk !== '') {
      // The walk of a closed object of many names costs more than counting them
      // (13 names: 12 ns of 50). A name whose value was read is the object's
      // own, so as many own names as values leave none undeclared. The count
      // includes names that are not enumerated and a name that holds
      // undefined; where the two differ the walk decides.
      if (counted && names.every((n) => local.has(n))) {
        // With every name required, a missing one has left an error behind.
        const own = `Object.getOwnPropertyNames(${v}).length!==`
        out += names.every((n) => required.includes(n)) ? `if(_e!==null||${own}${names.length})` : `if(${own}${names.map((n) => `(${local.get(n)}!==undefined)`).join('+')})`
      }
      out += `for(const ${k} in ${v}){${walk}}`
    }
    for (const [key, list] of depends) for (const d of list) out += `if(${local.get(key)}!==undefined&&${local.get(d)}===undefined)${error('dependentRequired', p, sp, J(d))}`
    for (const [k, [c, text]] of bodies) if (!asked.has(k)) out += `if(${c}!==undefined){${text}}`
    return out
  }
  // The first item with a later equal and that later one, as every error
  // generator finds the pair (emitUqp in lib/js-compiler-errors.js).
  function emitUqp () {
    C.emitUq(ctx)
    C.hoistOnce(ctx, '_uqpHoisted', C.uqSources().uqp)
    return '_uqp'
  }
  const sets = new Map()
  function nameSet (names) {
    const key = J(names)
    if (!sets.has(key)) {
      const name = id('_a')
      sets.set(key, name)
      ctx.preamble.push(`const ${name}=new Set(${key});`)
    }
    return sets.get(key)
  }

  const body = settle(node(root, 'd', '""', '#'))
  if (body === '' || body.length > TEXT_MAX || ctx.closureVars.length !== 0 || ctx.usesSafeRe || ctx.usesRecursion || (ctx.defFns && ctx.defFns.size > 0)) return null
  if (ctx.usesBranchCollapse) ctx.helperCode.push(require('./branch-collapse').embedSource())

  const o = opts.ordinals ? ',o' : ''
  const helpers = []
  for (const [name, u] of used) {
    if (u.kind === 'format') { helpers.push(`const ${name}=(e,p,s,f,c${o})=>_E(e,c,"format",p,s+"/format",{format:f},'must match format "'+f+'"'${o});`); continue }
    const [, given, message] = ERRORS[u.kind]
    const code = codeFor(u.kind === 'dependentRequired' ? u.kind : u.keyword)
    helpers.push(`const ${name}=(e,p,s${u.params === '' ? '' : ',' + u.params}${o})=>_E(e,"${code}","${u.keyword}",p,s+"/${u.suffix}",${given},${message}${o});`)
  }
  helpers.unshift(`function _E(e,code,keyword,instancePath,schemaPath,params,message${o}){const x={code,keyword,instancePath,schemaPath,params,message,docUrl:"https://ata-validator.com/e/"+code${opts.ordinals ? ',_o:o' : ''}};if(e===null)return[x];e.push(x);return e}`)
  ctx.preamble = ctx.preamble.map((text) => text.startsWith('function _em(') ? require('./module-email').EMAIL_HELPER : text)
  // A predicate that read a pattern by its automaton (`_psN`, declared beside
  // the expression `_reN`) reads the expression, as `expression` above.
  const scans = [...(ctx.scanMap || [])]
  const plain = (text) => scans.reduce((t, n) => t.split(n + '(').join('_re' + n.slice(3) + '.test('), text)
  const decls = ctx.preamble.filter((text) => !scans.some((n) => text.startsWith(`const ${n}=`))).concat(ctx.helperCode, late).join('\n') + '\n' + helpers.join('\n')
  return { decls: plain(decls), body: plain(body) }
}

module.exports = { moduleProgram }
