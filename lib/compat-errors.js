'use strict';

// Shapes an error list the way the reference validator reports it, for the
// compat entry. Two things differ between what validate() returns and what
// `require('ajv')` users read off `validate.errors`:
//
// Order. The reference does not follow schema declaration order; it runs
// keywords in a fixed order per node (the type check, the type-less
// keywords, then the number, string, array and object groups, each in the
// order in REFERENCE_ORDER), descending into a subschema when it reaches its
// applicator. Consumers that show only the first error see that order.
//
// Wrapper errors. Where a branch or a subschema fails, the reference reports
// the branch's own errors and then one for the keyword that combined them:
// every failing anyOf/oneOf branch, each failing property name under
// propertyNames, each item under contains (allErrors only), and the `if`
// keyword after a failed then/else (allErrors only). validate() reports the
// combining keyword alone. The shaper re-validates the branch or the value
// against the subschema to recover those errors, so nothing here guesses.
//
// With allErrors off the reference stops at the first failing keyword, but
// that keyword's wrapper group is reported whole: the branch errors and the
// anyOf, or the property name's error and the propertyNames. The same
// grouping is applied here after shaping.

const REFERENCE_ORDER = [
  'type',
  '$dynamicAnchor', '$dynamicRef', '$recursiveAnchor', '$recursiveRef', '$comment', 'id', '$ref',
  'nullable', 'const', 'enum', 'not', 'anyOf', 'oneOf', 'allOf', 'if', 'then', 'else',
  'maximum', 'minimum', 'exclusiveMaximum', 'exclusiveMinimum', 'multipleOf',
  'maxLength', 'minLength', 'pattern', 'format',
  'maxItems', 'minItems', 'additionalItems', 'prefixItems', 'items', 'contains', 'uniqueItems', 'maxContains', 'minContains', 'unevaluatedItems',
  'maxProperties', 'minProperties', 'required', 'propertyNames', 'additionalProperties', 'dependencies', 'dependentRequired', 'dependentSchemas', 'properties', 'patternProperties', 'unevaluatedProperties',
  // The reference's `discriminator` option adds the keyword last.
  'discriminator',
];
const REFERENCE_RANK = new Map(REFERENCE_ORDER.map((k, i) => [k, i]));

// Keywords whose next path segment is a user-chosen name or an index rather
// than a keyword.
const NAMED_SEGMENT = new Set(['properties', 'patternProperties', 'dependencies', 'dependentSchemas', 'dependentRequired', '$defs', 'definitions', 'propertyDependencies']);
const INDEXED_SEGMENT = new Set(['allOf', 'anyOf', 'oneOf', 'prefixItems', 'items', 'additionalItems']);

function unescape(seg) {
  return seg.replace(/~1/g, '/').replace(/~0/g, '~');
}

function pointerOf(schemaPath) {
  const hash = schemaPath.indexOf('#');
  return hash >= 0 ? schemaPath.slice(hash + 1) : schemaPath;
}

function segments(pointer) {
  // split-then-slice built two arrays per call, and this is called for every
  // error's pointer and every pointer walk. Dropping everything before the
  // first '/' first builds one. Same answer for every input shape, including
  // a pointer with no slash at all, which the old form turned into [].
  if (pointer === '') return [];
  const i = pointer.indexOf('/');
  if (i < 0) return [];
  return pointer.slice(i + 1).split('/');
}

// Walks a pointer's segments and reports, per position, whether that segment
// is a keyword or a name/index.
function classify(segs) {
  const kinds = new Array(segs.length);
  let skip = false;
  for (let i = 0; i < segs.length; i++) {
    if (skip) { kinds[i] = 'name'; skip = false; continue; }
    kinds[i] = 'kw';
    const s = segs[i];
    if (NAMED_SEGMENT.has(s)) skip = true;
    else if (INDEXED_SEGMENT.has(s) && /^\d+$/.test(segs[i + 1] || '')) skip = true;
  }
  return kinds;
}

