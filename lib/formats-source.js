'use strict';

// The source emitters for the formats: each returns JavaScript source that
// checks a string in place, which the code generator inlines into the
// function it builds. Split from lib/formats.js, which keeps the runtime
// checks the interpreted engine calls, so a bundle without the code generator
// (ata-validator/lite) does not carry them.

// The three patterns below are read from lib/formats.js when a source that
// needs one is written, not when this file loads: a compile with no uri,
// uri-template or duration format then does not load formats.js at all.
const _formats = () => require('./formats');

function idnEmailSource (v, isStr) { return guard(v, isStr, `if(!(${v}.length<1e5&&/${_formats().IDN_EMAIL}/u.test(${v})))return false`); }

// Source twin of noReserved, same two tiers. `from` is an expression for the
// first index the loop reads; the variable names stay clear of the ones the
// other format emitters use.
function noReservedSource (v, from) {
  return `if(/[^\\u0021-\\u007e]/.test(${v})){` +
    `for(let _ri=${from};_ri<${v}.length;_ri++){const _rc=${v}.charCodeAt(_ri);` +
    'if(_rc>32&&_rc<127)continue;' +
    'if(_rc<=32||_rc===127)return false;' +
    'if(_rc===160||_rc===5760||(_rc>=8192&&_rc<=8202)||_rc===8232||' +
    '_rc===8233||_rc===8239||_rc===8287||_rc===12288||_rc===65279)return false}}';
}

// Source twins. `v` is the expression holding the string; when `isStr` is
// false the check is wrapped in a typeof guard, matching FORMAT_CODEGEN's
// convention. Each returns a statement that `return false`s on mismatch.
function guard (v, isStr, body) { return isStr ? `{${body}}` : `if(typeof ${v}==='string'){${body}}`; }

// A date is ten characters at known places, so the eight digits are read
// once and tested together: each is a digit when neither it nor nine minus it
// is negative, and the sign of all sixteen ored is one test. The loop this
// replaces branched on every character (19.5 to 11 ns for a date). The year
// is only built for 29 February.
function dateSource (v, isStr) {
  // Named apart from the generators' own locals (`_e` is their error list).
  const c = (i) => `${v}.charCodeAt(${i})-48`;
  return guard(v, isStr, `if(${v}.length!==10)return false;` +
    `const _q0=${c(0)},_q1=${c(1)},_q2=${c(2)},_q3=${c(3)},_q4=${c(5)},_q5=${c(6)},_q6=${c(8)},_q7=${c(9)};` +
    'if((_q0|_q1|_q2|_q3|_q4|_q5|_q6|_q7|(9-_q0)|(9-_q1)|(9-_q2)|(9-_q3)|(9-_q4)|(9-_q5)|(9-_q6)|(9-_q7))<0)return false;' +
    `if(${v}.charCodeAt(4)!==45||${v}.charCodeAt(7)!==45)return false;` +
    'const _qm=_q4*10+_q5,_qd=_q6*10+_q7;if(_qm<1||_qm>12||_qd<1)return false;' +
    'if(_qd>(_qm===2?28:(_qm===4||_qm===6||_qm===9||_qm===11)?30:31)){if(_qm!==2||_qd!==29)return false;' +
    'const _qy=_q0*1000+_q1*100+_q2*10+_q3;if((_qy&3)!==0||(_qy%100===0&&_qy%400!==0))return false}');
}

// The same date as the generators hoist it: a two-digit read (pairHelperSource,
// the shape of pair() in lib/formats.js) called four times, the separators in
// one test, every range in one sign test, and the day past 28 tested only
// when it is. 8.6 ns against 14.0 for dateSource on distinct dates (Node 24).
// `30|m^m>>3` is the length of month m other than February: 31 for January to
// July when m is odd, and from August when m is even.
const pairHelperSource = (name) =>
  `function ${name}(_s,_i){const _a=_s.charCodeAt(_i)-48,_b=_s.charCodeAt(_i+1)-48;return(_a|_b|9-_a|9-_b)<0?-1:_a*10+_b}`
