'use strict';

// uniqueItems for every engine. These are real functions: the interpreted
// engine calls them, and the code generator emits their source text
// (`String(fn)`) into the function it builds, so both run the same code.
// They read only each other, `_deq` and `_uqpI`, which the generator emits
// beside them.
//
// Short arrays compare pairwise and allocate nothing. Longer arrays of
// primitives key a Set or Map by the value itself. Longer arrays that hold an
// object key a Map by a numeric structural hash, and only items whose hashes
// collide are compared with `_deq`. Equal values always hash alike: numbers
// by their bits, with 0 and -0 as one (1 and 1.0 are one double already),
// strings by their characters, arrays by position, and objects by the sum of their own key-value hashes,
// whatever the key order. The hash replaced a sorted-key canonical string
// built for every item on every call, which was over a quarter of the time a
// generated verdict spent on SchemaStore's sample documents.
//
// Collisions. A bucket of equal hashes is compared item against item, which is
// quadratic when many items share one hash. A bucket compares each new item
// with its members only up to 64 of them; an item that arrives
// at a larger bucket is added without a comparison, and the buckets that grew
// that large are settled after the loop (_uqruns). A bucket of up to 80 items
// is settled by testing its later members against the earlier ones with
// _deq, the work the loop would have done, while that costs fewer _deq calls
// than a sort costs comparisons. A larger one has its indices sorted by
// _uqcmp, a total preorder over any JS values that never says "different" for
// two values _deq calls equal, and each item is checked with _deq against the
// later items that _uqcmp ranks with it. _uqcmp only groups: _deq decides
// equality, as everywhere else. Among values JSON can carry, the first _deq
// after an item succeeds or none is tried, so a bucket of n such items costs
// O(n log n) comparisons. Values JSON cannot carry (NaN inside an object,
// functions, symbols, bigints, undefined) can be ranked together without
// being equal, and items ranked together that way are still compared
// pairwise, as they were before.
//
// What a bucket past the limit costs that it did not before. A duplicate that
// arrives at it is found after the whole array has been read, not where it
// stands: the call takes as long as for an array with no duplicate, and an
// accessor that throws later in the array is reached where _uq used to return
// false first.

// JSON equality, the same function the generator hoists as DEQ_HELPER.
function _deq(a, b) {
  if (a === b) return true;
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') return false;
  var aa = Array.isArray(a);
  if (aa !== Array.isArray(b)) return false;
  var i, k, x, y;
  if (aa) {
    if (a.length !== b.length) return false;
    for (i = a.length; i-- !== 0;) if (!_deq(a[i], b[i])) return false;
    return true;
  }
  var ka = Object.keys(a), kb = Object.keys(b);
  if (ka.length !== kb.length) return false;
  // Keys and scalar values first, nested values after, from the last key back:
  // two items of a list most often differ in a name, a path or an id, and
  // walking a nested list first made each comparison of rust-project's crates
  // three times what it needed (250 against 78 ns for the three; the default
  // validator's deep equal takes 115). Enumerable own keys on both sides: a
  // key at the same place in `b` is one, and any other is asked, own first,
  // which settles most unequal pairs without the slower enumerability test.
  for (i = ka.length; i-- !== 0;) {
    k = ka[i];
    if (kb[i] !== k && (!Object.prototype.hasOwnProperty.call(b, k) || !Object.prototype.propertyIsEnumerable.call(b, k))) return false;
    x = a[k]; y = b[k];
    if (x !== y && (x === null || y === null || typeof x !== 'object' || typeof y !== 'object')) return false;
  }
  for (i = ka.length; i-- !== 0;) {
    k = ka[i]; x = a[k];
    if (x !== null && typeof x === 'object' && !_deq(x, b[k])) return false;
  }
  return true;
}