// One derived key per error: its pointer relative to the hash, the split
// segments, and each segment's kind. Everything below used to re-derive these
// wherever it needed them, which for one shaped rejection meant splitting the
// same pointer three times per error.
// Memoized by schemaPath: a schema reports a fixed set of paths, and a
// rejection reshaped every error's path from scratch, which was a third of the
// compat error path. The key is read, never written, by its users. Bounded so
// a schema with paths that grow with the data (recursion) cannot fill memory.
const _keys = new Map();
function keyFor(e) {
  const sp = e && e.schemaPath ? e.schemaPath : '#';
  let k = _keys.get(sp);
  if (k !== undefined) return k;
  const rel = pointerOf(sp);
  const segs = segments(rel);
  k = { rel, segs, kinds: classify(segs) };
  if (_keys.size >= 4096) _keys.clear();
  _keys.set(sp, k);
  return k;
}

// `rankAt(segs, i)`, when given, can rank a keyword by where it sits: a
// oneOf the discriminator decides is reported where the discriminator is.
function sortByKeys(errors, keys, rankAt) {
  if (errors.length < 2) return errors.slice();
  const keyed = errors.map((e) => ({ e, k: keys.get(e) }));
  keyed.sort((A, B) => {
    const pa = A.k.segs, pb = B.k.segs, ka = A.k.kinds;
    const n = Math.min(pa.length, pb.length);
    for (let i = 0; i < n; i++) {
      if (pa[i] === pb[i]) continue;
      if (ka[i] !== 'kw') return 0;
      const ra = rankAt ? rankAt(pa, i) : REFERENCE_RANK.get(pa[i]);
      const rb = rankAt ? rankAt(pb, i) : REFERENCE_RANK.get(pb[i]);
      if (ra === undefined || rb === undefined) return 0;
      return ra - rb;
    }
    return 0;
  });
  for (let i = 0; i < keyed.length; i++) keyed[i] = keyed[i].e;
  return keyed;
}

function sortLikeReference(errors) {
  if (errors.length < 2) return errors;
  const keys = new Map();
  for (const e of errors) keys.set(e, keyFor(e));
  return sortByKeys(errors, keys);
}

function walkPointer(node, pointer) {
  for (const raw of segments(pointer)) {
    if (node === null || typeof node !== 'object') return undefined;
    const seg = unescape(raw);
    node = Array.isArray(node) ? node[Number(seg)] : seg in {} && !Object.hasOwn(node, seg) ? undefined : node[seg];
  }
  return node;
}

function walkData(data, instancePath) {
  return walkPointer(data, instancePath);
}