function datePairSource (v, isStr, pr) {
  return guard(v, isStr, `if(${v}.length!==10||(${v}.charCodeAt(4)^45|${v}.charCodeAt(7)^45)!==0)return false;` +
    `const _qc=${pr}(${v},0),_qy=${pr}(${v},2),_qm=${pr}(${v},5),_qd=${pr}(${v},8);` +
    'if((_qc|_qy|_qm-1|12-_qm|_qd-1)<0)return false;' +
    'if(_qd>28&&_qd>(_qm===2?28:30|_qm^_qm>>3)&&(_qm!==2||_qd!==29||(_qy&3)!==0||_qy===0&&(_qc&3)!==0))return false');
}

// `pair`: the schema also has a converter's date-time pattern (datePair in
// lib/js-compiler.js), which adds to this check an upper-case T at 10, an
// upper-case Z as the zone and no second 60. Asked last, on the locals the
// check has read: past it, `_tz` is the last character when it is a Z.
function dateTimeSource (v, isStr, _ctx, pair) {
  return guard(v, isStr, `const _n=${v}.length;if(_n<20)return false;` +
    `if(${v}.charCodeAt(4)!==45||${v}.charCodeAt(7)!==45)return false;` +
    `const _sep=${v}.charCodeAt(10);if(_sep!==84&&_sep!==116)return false;` +
    `if(${v}.charCodeAt(13)!==58||${v}.charCodeAt(16)!==58)return false;` +
    `const _y0=${v}.charCodeAt(0)-48,_y1=${v}.charCodeAt(1)-48,_y2=${v}.charCodeAt(2)-48,_y3=${v}.charCodeAt(3)-48;` +
    'if((_y0>>>0)>9||(_y1>>>0)>9||(_y2>>>0)>9||(_y3>>>0)>9)return false;' +
    'const _y=_y0*1000+_y1*100+_y2*10+_y3;' +
    `const _mo0=${v}.charCodeAt(5)-48,_mo1=${v}.charCodeAt(6)-48;` +
    'if((_mo0>>>0)>9||(_mo1>>>0)>9)return false;const _mo=_mo0*10+_mo1;if(_mo<1||_mo>12)return false;' +
    `const _dm=_mo===2?(((_y%4===0&&_y%100!==0)||_y%400===0)?29:28):(_mo===4||_mo===6||_mo===9||_mo===11?30:31);` +
    `const _d0=${v}.charCodeAt(8)-48,_d1=${v}.charCodeAt(9)-48;` +
    'if((_d0>>>0)>9||(_d1>>>0)>9)return false;const _d=_d0*10+_d1;if(_d<1||_d>_dm)return false;' +
    `const _h0=${v}.charCodeAt(11)-48,_h1=${v}.charCodeAt(12)-48;` +
    'if((_h0>>>0)>9||(_h1>>>0)>9||_h0*10+_h1>23)return false;' +
    `const _mi0=${v}.charCodeAt(14)-48,_mi1=${v}.charCodeAt(15)-48;` +
    'if((_mi0>>>0)>5||(_mi1>>>0)>9)return false;' +
    `const _se0=${v}.charCodeAt(17)-48,_se1=${v}.charCodeAt(18)-48;` +
    'if((_se0>>>0)>6||(_se1>>>0)>9||_se0*10+_se1>60)return false;' +
    `let _i2=19;if(${v}.charCodeAt(19)===46){_i2=20;const _st=_i2;while(_i2<_n){const _c2=${v}.charCodeAt(_i2);if(_c2<48||_c2>57)break;_i2++}if(_i2===_st)return false}` +
    `const _tz=${v}.charCodeAt(_i2);let _dtoff=0;` +
    `if(_tz===90||_tz===122){if(_i2!==_n-1)return false}` +
    `else{if(_tz!==43&&_tz!==45)return false;if(_n-_i2!==6)return false;` +
    `const _oh=${v}.charCodeAt(_i2+1),_oh2=${v}.charCodeAt(_i2+2),_om=${v}.charCodeAt(_i2+4),_om2=${v}.charCodeAt(_i2+5);` +
    `if(_oh<48||_oh>57||_oh2<48||_oh2>57||_om<48||_om>57||_om2<48||_om2>57)return false;` +
    `if(${v}.charCodeAt(_i2+3)!==58)return false;` +
    `const _ohv=(_oh-48)*10+(_oh2-48),_omv=(_om-48)*10+(_om2-48);` +
    `if(_ohv>23||_omv>59)return false;` +
    `_dtoff=(_tz===43?1:-1)*(_ohv*60+_omv)}` +
    `if(_se0*10+_se1===60){` +
    `const _dtu=(((_h0*10+_h1)*60+(_mi0*10+_mi1)-_dtoff)%1440+1440)%1440;` +
    `if(_dtu!==1439)return false}` +
    (pair ? 'if(_sep!==84||_tz!==90||_se0>5)return false' : ''));
}

