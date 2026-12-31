'use strict'
// The generators write code as text and several steps then change that text:
// a statement is turned into another, a marker is counted, a placeholder is
// bound to an argument, a declaration is taken out of a module. The text also
// holds the schema's own text, in its literals: property names, enum and
// const members, pattern sources. A step that read the literals as code
// changed them, or stopped at them. Each of these was read from a run:
//
//   property names "/*CU*/" and "/*CE*/" under an anyOf: the function that
//     counts a branch's errors was cut at the name, the text did not parse
//     ("Unexpected token ')'"), and the errors read gave a placeholder
//   an enum member "@@ata-sp@@" beside a recursive $ref: validate() threw
//     "_sp is not defined"
//   a property named "@@O999@@": the ordinal of an error was looked up for it
//     and the compile threw
//   a pattern holding U+2028: the declaration of its expression was read with
//     `.`, which does not match U+2028, the expression was never bound and
//     the first call threw "_re3 is not defined" (also on 2.0.0-rc.10 and
//     1.66.5)
//
// Every such step now reads the code with its literals blanked (maskLiterals
// in lib/js-compiler.js) and writes into the code alone. Each schema below
// spells out a statement, a local, a marker or a helper of the generators as
// a name, a member and a pattern, under each composition keyword, and every
// entry is held to the interpreted engine: nothing throws, every verdict is
// the same, and validate() and validateJSON() report the same errors.
const assert = require('node:assert')
const path = require('node:path')
const Module = require('node:module')
const { Validator } = require('..')
const build = require('../build.js')
const jc = require('../lib/js-compiler.js')
const { VALID_RESULT } = require('../lib/validator-core.js')._internals

