'use strict';

// How a module written ahead of time hands out its errors in the order the
// runtime does: schema declaration order (sortErrorsBySchemaOrder in
// lib/rejections.js). A module used to return them in the order its collector
// found them, which put `additionalProperties` before `properties` and
// `format` before `pattern`, and behind a reference a definition's `required`
// before its `properties`; the first error of a field could differ from the
// runtime's.
//
// The runtime orders by the ordinal of each error's schema path and breaks
// ties by the path's rank, and comparing ranks alone gives the same order
// (lib/schema-order.js). Two ways to know them in a module:
//
// - Without a reference, the collector writes each error site's ordinal into
//   the error (`_o`, noteOrdinal in lib/js-compiler-errors.js) and no two
//   paths share one, so a stable sort by it is the runtime's order.
// - With one, an error behind a shared definition has its path built when the
//   definition runs and carries no ordinal, and paths through a `$ref` share
//   the ordinal of the `$ref`. The module ranks each path itself with
//   lib/schema-order.js's own functions, embedded as their text so module and
//   runtime rank with one source, over the schema's skeleton: its schema
//   objects with every key, subschemas kept, every other value 0, which ranks
//   every path an error can name exactly as the schema does.
//
// Node only, at build time: it reads the library's own files.
const fs = require('fs');
const path = require('path');

const _files = new Map();
function take(file, names) {
  let src = _files.get(file);
  if (src === undefined) { src = fs.readFileSync(path.join(__dirname, file), 'utf8'); _files.set(file, src); }
  return names.map((n) => {
    const m = new RegExp('^(?:export )?function ' + n + ' ?\\([^]*?^}$', 'm').exec(src);
    if (m === null) throw new Error('aot-order: lib/' + file + ' has no top-level function ' + n);
    return m[0].replace(/^export /, '').replace(/^\s*\/\/.*\n/gm, '');
  }).join('\n');
}

// Keywords whose value is a schema, an array of schemas, or an object of them:
// the only places an error's schema path goes below a schema object.
const ONE = new Set(['additionalProperties', 'additionalItems', 'items', 'contains', 'propertyNames', 'if', 'then', 'else', 'not', 'unevaluatedItems', 'unevaluatedProperties']);
const LIST = new Set(['allOf', 'anyOf', 'oneOf', 'prefixItems', 'items']);
const MAP = new Set(['properties', 'patternProperties', '$defs', 'definitions', 'dependentSchemas', 'dependencies']);

// `$id` is read only where other documents are ranked too.
function skeleton(node, ids) {
  if (node === null || typeof node !== 'object' || Array.isArray(node)) return 0;
  const out = {};
  for (const k of Object.keys(node)) {
    const v = node[k];
    let s = 0;
    if ((k === '$ref' || (ids && k === '$id')) && typeof v === 'string') s = v;
    else if (Array.isArray(v) && LIST.has(k)) s = v.map((x) => skeleton(x, ids));
    else if (MAP.has(k) && v !== null && typeof v === 'object' && !Array.isArray(v)) {
      s = {};
      for (const name of Object.keys(v)) Object.defineProperty(s, name, { value: Array.isArray(v[name]) ? 0 : skeleton(v[name], ids), enumerable: true, writable: true, configurable: true });
    } else if (ONE.has(k) && v !== null && typeof v === 'object') s = skeleton(v, ids);
    Object.defineProperty(out, k, { value: s, enumerable: true, writable: true, configurable: true });
  }
  return out;
}

function hasReference(schemaObj) {
  const text = JSON.stringify(schemaObj);
  return text.includes('"$ref"') || text.includes('"$dynamicRef"') || text.includes('"$recursiveRef"');
}

// Whether the collector should write ordinals into the errors: only where the
// module sorts by them.
function wantsOrdinals(schemaObj) { return !hasReference(schemaObj); }

// The sort, by a key per error, stable as the runtime's insertion sort is, and
// the copies the caller gets, without the ordinal; a collapsed error's branch
// errors are ordered and copied the same way. An error whose place stands
// beside the list (`_k`, lib/module-program.js) was made for this call and
// carries nothing to leave behind: it is handed out as it is. Written without
// indentation, since a module past SCOPE_CHARS (lib/aot-impl.js) takes another
// form.
const ORDER = (key, cmp) => `function _ataOrder(list) {
const n=list.length,out=new Array(n),keys=new Array(n),at=list._k;
let prev=${key === '_o' ? '0' : 'null'};
for(let i=0;i<n;i++){
let e=list[i],k=${key === '_o' ? 'at?at[i]:e._o' : '_ataRank(e.schemaPath)'};
if(!at||e._o!==undefined||e.branchErrors){
const {_o,...c}=e;
e=c;
if(Array.isArray(e.branchErrors))e.branchErrors=_ataOrder(e.branchErrors);
}
${key === '_o' ? "if(typeof k!=='number')k=prev;\n" : ''}prev=k;
let j=i-1;
while(j>=0&&${cmp}){keys[j+1]=keys[j];out[j+1]=out[j];j--}
keys[j+1]=k;
out[j+1]=e;
}
return out;
}
`;

// The registered documents references reach from the schema, by id: the ranks
// of errors behind a reference are read in them. By the last segment of the
// name, which no base changes: one too many costs its text and ranks nothing.
function reached(node, schemaMap, out = new Map()) {
  if (schemaMap) for (const [, ref] of JSON.stringify(node).matchAll(/"\$ref":"([^"#]+)/g)) {
    for (const [id, doc] of schemaMap) if (!out.has(id) && id.split('#')[0].endsWith(ref.split('/').pop())) reached(doc, schemaMap, out.set(id, doc));
  }
  return out;
}

// A value as the literal of its JSON text, safe inside a <script>.
// In the alphabet of lib/schema-text.js, as every value a module's text is
// written with (lib/aot-impl.js).
const jsonLiteral = (value) => require('./schema-text').heldText(JSON.stringify(JSON.stringify(value)).replace(/</g, '\\u003c'));

// Source declaring `_ataOrder(errors)`: the errors sorted as the runtime sorts
// them, without their ordinals.
function orderDecl(schemaObj, schemaMap) {
  if (!hasReference(schemaObj)) return ORDER('_o', 'keys[j] > k');
  const documents = [...reached(schemaObj, schemaMap)].map(([id, doc]) => [id, skeleton(doc, true)]);
  return `const _ataSkeleton = JSON.parse(${jsonLiteral(skeleton(schemaObj, documents.length > 0))});
const _keyIndexCache = new WeakMap();
const _rankCache = new WeakMap();
const _documents = new WeakMap();
const CONFLICT = null;
${documents.length ? `_documents.set(_ataSkeleton, new Map(JSON.parse(${jsonLiteral(documents)})));\n` : ''}${take('schema-order.js', ['keyIndex', 'unescapePointerSegment', 'rankFor', 'computeRank', 'localTarget', ...(documents.length ? ['remoteTarget', 'resolveUri', 'withoutEmptyFragment'] : [])])}
function _ataRank(p) { return rankFor(_ataSkeleton, p); }
function _ataAfter(a, b) {
  if (a === null || b === null) return false;
  const m = Math.min(a.length, b.length);
  for (let i = 0; i < m; i++) if (a[i] !== b[i]) return a[i] > b[i];
  return a.length > b.length;
}
${ORDER('rank', '_ataAfter(keys[j], k)')}`;
}

module.exports = { jsonLiteral, reached, orderDecl, wantsOrdinals, take };