// The scan, over a range of the string given as source expressions. The email
// check reads its domain half through this, without slicing it out, which was an
// allocation on every call.
//
// A separate function rather than optional parameters on hostnameSource: the code
// generator calls every entry of its format table as `fn(v, isStr, ctx)`, so a
// third parameter here would silently receive a context object and emit
// `_st=[object Object]`. That declines the whole compile, which is how it was
// found.
// Membership in a set of ASCII characters as one shift: the 32-bit word for
// c's quarter of the range is picked by comparison and `>>>` reads bit c&31.
// Four numbers rather than a 128-entry table, so a module carries a few bytes,
// and one test per character where a chain of comparisons ran up to twelve.
// tests/test_format_char_masks.js checks every code point against the rule.
const maskSource = (v, w) => `((${v}<64?${v}<32?${w[0]}:${w[1]}:${v}<96?${w[2]}:${v}<128?${w[3]}:0)>>>${v}&1)`;
// A hostname label character: a letter, a digit or the hyphen.
const HOST_CHAR_WORDS = [0, 67051520, 134217726, 134217726];
const HOST_CHAR_SRC = (v) => maskSource(v, HOST_CHAR_WORDS);

function hostnameRangeSource (v, st, en) {
  // An empty name never counts a label, so the `_ll===0` test at the end
  // refuses it without a length test of its own.
  return `if(${en}-(${st})>253)return false;let _ll=0,_pv=46;` +
    `for(let _i=${st};_i<${en};_i++){const _c=${v}.charCodeAt(_i);` +
    `if(_c===46){if(_ll===0||_pv===45)return false;_ll=0}` +
    `else if(!${HOST_CHAR_SRC('_c')}||_c===45&&_pv===46||++_ll>63)return false;_pv=_c}` +
    `if(_ll===0||_pv===45)return false`;
}

function hostnameSource (v, isStr) {
  return guard(v, isStr, hostnameRangeSource(v, '0', `${v}.length`));
}

// The `hostname` format as the generated code checks it: the scan above with
// labels that have hyphens in their third and fourth places noted, and those
// names held to IDNA2008 by `idna`, an expression for the object
// idnaHelperSource builds (lib/formats.js hostname). The email check's domain
// keeps the plain scan.
function hostnameIdnaSource (v, isStr, idna) {
  // The flag is set inside the hyphen test alone, so a character that is not
  // a hyphen runs the scan's code unchanged: a test of its own on every
  // character, or one on every dot, cost a name of 15 to 48 characters 8 and
  // 15% (and `indexOf('--')` after the scan 40%).
  return guard(v, isStr, `if(${v}.length>253)return false;let _ll=0,_pv=46,_xn=0;` +
    `for(let _i=0;_i<${v}.length;_i++){const _c=${v}.charCodeAt(_i);` +
    `if(_c===46){if(_ll===0||_pv===45)return false;_ll=0}` +
    `else if(!${HOST_CHAR_SRC('_c')}||_c===45&&(_pv===46||_pv===45&&_ll===3&&(_xn=1)===0)||++_ll>63)return false;_pv=_c}` +
    `if(_ll===0||_pv===45||_xn===1&&!${idna}.hostnameLabels(${v}))return false`);
}

// `idn-hostname`, through the same object.
function idnHostnameSource (v, isStr, idna) {
  return guard(v, isStr, `if(!${idna}.idnHostname(${v}))return false`);
}

