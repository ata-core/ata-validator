'use strict'
// A format check is written over the expression of its value, and where that
// expression mentions a name the check declares, the value is first bound to
// a local of its own (shadows in lib/js-compiler.js). The declared names were
// found by a pattern for `name=` after `const`, `let`, `var` or a comma. It
// saw neither a declarator without a value (`let _i=0,_h;` in the
// uri-template check) nor the name a `catch` binds (`catch(_er)` in the
// regex check), so those two names were never asked about.
//
// The names are now read from the code: every declarator, the name of a
// catch, and the name and parameters of a function or an arrow. The list is
// held here to a sample that has each form, to the code of every format, and
// to schemas whose property names are the names the checks declare.
const assert = require('node:assert')
const { Validator } = require('..')
const jc = require('../lib/js-compiler.js')
const { declaredNames } = jc._internal
// The text of the schema is not in the code that is read (lib/schema-text.js):
// `t` and `v` below stand in a value of the schema.

{
  const got = declaredNames('let _i=0,_h;for(const [a,{b:c}] of x){try{var q=f(1,2),r}catch(_er){}}const g=function nm(p1,p2=3){return (z,w)=>y=>z+y};if(a==b){k=1,m=2}for(var n in o){}s=' + jc._internal.heldValue('const t=1') + ';u=' + jc._internal.heldValue('let v=1') + '.length')
  for (const n of ['_i', '_h', 'a', 'c', 'q', 'r', '_er', 'g', 'nm', 'p1', 'p2', 'z', 'w', 'y', 'n']) assert.ok(got.has(n), n + ' is declared')
  for (const n of ['k', 'm', 'x', 'f', 'o', 't', 'v', 's', 'u']) assert.ok(!got.has(n), n + ' is not declared')
}

const FORMATS = {
  email: ['a@b.co', 'x'], date: ['2024-01-01', '2024-13-01'], 'date-time': ['2024-01-01T00:00:00Z', 'soon'], time: ['12:00:00Z', 'a'], duration: ['P1D', 'x'], uri: ['http://a.b/c', 'a b'],
  'uri-reference': ['a/b', 'a b'], 'uri-template': ['a{b}', 'a{'], uuid: ['123e4567-e89b-12d3-a456-426614174000', 'x'], ipv4: ['1.2.3.4', '256.1.1.1'], ipv6: ['::1', 'zz'], hostname: ['a.b', '-a'],
  'json-pointer': ['/a', 'a'], 'relative-json-pointer': ['0/a', 'x'], regex: ['a+', '('], url: ['http://a.b/c', 'a b'],
}
const OLD = /(?:const |let |var |,)([A-Za-z_$][\w$]*)=(?!=)/g
const all = new Set()
let seen = 0
for (const format of Object.keys(FORMATS)) {
  for (const leaf of [{ type: 'string', format }, { format }]) {
    const fn = jc.compileToJSCodegen(new Validator({ properties: { a: leaf } })._schemaObj, null, null, { full: true })
    const names = declaredNames(fn._source)
    // Nothing the pattern found is lost.
    OLD.lastIndex = 0
    for (let m; (m = OLD.exec(fn._source)) !== null;) assert.ok(names.has(m[1]), format + ': ' + m[1])
    for (const n of names) all.add(n)
    seen += names.size
    if (format === 'uri-template') assert.ok(names.has('_h'), 'the uri-template check declares _h')
    if (format === 'regex') assert.ok(names.has('_er'), 'the regex check declares _er')
  }
}

// A value read through each declared name, as a property and under one.
const shape = (r) => JSON.stringify({ valid: r.valid, errors: Array.from(r.errors || [], (e) => [e.keyword, e.instancePath, e.schemaPath, e.message]) })
let asked = 0
for (const name of all) {
  for (const [format, [good, bad]] of Object.entries(FORMATS)) {
    for (const schema of [{ properties: { [name]: { format } } }, { properties: { [name]: { properties: { [name]: { type: 'string', format } } } } }, { type: 'array', items: { properties: { [name]: { format } }, required: [name] } }]) {
      const interp = new Validator(schema, { engine: 'interpreter' })
      const cold = new Validator(schema)
      for (const d of [{ [name]: good }, { [name]: bad }, { [name]: { [name]: bad } }, { [name]: { [name]: good } }, [{ [name]: bad }, { [name]: good }, {}], { [name]: 1 }]) {
        const want = interp.validate(d)
        assert.strictEqual(shape(cold.validate(d)), shape(want), JSON.stringify(schema) + ' on ' + JSON.stringify(d))
        assert.strictEqual(new Validator(schema).isValidObject(d), want.valid, JSON.stringify(schema) + ' on ' + JSON.stringify(d))
        asked += 2
      }
    }
  }
}
console.log(`test_declared_names: ${all.size} names declared by the checks of ${Object.keys(FORMATS).length} formats, ${asked} answers agree with the interpreted engine`)