const TOKENS = [
  'return false', 'return true', 'return false;', 'x return false y', 'return', 'break', 'continue', 'else', ';else{', '}else{', '}', '{', '};', ')', '(', 'function', '=>{', 'for(', 'case',
  'return{valid:false,errors:_e}', '_e.push(', "_e.push({keyword:'required',", 'const _e=[];', '});if(!_all)return{valid:false,errors:_e}', '_ap(_A,', '_ap(_A,_e,{},1))', ',-2))', 'instancePath:_p',
  '/*CB*/', '/*CE*/', '/*CU*/', '@@ata-sp@@', '@@ata-sp@@/x', '@@O0@@', '@@C0@@', '@@O999@@', '@@accept', '__abort_early__', '//', '/*', '*/', '/', '/x/', '/[\'"]/',
  '${x}', '`', '"', "'", '\\', 'k"q', "k'q", 'k\\', '$&', "$'", '$1', 'x\ny', '\u2028', 'a\u2028return false', '\u0000', '\ud83d\ude00',
  '_av', '_ov', '_v', '_e', '_p', '_sp', '_h', '_er', '_k0[_i]', '"_uk3"', 'function _em(', 'const _ip4=/', '_re0.test(', 'if(!_em(x))return false', '_sc0(', '__ataSafeRe', '__ataSafeRe("a")', '_ps0(',
  // The pieces the runtime shape takes out of an error literal: a schema
  // that spells one is read with its literals blanked, another is not.
  "code:'ATA1001',", ",docUrl:'https://ata-validator.com/e/ATA1001'", ',_o:3', "_brc1.docUrl='https://ata-validator.com/e/'+_brc1.code;", 'ATA1', 'x_o:y', 'docUrl', '_bm2',
  '__ATA_ERROR_RUNTIME__', '__ATA_SCHEMA_REGISTRY__', 'x\nexport function isValid(d){return ', 'x\u2028export function validate(d){', '\nimport {', 'var __formats = 1\n',
]
const esc = (s) => s.replace(/[\\^$.*+?()[\]{}|/-]/g, '\\$&')
const ptr = (s) => encodeURIComponent(s.replace(/~/g, '~0').replace(/\//g, '~1'))

const shapes = (T) => [
  [{ properties: { [T]: { format: 'email' }, a: { $ref: '#' } }, required: [T], additionalProperties: false },
    [{ [T]: 'a@b.co' }, { [T]: 'x' }, { [T]: 'a@b.co', a: { [T]: 'x' } }, { a: {} }, { [T]: 1, z: 1 }, 1]],
  [{ anyOf: [{ type: 'object', properties: { [T]: { enum: [T, 1] } }, required: [T] }, { type: 'array', items: { $ref: '#' } }] },
    [{ [T]: T }, { [T]: 2 }, [{ [T]: 1 }, { [T]: 'no' }], {}, [[]], T]],
  [{ oneOf: [{ type: 'object', properties: { [T]: { const: T } }, additionalProperties: { const: T } }, { type: 'string', pattern: '^' + esc(T) + '$' }] },
    [{ [T]: T, b: T }, { [T]: 1 }, { b: 'no' }, T, T + 'x', 1]],
  [{ properties: { x: { not: { properties: { [T]: { type: 'integer' } }, required: [T] } } }, patternProperties: { ['^' + esc(T)]: { type: 'string' } } },
    [{ x: { [T]: 1 } }, { x: { [T]: 'a' } }, { x: {} }, { [T]: 1 }, { [T]: 'a' }, { [T + 'z']: null }]],
  [{ $defs: { [T]: { properties: { [T]: { enum: [T] }, n: { $ref: '#/$defs/' + ptr(T) } }, required: [T], unevaluatedProperties: false } }, $ref: '#/$defs/' + ptr(T) },
    [{ [T]: T }, { [T]: 1 }, { [T]: T, n: { [T]: T } }, { [T]: T, n: { z: 1 } }, {}, { [T]: T, z: 1 }]],
  [{ if: { required: [T] }, then: { properties: { [T]: { type: 'string', format: 'date' } } }, else: { propertyNames: { const: T } }, dependentRequired: { [T]: ['a'] } },
    [{ [T]: '2024-01-01', a: 1 }, { [T]: '2024-01-01' }, { [T]: 'x', a: 1 }, { [T]: 1, a: 1 }, { b: 1 }, {}]],
  [{ type: 'array', items: { anyOf: [{ enum: [T, [T], { [T]: 1 }] }, { type: 'object', properties: { [T]: { $ref: '#' } }, required: [T] }] }, uniqueItems: true },
    [[T], [[T], { [T]: 1 }], [T, T], [{ [T]: [T] }], [{ [T]: 1 }, 2], [{ z: 1 }]]],
  [{ properties: { k: { properties: { [T]: { type: 'string', format: 'date-time', minLength: 2 } }, required: [T] } }, allOf: [{ properties: { [T]: { const: { [T]: T } } } }] },
    [{ k: { [T]: '2024-01-01T00:00:00Z' } }, { k: { [T]: 's' } }, { k: {} }, { [T]: { [T]: T } }, { [T]: T }, { k: { [T]: 1 } }]],
]

// The shape pass and the ordinal markers are rewritten without the literals
// being read where no name and no string of the schema spells a piece of
// theirs. Two that spell one between them, as neighbours in a path, a list
// of names, an enum or a const, must not make a literal that holds it.
const SPLIT = [
  ["code:'ATA", "1001',"], ["code:'", "ATA1001',"], [",docUrl:'https://ata-validator.com/e/ATA", "1001'"], [',docUrl:\'https:', 'ata-validator.com/e/ATA1001\''], [',_o', ':3'], [',_', 'o:3'], ['AT', 'A1001'],
  ["_brc1.docUrl='https://ata-validator.com/e/'+_brc1", '.code;'], ['_b', 'rc1'], ['@', '@O0@'], ['@O0@', '@'], ['@', '@C0@'], ['@', '@'],
]
const split = ([A, B]) => [
  [{ properties: { [A]: { properties: { [B]: { type: 'integer' } }, required: [B] } }, required: [A] },
    [{ [A]: { [B]: 1 } }, { [A]: { [B]: 'x' } }, { [A]: {} }, {}, { [A]: 1 }, 1]],
  [{ enum: [A, B, [A, B], { [A]: B }] },
    [A, B, A + B, [A, B], { [A]: B }, [B, A]]],
  [{ type: 'object', required: [A, B], properties: { [A]: { const: B }, [B]: { enum: [A, B] } }, additionalProperties: false },
    [{ [A]: B, [B]: A }, { [A]: A, [B]: B }, {}, { [A]: B }, { [A]: B, [B]: 1, z: 1 }, 1]],
  [{ anyOf: [{ type: 'object', properties: { [A]: { type: 'string', pattern: '^' + esc(B) } }, required: [A] }, { const: [A, B] }, { type: 'object', properties: { [B]: { $ref: '#' } }, required: [B] }] },
    [{ [A]: B }, { [A]: 'no' }, [A, B], {}, { [B]: { [A]: 1 } }, 1]],
  [{ properties: { [A]: { items: { properties: { [B]: { type: 'string', format: 'date' } }, dependentRequired: { [B]: [A] }, propertyNames: { enum: [A, B] } } } } },
    [{ [A]: [{ [B]: '2024-01-01', [A]: 1 }] }, { [A]: [{ [B]: 'x' }] }, { [A]: [{ [B]: '2024-01-01' }] }, { [A]: [{ z: 1 }] }, { [A]: [] }, {}]],
]

const shape = (r) => JSON.stringify({ valid: r.valid, errors: Array.from(r.errors || [], (e) => [e.keyword, e.instancePath, e.schemaPath, e.message]) })
let schemas = 0
let asked = 0
let n = 0
for (const group of [...TOKENS.map(shapes), ...SPLIT.map(split)]) {
  for (const [schema, docs] of group) {
    schemas++
    const text = JSON.stringify(schema)
    const fresh = () => JSON.parse(text)
    const interp = new Validator(fresh(), { engine: 'interpreter' })
    const want = docs.map((d) => interp.validate(d))
    const run = (name, make, exact) => {
      let fn
      try { fn = make() } catch (e) { assert.fail(`${name} threw while it was built, ${e && e.message}: ${text}`) }
      if (fn === null) return
      docs.forEach((d, j) => {
        let got
        try { got = fn(d) } catch (e) { assert.fail(`${name} threw ${e && e.message}: ${text} on ${JSON.stringify(d)}`) }
        const where = `${name}: ${text} on ${JSON.stringify(d)}`
        if (typeof got === 'boolean') assert.strictEqual(got, want[j].valid, where)
        else if (exact) assert.strictEqual(shape(got), shape(want[j]), where)
        else assert.strictEqual(got.valid, want[j].valid, where)
        asked++
      })
    }
    const cold = new Validator(fresh())
    run('validate', () => (d) => cold.validate(d), true)
    run('validate past the tier switch', () => { const v = new Validator(fresh()); for (let k = 0; k < 70; k++) for (const d of docs) v.validate(d); return (d) => v.validate(d) }, true)
    run('validateJSON', () => { const v = new Validator(fresh()); return (d) => v.validateJSON(JSON.stringify(d)) }, true)
    run('isValidObject', () => { const v = new Validator(fresh()); return (d) => v.isValidObject(d) })
    run('isValidJSON', () => { const v = new Validator(fresh()); return (d) => v.isValidJSON(JSON.stringify(d)) })
    const so = new Validator(fresh())._schemaObj
    run('the verdict function', () => jc.compileToJSCodegen(so, null, null))
    run('the error function', () => jc.compileToJSCodegenWithErrors(so, null, null))
    run('the one-pass function', () => jc.compileToJSCombined(so, VALID_RESULT, null, null, { runtimeShape: true, local: true }))
    run('the one-pass function with read', () => jc.compileToJSCombined(so, VALID_RESULT, null, null, { runtimeShape: true, local: true, read: true }))
    for (const order of [false, true]) {
      let exported = null
      run('the standalone module' + (order ? ' in order' : ''), () => {
        const src = build.toStandaloneModule(fresh(), { format: 'cjs', order })
        if (src === null) return null
        const m = new Module('rewrites' + n)
        m._compile(src, path.join(__dirname, '__rewrites' + (n++) + '.js'))
        exported = m.exports
        return (d) => exported.validate(d)
      })
      if (exported !== null && !order) run('the standalone module verdict', () => (d) => exported.isValid(d))
    }
  }
}

// The schema of the report: the one-pass function is written, and reports
// what the interpreted engine reports.
{
  const schema = JSON.parse("{\"prefixItems\":[{\"properties\":{\"_n\":{\"anyOf\":[{\"properties\":{\"k2\":{\"format\":\"time\"}}}]}}},{\"anyOf\":[{\"properties\":{\"root\":{\"format\":\"time\"}}},{\"properties\":{\"a\":{\"contains\":{\"properties\":{\"_h1\":{\"properties\":{\"id\":{\"format\":\"date-time\"}},\"additionalProperties\":false},\"\\\\\\\"\":{\"format\":\"date-time\"},\"${x}\":{\"format\":\"hostname\"}},\"anyOf\":[{\"properties\":{\"_defE0_root\":{}}}]}},\"/*CU*/\":{\"properties\":{\"\u2028\":{},\"_e.length\":{\"format\":\"json-pointer\",\"type\":\"string\"},\"/*CE*/\":{\"format\":\"hostname\",\"type\":\"string\"}},\"required\":[\"\u2028\",\"_e.length\",\"/*CE*/\"]}},\"required\":[\"/*CU*/\"]}]}]}")
  const [sp] = schema.prefixItems[1].anyOf[1].properties['/*CU*/'].required
  const docs = [[{}, { root: 'x', '/*CU*/': { [sp]: 1, '_e.length': 'a', '/*CE*/': '-a' } }], [{}, { root: 'x', '/*CU*/': {} }], [{}, { root: 'x', '/*CU*/': { [sp]: 1, '_e.length': '/a', '/*CE*/': 'a.b' } }], [{}, { root: 'x' }], [{ _n: { k2: 'x' } }, { root: 'x' }], [1, 1]]
  const interp = new Validator(JSON.parse(JSON.stringify(schema)), { engine: 'interpreter' })
  const onePass = jc.compileToJSCombined(new Validator(JSON.parse(JSON.stringify(schema)))._schemaObj, VALID_RESULT, null, null, { runtimeShape: true, local: true })
  assert.notStrictEqual(onePass, null, 'the one-pass function is written')
  let failing = 0
  for (const d of docs) {
    const want = interp.validate(d)
    if (!want.valid) failing++
    assert.strictEqual(shape(new Validator(JSON.parse(JSON.stringify(schema))).validate(d)), shape(want))
    assert.strictEqual(onePass(d).valid, want.valid)
  }
  assert.strictEqual(failing, 4)
}

// What reads and rewrites the text.
{
  const { maskLiterals, rewriteCode, codeHas } = jc._internal
  const code = 'if(a["return false"]===\'return false\'||/return false[/"]/.test(b)||c===`return false${d?"return false":1}`)return false;x=y/2/z'
  const masked = maskLiterals(code)
  assert.strictEqual(masked.length, code.length)
  assert.strictEqual(masked.split('return false').length - 1, 1)
  assert.ok(masked.endsWith('x=y/2/z'), 'a division is not the start of an expression')
  assert.strictEqual(rewriteCode(code, 'return false', 'break L'), code.slice(0, -20) + 'break L;x=y/2/z')
  assert.strictEqual(codeHas('a["_av"]', /\b_av\b/), false)
  assert.strictEqual(codeHas('a[_av]', /\b_av\b/), true)
  assert.strictEqual(rewriteCode('f("a$&b",_v)', /\b_v\b/g, '$&'), 'f("a$&b",$&)', 'what is written is text, not a replacement pattern')
}
console.log(`test_generated_text_rewrites: ${schemas} schemas, ${asked} answers agree with the interpreted engine and nothing throws`)