// The IDNA2008 checks as a function declaration that builds them on its
// first call, `<name>()`, from the one function in lib/idna.js, for a module
// that imports nothing. Hoisted by the code generator: their `return false`s
// must not sit in a format's own code, which the error generators rewrite
// statement by statement. A declaration rather than `const <name>=...`: the
// format kernels (scripts/gen-kernels-formats.js) keep a function as it is
// and turn any other helper into one, which read an object as a function.
let _idnaSrc = null;
function idnaFactorySource () {
  if (_idnaSrc === null) _idnaSrc = require('./idna').__ataIdna.toString().replace(/\n\s*\/\/[^\n]*/g, '').replace(/\n\s*/g, '\n');
  return _idnaSrc;
}
function idnaHelperSource (name) {
  return `function ${name}(){return ${name}.o||(${name}.o=(${idnaFactorySource()})())}`;
}

// The hoisted form: one table built once per compiled function (1 for a hex
// digit), the four hyphens compared, and the thirty-two digits read at their
// places and anded into one test, with no loop and no branch per character
// (a character past the table reads undefined, which ands to 0). On the ids
// of the order body: 85 ns for the per-run loops below, 35 for a loop over
// two tables, 25 for this.
const UUID_HEX_AT = [0, 1, 2, 3, 4, 5, 6, 7, 9, 10, 11, 12, 14, 15, 16, 17, 19, 20, 21, 22, 24, 25, 26, 27, 28, 29, 30, 31, 32, 33, 34, 35];
// The expression of the url check with an arm of its own for a host that begins
// with "www.", which V8 tells from another in one comparison of four characters.
// It takes nothing the arms after it do not: lib/formats.js, which web pages
// load, goes without its 40 bytes. tests/test_url_format.js holds the two to
// each other.
const urlFast = () => {
  const s = _formats().URL_FAST.source, head = '^https?:\\/\\/(?:', end = '(?:[/?#]|$|:\\d{1,4}(?:[/?#]|$))'
  if (!s.startsWith(head)) throw new Error('formats-source: URL_FAST no longer begins as before')
  return '^http(?:s:\\/\\/|:\\/\\/)(?:www\\.[a-z]+(?:\\.[a-z]+(?:\\/|\\.[a-z]+\\/|' + end + ')|(?:\\d[.a-z\\d]*)?(?:-[.a-z\\d]+)*\\.[a-z]+(?::\\d{1,4})?(?:[/?#]|$))|' + s.slice(head.length)
}
// The url check (lib/formats.js url) as a function to hoist under `name`.
const urlHelperSource = (name) =>
  'const ' + name + 'p=/' + urlFast() + '/;' +
  'function ' + name + '(_s){if(' + name + 'p.test(_s))return true;if(!_s.includes(":"))return false;' +
  'if(URL.canParse&&URL.canParse(_s))return true;try{return !!new URL(_s)}catch{return false}}'
const uuidHelperSource = (name) =>
  `const ${name}H=new Uint8Array(128);` +
  `for(let _i=48;_i<58;_i++)${name}H[_i]=1;for(let _i=97;_i<103;_i++)${name}H[_i]=1;for(let _i=65;_i<71;_i++)${name}H[_i]=1;` +
  `function ${name}(_s){if(_s.length!==36)return false;` +
  'if(_s.charCodeAt(8)!==45||_s.charCodeAt(13)!==45||_s.charCodeAt(18)!==45||_s.charCodeAt(23)!==45)return false;' +
  `return(${UUID_HEX_AT.map((i) => `${name}H[_s.charCodeAt(${i})]`).join('&')})===1}`

// The same check for a function compiled and run on V8, which matches an
// expression with every repeat written out faster than it reads thirty-two
// characters one by one: 23 ns against 29 on an accepted id, 10 against 29 on
// one with a wrong digit (Node 24). JavaScriptCore is the other way round (16
// against 11), and a written module may run on either, so both keep the table.
// Under the names of the table form, whose place it takes.
const uuidExpressionSource = (name) =>
  `const ${name}H=/^${[8, 4, 4, 4, 12].map((n) => '[0-9A-Fa-f]'.repeat(n)).join('-')}$/;` +
  `function ${name}(_s){return _s.length===36&&${name}H.test(_s)}`

// The inline form, for a caller with no function to hoist into.
function uuidSource (v, isStr) {
  const run = (from, to) => `for(let _ui=${from};_ui<${to};_ui++){const _uc=${v}.charCodeAt(_ui);` +
    'if(!((_uc-48>>>0)<10||((_uc|32)-97>>>0)<6))return false}';
  return guard(v, isStr, `if(${v}.length!==36)return false;` +
    `if(${v}.charCodeAt(8)!==45||${v}.charCodeAt(13)!==45||` +
    `${v}.charCodeAt(18)!==45||${v}.charCodeAt(23)!==45)return false;` +
    run(0, 8) + run(9, 13) + run(14, 18) + run(19, 23) + run(24, 36));
}