function _uqh(x) {
  if (x === null) return 1;
  var t = typeof x, h, i;
  if (t === 'boolean') return x ? 2 : 3;
  if (t === 'number') {
    if (x === 0) return 4;
    h = x | 0;
    if (h === x) return Math.imul(h, 0x9e3779b1) ^ 5;
    // Every bit of the number goes into the hash, read through a typed
    // array kept on the function (its source is emitted into modules, so
    // nothing outside it is read). Nine decimal places, which this used to
    // keep, hashed every number below 1e-9 alike, and an array of them was
    // compared item against item.
    var f = _uqh.f || (_uqh.f = new Float64Array(1)), w = _uqh.w || (_uqh.w = new Uint32Array(f.buffer));
    f[0] = x;
    return Math.imul(w[0] ^ Math.imul(w[1], 0x9e3779b1), 0x85ebca6b) ^ 5;
  }
  if (t === 'string') {
    h = 0x811c9dc5 ^ x.length;
    for (i = 0; i < x.length; i++) h = Math.imul(h ^ x.charCodeAt(i), 16777619);
    return h;
  }
  if (t !== 'object') return 6;
  if (Array.isArray(x)) {
    h = 0x2545f491 ^ x.length;
    for (i = 0; i < x.length; i++) h = Math.imul(h ^ _uqh(x[i]), 16777619);
    return h;
  }
  var ks = Object.keys(x);
  h = 0x6c8e9cf5 ^ ks.length;
  for (i = 0; i < ks.length; i++) h = (h + Math.imul(_uqh(ks[i]) ^ Math.imul(_uqh(x[ks[i]]), 0x5bd1e995), 0x27d4eb2d)) | 0;
  return h;
}

// A rank for each kind of value, so that values of different kinds order
// apart. Everything JSON cannot carry (undefined, functions, symbols,
// bigints) has one rank and compares equal to each other.
function _uqrank(x) {
  if (x === null) return 0;
  var t = typeof x;
  if (t === 'boolean') return 1;
  if (t === 'number') return 2;
  if (t === 'string') return 3;
  if (t !== 'object') return 6;
  return Array.isArray(x) ? 4 : 5;
}

// A total preorder over any JS values: -1, 0 or 1, antisymmetric and
// transitive, and 0 for every pair _deq calls equal. NaN is one value above
// every other number; 0 and -0 are one value; arrays order by length, then
// by position (a hole reads as undefined, as in _deq); objects by the number
// of keys, then their sorted names, then the values that are not objects in
// key order, then the nested ones in key order. `kc`
// keeps each object's sorted keys for one settling, keyed by the object.
// Booleans, numbers and strings of one rank order by `<`, which puts false
// before true.
function _uqcmp(a, b, kc) {
  if (a === b) return 0;
  var ra = _uqrank(a), rb = _uqrank(b), i, n, c, x, y;
  if (ra !== rb) return ra < rb ? -1 : 1;
  if (ra === 2 && (a !== a || b !== b)) return a !== a ? (b !== b ? 0 : 1) : -1;
  if (ra < 4) return a < b ? -1 : a > b ? 1 : 0;
  if (ra === 4) {
    if (a.length !== b.length) return a.length < b.length ? -1 : 1;
    for (i = 0; i < a.length; i++) { c = _uqcmp(a[i], b[i], kc); if (c !== 0) return c; }
    return 0;
  }
  if (ra !== 5) return 0;
  var ka = kc.get(a), kb = kc.get(b);
  if (ka === undefined) kc.set(a, ka = Object.keys(a).sort());
  if (kb === undefined) kc.set(b, kb = Object.keys(b).sort());
  if (ka.length !== kb.length) return ka.length < kb.length ? -1 : 1;
  n = ka.length;
  for (i = 0; i < n; i++) if (ka[i] !== kb[i]) return ka[i] < kb[i] ? -1 : 1;
  // Scalar values first, nested ones after, as _deq reads them: records that
  // share a large nested value and differ in a scalar are ordered by the
  // scalar without walking the nested value.
  for (i = 0; i < n; i++) { x = a[ka[i]]; y = b[ka[i]]; if (x === null || typeof x !== 'object' || y === null || typeof y !== 'object') { c = _uqcmp(x, y, kc); if (c !== 0) return c; } }
  for (i = 0; i < n; i++) { x = a[ka[i]]; y = b[ka[i]]; if (x !== null && typeof x === 'object' && y !== null && typeof y === 'object') { c = _uqcmp(x, y, kc); if (c !== 0) return c; } }
  return 0;
}