function escapePointer(s) {
  return s.replace(/~/g, '~0').replace(/\//g, '~1');
}

// The keywords whose failure the reference reports after the errors of
// what they combine. Custom keywords with a macro behave the same way and
// validate() already reports them so.
const WRAPPERS = new Set(['anyOf', 'oneOf', 'propertyNames', 'contains', 'not', 'if']);

// ata names the keyword of a false schema `not`, at the root and nested alike,
// which is what its own error codes and every consumer switch on. The
// reference names it `false schema`. The root case used to come out of the
// code generator as `false schema` by an inconsistency that has since been
// fixed, so this shim matched the reference there and not for a nested false
// schema; the rename here makes both match.
function asReferenceKeyword(e) {
  return e.keyword === 'not' && e.message === 'boolean schema is false' ? { ...e, keyword: 'false schema' } : e;
}

const FRAGMENT = 'ata-compat:fragment:';

// Whether a schema holds a reference anywhere, the reference's test for
// compiling a `$ref` target as a function of its own instead of inlining it.
const REF_KEYWORDS = new Set(['$ref', '$recursiveRef', '$recursiveAnchor', '$dynamicRef', '$dynamicAnchor']);
function hasRef(schema) {
  if (schema === null || typeof schema !== 'object') return false;
  for (const key in schema) {
    if (REF_KEYWORDS.has(key)) return true;
    const sch = schema[key];
    if (Array.isArray(sch) ? sch.some(hasRef) : (sch !== null && typeof sch === 'object' && hasRef(sch))) return true;
  }
  return false;
}

function createShaper({ Validator, rootId, rootDoc, schemas, options, allErrors, macroKeywords, discriminator }) {
  const branchCache = new Map();
  const branchValidator = (pointer) => {
    let v = branchCache.get(pointer);
    if (!v) {
      v = new Validator({ $ref: rootId + '#' + pointer }, options);
      branchCache.set(pointer, v);
    }
    return v;
  };
  const wrappers = new Set(WRAPPERS);
  for (const k of macroKeywords) wrappers.add(k);

  // Where a schema path really points. ata reports a keyword reached through
  // a local `$ref` at the referring node (`#/properties/s/maxLength`), the
  // reference at the node the `$ref` names (`#/definitions/S/maxLength`).
  // Walking the document, a segment the node does not have, on a node with a
  // `#/...` `$ref`, continues at the target. Anything else stays as it is.
  // Under the discriminator option a oneOf beside a `discriminator` is the
  // discriminator's: its branch errors come where that keyword runs.
  const discriminated = discriminator === true;
  const rankAt = (segs, i) => {
    if (segs[i] === 'oneOf') {
      const node = walkPointer(rootDoc, canonical(segs.length && i > 0 ? '/' + segs.slice(0, i).join('/') : ''));
      if (node !== null && typeof node === 'object' && node.discriminator && typeof node.discriminator.propertyName === 'string') return REFERENCE_RANK.get('discriminator');
    }
    return REFERENCE_RANK.get(segs[i]);
  };
  const canonCache = new Map();
  const reportCache = new Map();
  // `reported` false: the pointer of the node itself, to read the schema at.
  // `reported` true: the path the reference reports, which differs after a
  // `$ref` it compiles as a function of its own rather than inlining (one
  // whose target holds a `$ref`): errors from there carry the path from
  // that target, `#/...`, as if it were a root.
  function follow(pointer, reported) {
    const cache = reported ? reportCache : canonCache;
    let out = cache.get(pointer);
    if (out !== undefined) return out;
    out = pointer;
    let node = rootDoc, path = '', moved = false, ok = true;
    for (const raw of segments(pointer)) {
      const seg = unescape(raw);
      let first = null, hops = 0;
      for (; hops < 32 && node !== null && typeof node === 'object' && !Array.isArray(node) &&
          !Object.prototype.hasOwnProperty.call(node, seg) && typeof node.$ref === 'string' &&
          (node.$ref.startsWith('#/') || node.$ref.startsWith(FRAGMENT)); hops++) {
        // A schema registered under a fragment-only key (see fragmentKey in
        // compat.js) is named by that key, as the reference names it.
        const registered = node.$ref.startsWith(FRAGMENT);
        if (registered && !reported) { ok = false; break; }
        let target;
        try { target = decodeURIComponent(registered ? node.$ref.slice(FRAGMENT.length) : node.$ref.slice(1)); } catch { target = null; }
        if (target === null) { ok = false; break; }
        node = registered ? (schemas ? schemas[node.$ref] : undefined) : walkPointer(rootDoc, target);
        if (first === null) first = target;
        if (!reported) path = target;
        moved = true;
      }
      if (!ok) break;
      // A `$ref` to a `$ref` is reported at the first target, as the
      // reference reports it, unless the reference compiled the last one on
      // its own.
      if (reported && first !== null) path = hasRef(node) ? '' : first;
      if (node === null || typeof node !== 'object') { ok = false; break; }
      node = Array.isArray(node) ? node[Number(seg)] : node[seg];
      path += '/' + raw;
    }
    if (ok && moved && node !== undefined) out = path;
    if (cache.size >= 4096) cache.clear();
    cache.set(pointer, out);
    return out;
  }
  const canonical = (pointer) => follow(pointer, false);
  function canonicalError(e) {
    const sp = e.schemaPath;
    if (typeof sp !== 'string' || !sp.startsWith('#')) return e;
    const c = follow(sp.slice(1), true);
    return c === sp.slice(1) ? e : { ...e, schemaPath: '#' + c };
  }

  // Errors whose schemaPath is already absolute (from the root), as opposed
  // to relative to the branch validator that produced them.
  const absolute = new WeakSet();

  // Returns the shaped errors of `value` against the subschema at `pointer`
  // (absolute), with schemaPath made absolute and instancePath rebased onto
  // the caller's.
  // `pointer` is where the subschema is; `at`, when given, is the path its
  // errors are reported under, the referring one ata's own errors use.
  function subErrors(pointer, value, schemaPrefix, instancePrefix, at) {
    const r = branchValidator(pointer).validate(value);
    if (r.valid) return null;
    const shaped = shape(r.errors, value, pointer);
    return shaped.map((e) => {
      const out = {
        ...e,
        schemaPath: absolute.has(e) ? e.schemaPath : schemaPrefix + (at === undefined ? pointer : at) + pointerOf(e.schemaPath || '#'),
        instancePath: instancePrefix + (e.instancePath || ''),
      };
      absolute.add(out);
      return out;
    });
  }

  function keywordError(keyword, instancePath, schemaPath, params, message) {
    return { instancePath, schemaPath, keyword, params, message };
  }

  // `basePointer` is where `errors` were produced relative to the root
  // document; a branch validator reports paths relative to its branch.
  function shape(errors, data, basePointer) {
    const keys = new Map();
    for (const e of errors) keys.set(e, keyFor(e));
    const sorted = sortByKeys(errors, keys, discriminated ? rankAt : undefined);
    const out = [];
    const consumed = new Set();
    let thenGroup = null; // { prefix, which } for the pending `if` wrapper

    const flushIf = (e) => {
      if (thenGroup === null) return;
      const segs = e ? keys.get(e).segs : [];
      const still = e && segs.length > thenGroup.depth && segs[thenGroup.depth] === thenGroup.which &&
        segs.slice(0, thenGroup.depth).join('/') === thenGroup.prefixSegs;
      if (still) return;
      const ip = thenGroup.instancePath;
      out.push(keywordError('if', ip, thenGroup.schemaPrefix + '/if', { failingKeyword: thenGroup.which }, `must match "${thenGroup.which}" schema`));
      thenGroup = null;
    };

    for (let idx = 0; idx < sorted.length; idx++) {
      const e = sorted[idx];
      if (consumed.has(e)) continue;
      const K = keys.get(e);
      const rel = K.rel;
      const raw = basePointer + rel;
      const abs = canonical(raw);
      const segs = K.segs;
      const kinds = K.kinds;
      const schemaPrefix = (e.schemaPath || '#').slice(0, (e.schemaPath || '#').indexOf('#') + 1);

      if (allErrors) flushIf(e);

      // The `if` wrapper: errors from a then/else subschema are followed by
      // one for `if` (allErrors only, the reference returns before it
      // otherwise).
      if (allErrors && thenGroup === null) {
        for (let i = 0; i < segs.length; i++) {
          if (kinds[i] === 'kw' && (segs[i] === 'then' || segs[i] === 'else')) {
            const prefixSegs = segs.slice(0, i);
            thenGroup = {
              depth: i, which: segs[i], prefixSegs: prefixSegs.join('/'),
              schemaPrefix: schemaPrefix + (prefixSegs.length ? '/' + prefixSegs.join('/') : ''),
              instancePath: e.instancePath,
            };
            break;
          }
        }
      }

      const kw = e.keyword;

      // anyOf / oneOf: report each failing branch's errors first.
      if ((kw === 'anyOf' || kw === 'oneOf') && segs[segs.length - 1] === kw) {
        const branches = walkPointer(rootDoc, abs);
        if (Array.isArray(branches)) {
          const value = walkData(data, e.instancePath || '');
          const branchErrors = [];
          const passing = [];
          // The validator kept every branch's errors when keywords may have
          // changed the data: validating a branch again would see the change.
          const kept = basePointer === '' && Array.isArray(e._branches) && e._branches.length === branches.length ? e._branches : null;
          for (let i = 0; i < branches.length; i++) {
            let errs;
            if (kept !== null) {
              errs = kept[i].valid ? null : shape(kept[i].errors, data, '');
              if (errs !== null) for (const x of errs) absolute.add(x);
            } else errs = subErrors(abs + '/' + i, value, schemaPrefix, e.instancePath || '', raw + '/' + i);
            if (errs === null) passing.push(i);
            else branchErrors.push(allErrors ? errs : errs.slice(0, groupEnd(errs)));
          }
          if (passing.length === 0) {
            for (const errs of branchErrors) out.push(...errs);
            // The reference's own wording and params for no branch passing;
            // the collapsed error validate() reports names the count instead.
            out.push(kw === 'oneOf'
              ? keywordError('oneOf', e.instancePath || '', e.schemaPath, { passingSchemas: null }, 'must match exactly one schema in oneOf')
              : keywordError('anyOf', e.instancePath || '', e.schemaPath, {}, 'must match a schema in anyOf'));
          } else if (kw === 'oneOf') {
            out.push({ ...e, params: { passingSchemas: passing }, message: 'must match exactly one schema in oneOf' });
          } else {
            out.push(e);
          }
          continue;
        }
      }

      // propertyNames: the inner errors validate() reports carry no property
      // name. Re-check each name so every failing one is reported with its
      // own errors and a propertyNames error, as the reference does.
      const pnIndex = segs.findIndex((s, i) => kinds[i] === 'kw' && s === 'propertyNames');
      if (pnIndex >= 0 && pnIndex < segs.length - 1) {
        const pnPointer = '/' + segs.slice(0, pnIndex + 1).join('/');
        const pnAbs = basePointer + pnPointer;
        const object = walkData(data, e.instancePath || '');
        if (object && typeof object === 'object' && !Array.isArray(object)) {
          // Everything validate() said about this propertyNames node at this
          // instance is replaced by the regenerated sequence.
          for (let j = idx; j < sorted.length; j++) {
            const o = sorted[j];
            if ((o.instancePath || '') === (e.instancePath || '') && keys.get(o).rel.startsWith(pnPointer + '/')) consumed.add(o);
          }
          const pnSchemaPath = schemaPrefix + pnPointer;
          for (const name of Object.keys(object)) {
            const errs = subErrors(pnAbs, name, schemaPrefix, e.instancePath || '');
            if (errs === null) continue;
            const kept = allErrors ? errs : errs.slice(0, 1);
            for (const k of kept) out.push({ ...k, instancePath: e.instancePath || '', propertyName: name });
            out.push(keywordError('propertyNames', e.instancePath || '', pnSchemaPath, { propertyName: name }, 'property name must be valid'));
            if (!allErrors) break;
          }
          continue;
        }
      }

      // contains (allErrors only): each item's errors, then the keyword's.
      if (kw === 'contains' && allErrors && segs[segs.length - 1] === 'contains') {
        const items = walkData(data, e.instancePath || '');
        if (Array.isArray(items)) {
          for (let i = 0; i < items.length; i++) {
            const errs = subErrors(abs, items[i], schemaPrefix, (e.instancePath || '') + '/' + i, raw);
            if (errs !== null) out.push(...errs);
          }
          out.push(e);
          continue;
        }
      }

      // draft-07 `dependencies`, which validate() reads as dependentRequired
      // and dependentSchemas: the reference names the original keyword.
      const depIndex = segs.findIndex((s, i) => kinds[i] === 'kw' && (s === 'dependentRequired' || s === 'dependentSchemas'));
      if (depIndex >= 0) {
        const nodePointer = basePointer + (depIndex === 0 ? '' : '/' + segs.slice(0, depIndex).join('/'));
        const node = walkPointer(rootDoc, canonical(nodePointer));
        if (node && typeof node === 'object' && node.dependencies && typeof node.dependencies === 'object') {
          const rewritten = segs.slice();
          rewritten[depIndex] = 'dependencies';
          const schemaPath = schemaPrefix + '/' + rewritten.join('/');
          if (segs[depIndex] === 'dependentRequired' && kw === 'required') {
            const missing = e.params && e.params.missingProperty;
            const object = walkData(data, e.instancePath || '');
            let property;
            for (const [prop, deps] of Object.entries(node.dependencies)) {
              if (Array.isArray(deps) && deps.includes(missing) && object && Object.hasOwn(object, prop)) { property = prop; break; }
            }
            const deps = property !== undefined ? node.dependencies[property] : [missing];
            out.push({
              ...e,
              keyword: 'dependencies',
              schemaPath,
              params: { property, missingProperty: missing, depsCount: deps.length, deps: deps.join(', ') },
              message: `must have ${deps.length === 1 ? 'property' : 'properties'} ${deps.join(', ')} when property ${property} is present`,
            });
          } else {
            out.push({ ...e, schemaPath });
          }
          continue;
        }
      }

      out.push(e);
    }
    if (allErrors) flushIf(null);
    return out;
  }

  // Index just past the first error's wrapper group: the first error, plus
  // the errors that share the path of the outermost wrapper reported later
  // for it (the sibling branches and the anyOf, the name's errors and the
  // propertyNames, a macro's schema errors and the macro).
  function groupEnd(shaped) {
    if (shaped.length < 2) return shaped.length;
    const first = shaped[0];
    const firstPath = pointerOf(first.schemaPath || '#');
    let end = 1;
    let wrapperPath = null;
    for (let i = 1; i < shaped.length; i++) {
      const e = shaped[i];
      const p = pointerOf(e.schemaPath || '#');
      if (!wrappers.has(e.keyword)) continue;
      if (firstPath === p || firstPath.startsWith(p + '/')) {
        if (wrapperPath === null || p.length < wrapperPath.length) { wrapperPath = p; end = i + 1; }
      }
    }
    if (wrapperPath === null) return 1;
    // Everything up to the wrapper that lives under its path belongs to
    // the group; anything else reported in between is dropped, as the
    // reference never reached it.
    const group = [];
    for (let i = 0; i < end; i++) {
      const e = shaped[i];
      const p = pointerOf(e.schemaPath || '#');
      if (p === wrapperPath || p.startsWith(wrapperPath + '/')) group.push(e);
    }
    shaped.splice(0, shaped.length, ...group, ...shaped.slice(end));
    return group.length;
  }

  // A `type` error the way the reference words it. ata folds `nullable: true`
  // into the type union before compiling, so its own error names the union:
  // `must be integer, null`. The reference names the type as written, adding
  // `null` only when the written type is already a list, and joins a list
  // with a bare comma: `must be integer`, `must be string,number,null`. The
  // node is read from the schema as the caller passed it.
  function asReferenceType(e) {
    if (e.keyword !== 'type' || typeof e.message !== 'string' || !e.message.startsWith('must be ')) return e;
    const ptr = pointerOf(e.schemaPath || '');
    if (!ptr.endsWith('/type')) return e;
    const node = walkPointer(rootDoc, canonical(ptr.slice(0, -'/type'.length)));
    let t = node && typeof node === 'object' && node.type !== undefined ? node.type : e.params && e.params.type;
    if (t === undefined) return e;
    // A list is handed out as a copy, one per list that the errors share, so
    // an edit of an error is not an edit of the schema.
    if (node && node.nullable === true && Array.isArray(t) && !t.includes('null')) t = [...t, 'null'];
    else if (Array.isArray(t)) t = typeLists.get(t) || typeLists.set(t, t.slice()).get(t);
    return { ...e, params: { ...e.params, type: t }, message: 'must be ' + (Array.isArray(t) ? t.join(',') : t) };
  }

  const typeLists = new WeakMap();

  return function shapeErrors(errors, data) {
    // Paths are made the reference's last: the grouping above reads them as
    // ata reports them, through the referring node.
    const shaped = shape(errors, data, '').map(asReferenceKeyword).map(asReferenceType);
    if (allErrors) return shaped.map(canonicalError);
    const n = groupEnd(shaped);
    return shaped.slice(0, n).map(canonicalError);
  };
}

module.exports = { createShaper, sortLikeReference, REFERENCE_ORDER, asReferenceKeyword };