function timeSource (v, isStr) {
  return guard(v, isStr, `const _n=${v}.length;if(_n<8)return false;` +
    `const _h1=${v}.charCodeAt(0)-48,_h2=${v}.charCodeAt(1)-48;` +
    'if((_h1>>>0)>9||(_h2>>>0)>9||_h1*10+_h2>23)return false;' +
    `if(${v}.charCodeAt(2)!==58||${v}.charCodeAt(5)!==58)return false;` +
    `const _m1=${v}.charCodeAt(3)-48,_m2=${v}.charCodeAt(4)-48;` +
    'if((_m1>>>0)>5||(_m2>>>0)>9)return false;' +
    `const _s1=${v}.charCodeAt(6)-48,_s2=${v}.charCodeAt(7)-48;` +
    'if((_s1>>>0)>6||(_s2>>>0)>9||_s1*10+_s2>60)return false;' +
    `let _ti=8;if(_ti<_n&&${v}.charCodeAt(_ti)===46){_ti++;const _tf=_ti;` +
    `while(_ti<_n){const _tc=${v}.charCodeAt(_ti)-48;if((_tc>>>0)>9)break;_ti++}` +
    'if(_ti===_tf)return false}' +
    'if(_ti===_n)return false;' +
    `const _tz=${v}.charCodeAt(_ti);let _off=0;` +
    'if(_tz===90||_tz===122){if(_ti!==_n-1)return false}' +
    'else{if(_tz!==43&&_tz!==45)return false;' +
    `if(_n-_ti!==6||${v}.charCodeAt(_ti+3)!==58)return false;` +
    `if((${v}.charCodeAt(_ti+1)-48>>>0)>9||(${v}.charCodeAt(_ti+2)-48>>>0)>9||` +
    `(${v}.charCodeAt(_ti+4)-48>>>0)>9||(${v}.charCodeAt(_ti+5)-48>>>0)>9)return false;` +
    `const _oh=(${v}.charCodeAt(_ti+1)-48)*10+(${v}.charCodeAt(_ti+2)-48),` +
    `_om=(${v}.charCodeAt(_ti+4)-48)*10+(${v}.charCodeAt(_ti+5)-48);` +
    'if(_oh>23||_om>59)return false;' +
    '_off=(_tz===43?1:-1)*(_oh*60+_om)}' +
    'if(_s1*10+_s2===60){' +
    'const _u=(((_h1*10+_h2)*60+(_m1*10+_m2)-_off)%1440+1440)%1440;' +
    'if(_u!==1439)return false}');
}

// The URI family: the walk in lib/uri-core.js, emitted as its factory's source
// and built once per compiled function (uriHelperSource, hoisted under `name`),
// so a standalone module carries the same walk the interpreted engine runs.
// tests/test_uri_helper_parity.js holds the two to one answer over a corpus
// built from the walk's own boundaries. `uri` keeps the regex for the common
// shape in front of the walk; the others go straight to it with their mode.
// The walk takes the IPv6 check for a bracketed host as its argument, and
// here that is ipv6Source as a function, so the module carries one copy.
// The factory's text with the spaces around punctuation taken out, about
// 40% shorter, since it lands in every generated function and standalone
// module that checks a URI. No string literal inside holds a space, and every
// statement ends in a semicolon or a brace, so the joins are safe;
// tests/test_uri_helper_parity.js runs this text against the function.
let _uriSrc = null
const uriWalkText = () => _uriSrc !== null ? _uriSrc : (_uriSrc = require('./uri-core').__ataUri.toString().replace(/\s*([=,(){};<>+\-&|?:!])\s*/g, '$1'))
const uriWalkSource = () => `(${uriWalkText()})(function(_s){${ipv6Source('_s', true)}return true})`
// `_uri(s)` is the uri check, `_urif(s, mode)` the other three (the
// expression in front for an iri), `_uriw(s, mode)` the walk alone.
const uriHelperTail = (name) =>
  'function ' + name + '(_s){if(_ufa.test(_s))return true;return ' + name + 'w(_s,1)}' +
  'function ' + name + 'f(_s,_m){if((_m&1)===1&&_ufa.test(_s))return true;return ' + name + 'w(_s,_m)}'
