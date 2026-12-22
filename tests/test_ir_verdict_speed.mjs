// A verdict the IR writes for speed stays near one written by hand for the same
// schema. Every answer of the form that asked hasOwnProperty for each name was
// right, every test passed, and a seven-property object took 62.8 ns where it
// had taken 3.8. The bound is a ratio to a function timed beside it in the same
// process, best of several rounds, so a slow or busy machine moves both. It is
// wide: that form reads about ten times the form held here.
import assert from 'node:assert'
import * as kernels from '../lib/kernels/index.mjs'
import { specialize } from '../lib/ir/emit.mjs'

if (typeof Bun !== 'undefined') { console.log('skipped: the bound was measured on V8'); process.exit(0) }
const P = (o) => ({ type: 'object', properties: o, required: Object.keys(o) })
const S = { type: 'string' }; const N = { type: 'number' }; const B = { type: 'boolean' }
const schema = P({ number: N, negNumber: N, maxNumber: N, string: S, longString: S, boolean: B, deeplyNested: P({ foo: S, num: N, bool: B }) })
const load = (src) => new Function('K', src.replace(/^import \{([^}]*)\} from .*$/m, 'const {$1}=K').replace(/^export\{(\w+) as isValid\}/m, 'return $1').replace(/^export function isValid/m, 'return function isValid'))(kernels)
const written = load(specialize(schema, { only: 'isValid', richErrors: false }))
// The same question by hand: the prototype once, each name after its read.
const byHand = new Function(`const O=Object.prototype,H=O.hasOwnProperty
const obj=(d)=>typeof d==='object'&&d!==null&&!Array.isArray(d)
return (d)=>{let x
if(!obj(d))return false
const p=(d.number,Object.getPrototypeOf(d)===O)
${['number', 'negNumber', 'maxNumber'].map((k) => `x=d.${k};if(!(p&&!('${k}'in O)||H.call(d,'${k}'))||!Number.isFinite(x))return false`).join('\n')}
${['string', 'longString'].map((k) => `x=d.${k};if(!(p&&!('${k}'in O)||H.call(d,'${k}'))||typeof x!=='string')return false`).join('\n')}
x=d.boolean;if(!(p&&!('boolean'in O)||H.call(d,'boolean'))||typeof x!=='boolean')return false
const e=d.deeplyNested;if(!(p&&!('deeplyNested'in O)||H.call(d,'deeplyNested'))||!obj(e))return false
const q=(e.foo,Object.getPrototypeOf(e)===O)
x=e.foo;if(!(q&&!('foo'in O)||H.call(e,'foo'))||typeof x!=='string')return false
x=e.num;if(!(q&&!('num'in O)||H.call(e,'num'))||!Number.isFinite(x))return false
x=e.bool;return (q&&!('bool'in O)||H.call(e,'bool'))&&typeof x==='boolean'}`)()

const docs = Array.from({ length: 32 }, (_, i) => ({ number: i, negNumber: -1, maxNumber: 1e300, string: 's' + i, longString: 'long', boolean: true, deeplyNested: { foo: 'bar', num: 1, bool: false } }))
const time = (f, n) => { let ok = 0; const t = process.hrtime.bigint(); for (let i = 0; i < n; i++) if (f(docs[i & 31])) ok++; const ns = Number(process.hrtime.bigint() - t) / n; assert.strictEqual(ok, n); return ns }
const best = [Infinity, Infinity]
for (let round = 0; round < 14; round++) [written, byHand].forEach((f, i) => { const ns = time(f, 200000); if (round > 3) best[i] = Math.min(best[i], ns) })
const MOST = 4
assert.ok(best[0] <= MOST * best[1], `the written verdict took ${best[0].toFixed(1)} ns and one by hand ${best[1].toFixed(1)}, over ${MOST} times`)
console.log(`ok: the written verdict ${best[0].toFixed(1)} ns, by hand ${best[1].toFixed(1)}, bound ${MOST} times`)
