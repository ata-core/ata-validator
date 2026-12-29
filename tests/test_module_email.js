'use strict'

// The email check of a standalone module (lib/module-email.js) accepts what the
// generated check of the runtime accepts (emailSource), on addresses put
// together from the parts the rule tells apart: quoted local parts, address
// literals, label and length limits, characters past ASCII.

const assert = require('node:assert')
const { EMAIL_HELPER } = require('../lib/module-email.js')
const { emailSource } = require('../lib/formats-source.js')

let want, got
try {
  want = new Function('s', emailSource('s', true) + 'return true')
  got = new Function(EMAIL_HELPER + ';return _em')()
} catch (e) { if (!(e instanceof EvalError) && !/disallowed|unsafe-eval|blocked/i.test(e.message)) throw e; console.log('skip: code generation is blocked'); process.exit(0) }

let seed = 7
const R = (n) => { seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff; return (seed >> 8) % n }
const P = (a) => a[R(a.length)]
const L=['a','ab.c','.a','a.','a..b','"a"','""','"a@b"','"a\\"b"','"a\\"','"\u007f"','"a\n"','a b','ü','x'.repeat(63),'x'.repeat(64),'x'.repeat(65),'"'+'x'.repeat(62)+'"','"'+'x'.repeat(63)+'"','a+b_c-d','-','`{|}~','"','"\\','a"b"','a\n','(', '"]"','"[\\\\]"']
const G=['1','abcd','12345','g','','0','FfFf','1.2.3.4','255.255.255.255','256.1.1.1','01.2.3.4','1.2.3','1.2.3.4.5','::',':']
const oct=['0','1','9','10','99','100','199','200','249','250','255','256','00','01','','a','1000']
const dom=()=>{const t=R(6);if(t===0){let n=R(10),s='';for(let i=0;i<n;i++)s+=(i?P([':',':',':',':',':','::','.']):P(['','','::',':']))+P(['1','ab','FFFF','0',R(9)?'1':P(G)]);if(!R(3))s+=P([':','::','.'])+Array.from({length:3+R(3)},()=>P(oct)).join('.');if(!R(4))s+=P(['::',':',''])
 return '['+P(['IPv6:','ipv6:','IPV6:','IPv6','v6:',''])+s+P([']',']',']',']',']x',''])}
 if(t===1)return '['+[P(oct),P(oct),P(oct),P(oct),P(oct)].slice(0,3+R(3)).join('.')+P(['','','.','\n'])+']'
 let n=1+R(4),s='';for(let i=0;i<n;i++)s+=(i?P(['.','.','.','..']):'')+P(['a','b1','-a','a-','a-b','a--b','x'.repeat(63),'x'.repeat(64),'x'.repeat(62)+'-','_','','ü','A9','xn--a','a b','1']);if(!R(15))s=Array(R(3)+3).fill('y'.repeat(60+R(4))).join('.')+'.'+'z'.repeat(R(12));return s+(R(20)?'':P(['\n','.','@','-']))}

let accepted = 0
const N = 300000
const same = (s) => { const w = want(s); if (w) accepted++; assert.strictEqual(got(s), w, JSON.stringify(s)) }
for (let i = 0; i < N; i++) same((R(12) ? P(L) : P(L) + P(['.', '']) + P(L)) + (R(40) ? '@' : P(['', '@@'])) + dom())
// Every character in each place a rule reads one.
for (let c = 0; c < 0x250; c++) {
  const x = String.fromCharCode(c)
  for (const s of [`${x}@a.b`, `a${x}b@a.b`, `"${x}"@a.b`, `"\\${x}"@a.b`, `a@${x}`, `a@b${x}c`, `a@b.c${x}`, `a@[${x}1.2.3.4]`, `a@[IPv6:${x}::]`]) same(s)
}
for (let n = 1; n < 330; n++) for (const s of ['a'.repeat(n) + '@b', 'a@' + 'b'.repeat(n), 'a@' + 'b.'.repeat(n) + 'c', '"' + 'a'.repeat(n) + '"@b', 'a'.repeat(64) + '@' + 'b.'.repeat(n >> 1) + 'c']) same(s)
assert.ok(accepted > 15000, `only ${accepted} accepted`)
console.log(`ok: the module's email check agrees on ${N} addresses, ${accepted} accepted`)