const uriHelperSource = (name) =>
  'const _ufa=/' + _formats().URI_FAST.source + '/;const ' + name + 'w=' + uriWalkSource() + ';' + uriHelperTail(name)
// The same helper for a compact module, which imports the walk from the
// error runtime it already loads (`uriWalk as _ataUriWalk`) instead of
// carrying the factory's text: forty SchemaStore schemas built that way
// carried forty copies.
const uriHelperCompactSource = (name) =>
  'const _ufa=/' + _formats().URI_FAST.source + '/;const ' + name + 'w=_ataUriWalk;' + uriHelperTail(name)
// The inline forms, for a caller with no function to hoist into: the walk is
// built in place, which costs a factory per call, so the generators hoist.
function uriSource (v, isStr) { return guard(v, isStr, `if(!/${_formats().URI_FAST.source}/.test(${v})&&!${uriWalkSource()}(${v},1))return false`) }
function uriReferenceSource (v, isStr) { return guard(v, isStr, `if(!${uriWalkSource()}(${v},0))return false`) }
function iriSource (v, isStr) { return guard(v, isStr, `if(!/${_formats().URI_FAST.source}/.test(${v})&&!${uriWalkSource()}(${v},3))return false`) }
function iriReferenceSource (v, isStr) { return guard(v, isStr, `if(!${uriWalkSource()}(${v},2))return false`) }

function ipv6Source (v, isStr) {
  return guard(v, isStr, `const _n=${v}.length;if(_n<2||_n>45)return false;let _end=_n,_g=0;` +
    `const _dot=${v}.indexOf('.');` +
    `if(_dot!==-1){const _lc=${v}.lastIndexOf(':',_dot);if(_lc===-1)return false;` +
    `{const _f=_lc+1,_t=_n,_ln=_t-_f;if(_ln<7||_ln>15)return false;let _o=0,_val=0,_dg=0;` +
    `for(let _i=_f;_i<=_t;_i++){const _c=_i<_t?${v}.charCodeAt(_i):46;` +
    `if(_c===46){if(_dg===0||_val>255)return false;_o++;_val=0;_dg=0;if(_o>4)return false}` +
    `else if(_c>=48&&_c<=57){if(_dg===1&&_val===0)return false;_val=_val*10+(_c-48);_dg++;if(_dg>3)return false}` +
    `else return false}if(_o!==4)return false}` +
    `_end=_lc+1;_g=2}` +
    `let _cp=false,_dg2=0,_i2=0;` +
    `if(${v}.charCodeAt(0)===58&&${v}.charCodeAt(1)!==58)return false;` +
    `while(_i2<_end){const _c2=${v}.charCodeAt(_i2);` +
    `if(_c2===58){if(_dg2>0){_g++;_dg2=0}` +
    `if(_i2+1<_n&&${v}.charCodeAt(_i2+1)===58){if(_cp)return false;_cp=true;_i2+=2;if(_i2<_n&&${v}.charCodeAt(_i2)===58)return false;continue}` +
    `_i2++;if(_i2===_end&&_end===_n)return false;continue}` +
    `if((_c2>=48&&_c2<=57)||(_c2>=97&&_c2<=102)||(_c2>=65&&_c2<=70)){if(++_dg2>4)return false;_i2++;continue}` +
    `return false}` +
    `if(_dg2>0)_g++;if(_g>8)return false;if(_cp){if(_g>=8)return false}else if(_g!==8)return false`);
}

