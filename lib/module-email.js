'use strict'

// The `email` check a standalone module carries. The same addresses as
// emailSource (lib/formats-source.js), in fewer bytes and fewer branches.
//
// An address with no quoted local part and no address literal is read by an
// automaton of six states, five bits each. A character's row holds the next
// state of every state, so a step is one load and one shift, whatever the
// character: q = row >>> q & 31. The states are named by where their bits
// stand in a row:
//
//   0 refused   5 at the start of a local word   10 inside one
//   15 at the start of a label   20 inside one   25 after a hyphen in a label
//
// An address ends in 20. The characters are gathered in `o`, whose value says
// after the loop whether one was past ASCII, where the table was read with the
// low bits alone. Under 64 characters no length limit can be passed.
//
// Quoted local parts and literals are rare: each is checked by expression,
// replaced by plain text of the same meaning, and the address read again.
const to = (row) => Object.entries(row).reduce((n, [from, next]) => n + next * 2 ** from, 0)
const ROWS = {
  alnum: to({ 5: 10, 10: 10, 15: 20, 20: 20, 25: 20 }),
  word: to({ 5: 10, 10: 10 }),
  '-': to({ 5: 10, 10: 10, 20: 25, 25: 25 }),
  '.': to({ 10: 5, 20: 15 }),
  '@': to({ 10: 15 }),
}
const IPV4 = String.raw`((25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(?=\d)|$)){4}$`

const EMAIL_HELPER = String.raw`const _emT=Int32Array.from({length:128},(_,i)=>({45:${ROWS['-']},46:${ROWS['.']},64:${ROWS['@']}})[i]||(/[\dA-Za-z]/.test(_=String.fromCharCode(i))?${ROWS.alnum}:/[!#-'*+/=?^-${'`'}{-~]/.test(_)?${ROWS.word}:0));
function _em(s){const n=s.length;let q=5,o=0,a;if(n>318)return false;for(let i=0;i<n;i++){const c=s.charCodeAt(i);o|=c;q=_emT[c&127]>>>q&31}if(q===20&&o<128)return n<64||(a=s.lastIndexOf("@"))<65&&n-a<255&&!/[^.@]{64}(?!.*@)/.test(s);return(s.charCodeAt(0)===34||s.charCodeAt(n-1)===93)&&_emR(s)}
function _emR(s){const r=s.replace(/^"([ !#-[\]-~]|\\[ -~])*"(?=@)/,(m)=>"x".repeat(m.length)).replace(/@\[(.*)]$/,(m,l)=>_emL(l)?"@x":m);return r!==s&&_em(r)}
function _emL(s){if(!/^ipv6:/i.test(s))return/^${IPV4}/.test(s);const p=s.slice(5).replace(/:${IPV4}/,":1:1").split("::"),g=p.flatMap((x)=>x?x.split(":"):[]);return(p[1]===void 0?g.length===8:p.length===2&&g.length<8)&&g.every((x)=>/^[\da-f]{1,4}$/i.test(x))}`

module.exports = { EMAIL_HELPER }