// Settles the buckets in `dq`, each grown past the comparison limit. In a
// bucket of up to 80 indices, each index past the first 65 is tested with
// _deq against the indices before it. A larger bucket's indices are sorted by
// _uqcmp, and the sort is stable, so indices _uqcmp ranks together stay in
// index order. Each item is then tested with _deq against the later items
// _uqcmp ranks with it, up to its first equal one, which is its first later
// equal in the bucket. Returns, of `best` (a pair [x, y] or null) and the
// pairs found, the one with the smallest x, then the smallest y, or null when
// there is none.
function _uqruns(a, dq, best) {
  var kc = new Map(), d, b, x, y, n;
  for (d = 0; d < dq.length; d++) {
    b = dq[d]; n = b.length;
    // The first 65 members were compared as they arrived. While testing
    // the rest against the members before them costs fewer _deq calls than
    // the sort costs comparisons (about 14 per member), they are tested that
    // way, which is the work the loop would have done.
    if ((n - 65) * (n + 64) < 28 * n) {
      for (x = 65; x < n; x++) for (y = 0; y < x; y++) if (_deq(a[b[y]], a[b[x]])) {
        if (best === null || b[y] < best[0] || (b[y] === best[0] && b[x] < best[1])) best = [b[y], b[x]];
        break;
      }
      continue;
    }
    b.sort(function (i, j) { return _uqcmp(a[i], a[j], kc); });
    for (x = 0; x < b.length - 1; x++) {
      for (y = x + 1; y < b.length && _uqcmp(a[b[x]], a[b[y]], kc) === 0; y++) {
        if (_deq(a[b[x]], a[b[y]])) {
          if (best === null || b[x] < best[0] || (b[x] === best[0] && b[y] < best[1])) best = [b[x], b[y]];
          break;
        }
      }
    }
  }
  return best;
}

// Whether every item is distinct.
function _uq(a) {
  var n = a.length, i, k;
  if (n < 2) return true;
  if (n <= 12) {
    for (i = 1; i < n; i++) for (k = 0; k < i; k++) if (_deq(a[i], a[k])) return false;
    return true;
  }
  for (i = 0; i < n && typeof a[i] === 'number'; i++);
  if (i === n) return _uqn(a);
  var prim = true;
  for (i = 0; i < n; i++) { var x = a[i]; if (x !== null && typeof x === 'object') { prim = false; break; } }
  if (prim) {
    // One operation for each item: an item the set already holds leaves its
    // size behind the count. Asking the set first and adding after hashed
    // every item twice (50 strings 858 to 701 ns on Node 24.19.0).
    var s = new Set();
    for (i = 0; i < n;) { s.add(a[i]); if (s.size !== ++i) return false; }
    return true;
  }
  var m = new Map(), dq = null;
  for (i = 0; i < n; i++) {
    var hh = _uqh(a[i]), b = m.get(hh);
    if (b === undefined) m.set(hh, i);
    else if (typeof b === 'number') { if (_deq(a[b], a[i])) return false; m.set(hh, [b, i]); }
    else if (b.length > 64) b.push(i);
    else { for (k = 0; k < b.length; k++) if (_deq(a[b[k]], a[i])) return false; if (b.push(i) === 65) (dq || (dq = [])).push(b); }
  }
  return dq === null || _uqruns(a, dq, null) === null;
}

// An array of numbers only, past twelve items: an open-addressing table of
// item indices (index + 1 in each slot, 0 empty) in place of a Set. An int32
// value is hashed by one multiply, any other number by _uqh, so 0 and -0
// share a slot; equality is ===, and NaN equals NaN as it does in the Set this
// replaces. A table of up to 4,096 slots is kept on the function and cleared
// for the next call; a larger one is made for the call and dropped. On
// distinct arrays (Node 24): 20 integers 399 to 74 ns, 1,000 integers 22.3 to
// 5.8 us, 1,000 doubles 33.4 to 8.5 us.
function _uqn(a) {
  var n = a.length, c = 64, i, x, h, p, s, y, t, m;
  while (c < 2 * n) c <<= 1;
  t = c > 4096 ? new Int32Array(c) : _uqn.t || (_uqn.t = new Int32Array(4096));
  if (c <= 4096) t.fill(0, 0, c);
  m = c - 1;
  for (i = 0; i < n; i++) {
    x = a[i];
    h = (x | 0) === x ? Math.imul(x, 0x9e3779b1) : x !== x ? 0x7ff80000 : _uqh(x);
    p = (h ^ (h >>> 15)) & m;
    while ((s = t[p]) !== 0) {
      y = a[s - 1];
      if (y === x || (x !== x && y !== y)) return false;
      p = (p + 1) & m;
    }
    t[p] = i + 1;
  }
  return true;
}