// `_e` is the error list of the functions this is written into, so no name here.
// Four numbers without a leading zero, read as they come: 10.3 ns an address on
// Node 24 where the expression of lib/formats.js takes 14.9, 8.7 and 14.6 on Bun.
function ipv4Source (v, isStr) {
  return guard(v, isStr, `const _n=${v}.length;if(_n<7||_n>15)return false;let _i=0;` +
    `for(let _o=0;_o<4;_o++){let _c=${v}.charCodeAt(_i++)-48;if(_c>>>0>9)return false;` +
    `if(_i<_n){let _dg=${v}.charCodeAt(_i)-48;if(_dg>=0&&_dg<10){if(_c===0)return false;_c=_c*10+_dg;_i++;` +
    `if(_i<_n){_dg=${v}.charCodeAt(_i)-48;if(_dg>=0&&_dg<10){_c=_c*10+_dg;_i++;if(_c>255)return false}}}}` +
    `if(_o<3&&(_i>=_n||${v}.charCodeAt(_i++)!==46))return false}if(_i!==_n)return false`);
}
function jsonPointerSource(v, isStr) {
  const body = `{let _ok=${v}==='';if(!_ok&&${v}.charCodeAt(0)===47){_ok=true;for(let _i=0;_i<${v}.length;_i++){if(${v}.charCodeAt(_i)!==126)continue;const _n=${v}.charCodeAt(_i+1);if(_n!==48&&_n!==49){_ok=false;break}}}if(!_ok)return false}`;
  return isStr ? body : `if(typeof ${v}==='string')${body}`;
}
function relativeJsonPointerSource(v, isStr) {
  const body = `{let _i=0;while(_i<${v}.length){const _c=${v}.charCodeAt(_i);if(_c<48||_c>57)break;_i++}let _ok=_i>0&&!(_i>1&&${v}.charCodeAt(0)===48);if(_ok){const _r=${v}.slice(_i);if(_r!=='#'){_ok=_r==='';if(!_ok&&_r.charCodeAt(0)===47){_ok=true;for(let _j=0;_j<_r.length;_j++){if(_r.charCodeAt(_j)!==126)continue;const _n=_r.charCodeAt(_j+1);if(_n!==48&&_n!==49){_ok=false;break}}}}}if(!_ok)return false}`;
  return isStr ? body : `if(typeof ${v}==='string')${body}`;
}
function uriTemplateSource (v, isStr) {
  const hex = (at) => `(_h=${v}.charCodeAt(_i+${at}))>=48&&_h<=57||_h>=97&&_h<=102||_h>=65&&_h<=70`;
  // `_ute`, not `_e`: this source is spliced into a generated function whose
  // error accumulator is `_e`, and a `const _e` here shadowed it, so
  // `(_e||(_e=[])).push(...)` ran against a number and threw. The verdict was
  // right, so the suite never saw it; only a caller reading `.errors` did.
  return guard(v, isStr, `for(let _i=0,_h;_i<${v}.length;_i++){const _c=${v}.charCodeAt(_i);if(_c>96&&_c<123)continue;` +
    `if(_c===37){if(!(${hex(1)}))return false;if(!(${hex(2)}))return false;_i+=2}` +
    `else if(_c===123){const _ute=${v}.indexOf('}',_i+1);if(_ute<0)return false;if(!${_formats().URI_TEMPLATE_EXPR}.test(${v}.slice(_i+1,_ute)))return false;_i=_ute}` +
    'else if(_c<33||_c===34||_c===60||_c===62||(_c>91&&_c<128&&_c!==93&&_c!==95&&_c!==126))return false}');
}

// --- RFC 5321 mailbox -------------------------------------------------------
// Local part is either a quoted string or dot-separated atoms, so a leading,
// trailing or doubled dot is not a mailbox. Domain is a hostname or a bracketed
// address literal.
// Local-part characters: alphanumerics, the RFC 5322 atext punctuation, and
// the dot that separates atoms, as a mask (maskSource above): every printable
// character except the twelve that are neither atext nor the dot. It replaced a
// chain of twelve comparisons, which was more bytes in every module that checks
// an email and up to twelve tests per character. Checked against the allowed-list
// form over every code point from 0 to 65536 in tests/test_format_char_masks.js,
// and against the runtime's check by `tests/test_format_engine_parity.js`.
const EMAIL_LOCAL_WORDS = [0, 2751458554, 3355443198, 2147483647];
const EMAIL_LOCAL_SRC = (v) => maskSource(v, EMAIL_LOCAL_WORDS);
// Emitted rather than bound as a closure: a standalone module embeds format
// functions by their source text, so anything reaching a free variable would
// not survive the trip. The domain half reuses hostnameSource, which keeps
// one hostname implementation for both halves of this file.
// The check of an email address literal's inside (`_in`, between the
// brackets). Where code is written for a module, by expression
// (lib/email-literal.js), which is a fraction of the bytes of the parsers. A
// browser build maps that module to nothing: its generator writes code for the
// page alone, so it uses the parsers it carries anyway and the expression's
// builder stays out of the page. tests/test_ipv6_expression.js holds both forms
// to the same answers.
const _literalByParsers = () =>
  `if((_in.charCodeAt(0)|32)===105&&(_in.charCodeAt(1)|32)===112&&(_in.charCodeAt(2)|32)===118&&_in.charCodeAt(3)===54&&_in.charCodeAt(4)===58){const _i6=_in.slice(5);${ipv6Source('_i6', true)}}` +
  `else{${ipv4Source('_in', true)}}`;
const _emailLiteral = () => {
  const byExpression = require('./email-literal');
  return typeof byExpression === 'function' ? byExpression() : _literalByParsers();
};

function emailSource (v, isStr) {
  const inner =
    // One forward pass, and neither half sliced out. '@' is not a local-part
    // character, so in an unquoted address the first one is the separator and the
    // local part is checked on the way to it. A quoted local part may contain
    // '@' and keeps the backward scan, which is the rare shape.
    // Both shapes share their variables and one bounds test after the local
    // part: an empty local part fails `_at<1`, an empty domain `_at===_n0-1`,
    // and `_pd` holds the character before the '@' (46 when it is a dot, which
    // a quoted part sets aside). This lands in every emitted module that
    // validates an email, so its bytes are counted (tests/test_email_bytes.js).
    `const _n0=${v}.length;let _at=-1,_qi,_qc,_pd=46;` +
    `if(${v}.charCodeAt(0)===34){` +
      `_at=${v}.lastIndexOf('@');if(_at<2||${v}.charCodeAt(_at-1)!==34)return false;` +
      `for(_qi=1;_qi<_at-1;_qi++){_qc=${v}.charCodeAt(_qi);` +
      `if(_qc===92){_qc=${v}.charCodeAt(++_qi);if(_qc<32||_qc>126||_qi>=_at-1)return false}` +
      `else if(_qc<32||_qc>126||_qc===34)return false}_pd=0` +
    `}else for(_qi=0;_qi<_n0;_qi++){_qc=${v}.charCodeAt(_qi);if(_qc===64){_at=_qi;break}` +
      `if(_qc===46?_pd===46:!${EMAIL_LOCAL_SRC('_qc')})return false;_pd=_qc}` +
    `if(_at<1||_at>64||_at===_n0-1||_pd===46)return false;` +
    // An address literal is rare enough to pay for its own slice inside the
    // branch that needs it; the hostname path, which is every real address,
    // reads the domain in place.
    `if(${v}.charCodeAt(_at+1)===91){` +
      `if(${v}.charCodeAt(_n0-1)!==93||_n0-_at<4)return false;` +
      `const _in=${v}.slice(_at+2,-1);` +
      // The literal is rare, and checked by expression rather than by the
      // IPv6 and IPv4 parsers, which made it 72% of this check's source:
      // the same answers (tests/test_ipv6_expression.js), a fraction of the bytes.
      _emailLiteral() +
    `}` +
    `else{${hostnameRangeSource(v, '_at+1', `${v}.length`)}}`;
  return isStr ? `{${inner}}` : `if(typeof ${v}==='string'){${inner}}`;
}
function durationSource (v, isStr) {
  const inner = `if(!${_formats().DURATION_RE.toString()}.test(${v}))return false`;
  return isStr ? inner : `if(typeof ${v}==='string'&&${inner.slice(3)}`;
}
module.exports = { urlFast, uuidExpressionSource, urlHelperSource, pairHelperSource, datePairSource, _literalByParsers, uriHelperSource, uriHelperCompactSource, uriSource, uriReferenceSource, iriSource, iriReferenceSource, idnEmailSource, dateSource, ipv4Source, dateTimeSource, ipv6Source, hostnameSource, hostnameIdnaSource, idnHostnameSource, idnaHelperSource, idnaFactorySource, uuidSource, uuidHelperSource, timeSource, noReservedSource, jsonPointerSource, relativeJsonPointerSource, uriTemplateSource, emailSource, durationSource };