// The same table for the pair an error reports (_uqp): each value's first
// index is kept, and a later equal makes the pair (that index, this one) when
// the index is the smallest yet. Its first later equal is the first one met,
// so the pair is the one _uqp's Map gives. The first index of the pair is
// left in _uqnp.i.
function _uqnp(a) {
  var n = a.length, c = 64, i, x, h, p, s, y, t, m, bi = -1, bj = -1;
  while (c < 2 * n) c <<= 1;
  t = c > 4096 ? new Int32Array(c) : _uqn.t || (_uqn.t = new Int32Array(4096));
  if (c <= 4096) t.fill(0, 0, c);
  m = c - 1;
  for (i = 0; i < n; i++) {
    x = a[i];
    h = (x | 0) === x ? Math.imul(x, 0x9e3779b1) : x !== x ? 0x7ff80000 : _uqh(x);
    p = (h ^ (h >>> 15)) & m;
    while ((s = t[p]) !== 0) {
      y = a[s - 1];
      if (y === x || (x !== x && y !== y)) break;
      p = (p + 1) & m;
    }
    if (s === 0) t[p] = i + 1;
    else if (bi < 0 || s - 1 < bi) { bi = s - 1; bj = i; }
  }
  _uqnp.i = bi;
  return bj;
}

// The duplicate pair an error reports: the first item that has a later
// equal, and its first later equal. Returns that later index and leaves the
// first in _uqpI, or returns -1 when every item is distinct.
var _uqpI = 0;
function _uqp(a) {
  var n = a.length, i, k;
  if (n < 2) return -1;
  if (n <= 12) {
    for (i = 0; i < n - 1; i++) for (k = i + 1; k < n; k++) if (_deq(a[i], a[k])) { _uqpI = i; return k; }
    return -1;
  }
  for (i = 0; i < n && typeof a[i] === 'number'; i++);
  if (i === n) { k = _uqnp(a); if (k >= 0) _uqpI = _uqnp.i; return k; }
  var prim = true;
  for (i = 0; i < n; i++) { var x = a[i]; if (x !== null && typeof x === 'object') { prim = false; break; } }
  var bi = -1, bj = -1, m = new Map(), dq = null;
  if (prim) {
    for (i = 0; i < n; i++) {
      var p = m.get(a[i]);
      if (p === undefined) m.set(a[i], i);
      else if (p >= 0) { if (bi < 0 || p < bi) { bi = p; bj = i; } m.set(a[i], -1); }
    }
  } else {
    // Each bucket holds the first occurrence of every distinct value that
    // hashed there, in index order; a value is paired with its first later
    // equal only once. Once a bucket holds more than 64 indices, later items
    // are added without a comparison and the bucket is settled by _uqruns.
    var paired = null;
    for (i = 0; i < n; i++) {
      var hh = _uqh(a[i]), b = m.get(hh), r = -1;
      if (b === undefined) { m.set(hh, i); continue; }
      if (typeof b === 'number') { if (_deq(a[b], a[i])) r = b; else m.set(hh, [b, i]); }
      else if (b.length > 64) b.push(i);
      else { for (k = 0; k < b.length; k++) if (_deq(a[b[k]], a[i])) { r = b[k]; break; } if (r < 0 && b.push(i) === 65) (dq || (dq = [])).push(b); }
      if (r >= 0) {
        if (paired === null) paired = new Set();
        if (!paired.has(r)) { paired.add(r); if (bi < 0 || r < bi) { bi = r; bj = i; } }
      }
    }
    if (dq !== null) {
      var q = _uqruns(a, dq, bi < 0 ? null : [bi, bj]);
      if (q !== null) { bi = q[0]; bj = q[1]; }
    }
  }
  if (bi < 0) return -1;
  _uqpI = bi;
  return bj;
}

// For the interpreted engine.
function allDistinct(a) { return _uq(a); }
function duplicatePair(a) {
  var j = _uqp(a);
  return j < 0 ? null : [_uqpI, j];
}

module.exports = { allDistinct, duplicatePair, _deq, _uqh, _uqrank, _uqcmp, _uqruns, _uqn, _uqnp, _uq, _uqp };
