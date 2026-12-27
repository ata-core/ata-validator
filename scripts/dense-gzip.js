'use strict';

// A gzip writer that spends seconds to save bytes, for the release tarball
// (scripts/pack-release.js). The format is ordinary DEFLATE (RFC 1951) and any
// gunzip reads it. zlib takes the first good match it meets; here every
// position keeps the nearest match of each length, and the cheapest path
// through a block is found under the bit lengths the previous round gave its
// symbols, until a round no longer helps. Block borders are placed where the
// two sides cost less apart.
//
// Nothing here decides what the file holds: the caller unpacks what it gets
// and compares it with what it gave.

const zlib = require('zlib');

const WINDOW = 32768, MIN = 3, MAX = 258;
const LEN_BASE = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258];
const LEN_BITS = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
const DIST_BASE = [], DIST_BITS = [];
for (let s = 0, base = 1; s < 30; s++) { const b = s < 4 ? 0 : (s >> 1) - 1; DIST_BASE.push(base); DIST_BITS.push(b); base += 1 << b; }
const lenSym = new Uint8Array(MAX + 1), distSym = new Uint8Array(WINDOW + 1);
for (let l = MIN, s = 0; l <= MAX; l++) { while (s < 28 && l >= LEN_BASE[s + 1]) s++; lenSym[l] = s; }
for (let d = 1, s = 0; d <= WINDOW; d++) { while (s < 29 && d >= DIST_BASE[s + 1]) s++; distSym[d] = s; }

// For each position, its matches as [length, distance] where the length grows
// with the distance: the nearest one of every length.
function findMatches(data) {
  const n = data.length;
  const head = new Int32Array(1 << 24).fill(-1), prev = new Int32Array(n);
  const start = new Int32Array(n + 1);
  let pairs = new Uint32Array(n * 4), at = 0;
  for (let i = 0; i < n; i++) {
    start[i] = at;
    if (i + MIN > n) continue;
    const h = data[i] << 16 | data[i + 1] << 8 | data[i + 2];
    const limit = Math.min(MAX, n - i);
    if (at + MAX > pairs.length) { const more = new Uint32Array(pairs.length * 2); more.set(pairs); pairs = more; }
    let best = MIN - 1;
    // The three bytes are alike all along the chain.
    for (let p = head[h]; p >= 0 && i - p <= WINDOW; p = prev[p]) {
      if (data[p + best] !== data[i + best] || data[p + best - 1] !== data[i + best - 1]) continue;
      let l = MIN;
      while (l < limit && data[p + l] === data[i + l]) l++;
      if (l > best) { best = l; pairs[at++] = l << 16 | (i - p - 1); if (l === limit) break; }
    }
    prev[i] = head[h]; head[h] = i;
  }
  start[n] = at;
  return { start, pairs };
}

// Code lengths of at most `max` bits for the counts, by package-merge.
function codeLengths(counts, max) {
  const lengths = new Uint8Array(counts.length);
  const used = [];
  for (let s = 0; s < counts.length; s++) if (counts[s] > 0) used.push(s);
  if (used.length < 2) { if (used.length) lengths[used[0]] = 1; return lengths; }
  const leaves = used.map((s) => ({ w: counts[s], s })).sort((a, b) => a.w - b.w || a.s - b.s);
  let level = leaves;
  for (let bit = 1; bit < max; bit++) {
    const packed = [];
    for (let i = 0; i + 1 < level.length; i += 2) packed.push({ w: level[i].w + level[i + 1].w, a: level[i], b: level[i + 1] });
    const merged = [];
    let i = 0, j = 0;
    while (i < leaves.length || j < packed.length) merged.push(j >= packed.length || (i < leaves.length && leaves[i].w <= packed[j].w) ? leaves[i++] : packed[j++]);
    level = merged;
  }
  const count = (x) => { if (x.a) { count(x.a); count(x.b); } else lengths[x.s]++; };
  for (let i = 0; i < 2 * used.length - 2; i++) count(level[i]);
  return lengths;
}

function codes(lengths) {
  const next = new Array(16).fill(0), per = new Array(16).fill(0), out = new Uint16Array(lengths.length);
  for (const l of lengths) if (l) per[l]++;
  for (let b = 1, c = 0; b < 16; b++) { c = (c + (b > 1 ? per[b - 1] : 0)) << 1; next[b] = c; }
  for (let s = 0; s < lengths.length; s++) {
    const l = lengths[s];
    if (!l) continue;
    let c = next[l]++, r = 0;
    for (let b = 0; b < l; b++) { r = r << 1 | (c & 1); c >>= 1; }
    out[s] = r;
  }
  return out;
}

// The two tables as DEFLATE writes them, with the runs that cost least.
const ORDER = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];
function tableText(ll, dl) {
  let hl = 286, hd = 30;
  while (hl > 257 && !ll[hl - 1]) hl--;
  while (hd > 1 && !dl[hd - 1]) hd--;
  const all = [...ll.subarray(0, hl), ...dl.subarray(0, hd)];
  let best = null;
  for (let kind = 0; kind < 8; kind++) {
    const seq = [];
    for (let i = 0; i < all.length;) {
      const v = all[i];
      let run = 1;
      while (i + run < all.length && all[i + run] === v) run++;
      let left = run;
      if (v === 0) {
        if (kind & 1) while (left >= 11) { const c = Math.min(left, 138); seq.push([18, c - 11, 7]); left -= c; }
        if (kind & 2) while (left >= 3) { const c = Math.min(left, 10); seq.push([17, c - 3, 3]); left -= c; }
      } else if (kind & 4 && left >= 4) {
        seq.push([v, 0, 0]); left--;
        while (left >= 3) { const c = Math.min(left, 6); seq.push([16, c - 3, 2]); left -= c; }
      }
      while (left-- > 0) seq.push([v, 0, 0]);
      i += run;
    }
    const counts = new Array(19).fill(0);
    for (const [s] of seq) counts[s]++;
    const cl = codeLengths(counts, 7);
    let hc = 19;
    while (hc > 4 && !cl[ORDER[hc - 1]]) hc--;
    let bits = 14 + 3 * hc;
    for (const [s, , x] of seq) bits += cl[s] + x;
    if (best === null || bits < best.bits) best = { bits, seq, cl, hc, hl, hd };
  }
  return best;
}

// Counts evened out so that the lengths repeat and the table gets shorter.
function smooth(counts) {
  const out = Array.from(counts);
  let n = out.length;
  while (n > 0 && !out[n - 1]) n--;
  for (let i = 0; i < n;) {
    let j = i, sum = 0;
    while (j < n && out[j] > 0 && Math.abs(out[j] - (j > i ? sum / (j - i) : out[j])) < Math.max(1.24, out[i] * 0.12)) sum += out[j++];
    if (j - i >= 4) { const mean = Math.max(1, Math.round(sum / (j - i))); for (let k = i; k < j; k++) out[k] = mean; }
    i = Math.max(j, i + 1);
  }
  return out;
}

const bitsOf = (llc, dc, ll, dl) => {
  let bits = 0;
  for (let s = 0; s < 286; s++) if (llc[s]) bits += llc[s] * (ll[s] + (s > 256 ? LEN_BITS[s - 257] : 0));
  for (let s = 0; s < 30; s++) if (dc[s]) bits += dc[s] * (dl[s] + DIST_BITS[s]);
  return bits;
};
// The smallest dynamic block for these counts: its bits and tables.
function block(llc, dc) {
  // Some readers want two distance codes, as zlib writes them.
  const two = (d) => { let u = 0; for (const x of d) if (x) u++; for (let s = 0; u < 2; s++) if (!d[s]) { d[s] = 1; u++; } return d; };
  let best = null;
  for (const even of [false, true]) {
    const ll = codeLengths(even ? smooth(llc) : llc, 15), dl = codeLengths(two(Array.from(even ? smooth(dc) : dc)), 15);
    const table = tableText(ll, dl);
    const bits = 3 + table.bits + bitsOf(llc, dc, ll, dl);
    if (best === null || bits < best.bits) best = { bits, ll, dl, table };
  }
  return best;
}

// Symbols of a parse: `len` (0 for a literal) and `dist` or the byte.
function countOf(parse, from, to) {
  const llc = new Uint32Array(286), dc = new Uint32Array(30);
  for (let k = from; k < to; k++) { if (parse.len[k]) { llc[257 + lenSym[parse.len[k]]]++; dc[distSym[parse.dist[k]]]++; } else llc[parse.dist[k]]++; }
  llc[256] = 1;
  return [llc, dc];
}

// The cheapest path from byte `from` to `to` where a symbol costs what `cost`
// says.
const best = { cost: new Float64Array(0), len: null, dist: null };
function shortest(data, matches, from, to, cost) {
  const n = to - from;
  if (best.cost.length <= n) { best.cost = new Float64Array(n + 1); best.len = new Uint16Array(n + 1); best.dist = new Uint16Array(n + 1); }
  const c = best.cost, bl = best.len, bd = best.dist;
  c.fill(Infinity, 0, n + 1); c[0] = 0;
  const { start, pairs } = matches, { lit, len, dist } = cost;
  for (let i = 0; i < n; i++) {
    const here = c[i], p = from + i;
    const l = here + lit[data[p]];
    if (l < c[i + 1]) { c[i + 1] = l; bl[i + 1] = 0; }
    let k = MIN;
    const most = n - i;
    for (let m = start[p]; m < start[p + 1]; m++) {
      const d = pairs[m] & 0xffff, dc = here + dist[distSym[d + 1]], end = Math.min(pairs[m] >>> 16, most);
      for (; k <= end; k++) { const x = dc + len[k]; if (x < c[i + k]) { c[i + k] = x; bl[i + k] = k; bd[i + k] = d; } }
    }
  }
  let count = 0;
  for (let i = n; i > 0; i -= bl[i] || 1) count++;
  const parse = { len: new Uint16Array(count), dist: new Uint16Array(count), count };
  for (let i = n, k = count - 1; i > 0; k--) { const l = bl[i]; parse.len[k] = l; parse.dist[k] = l ? bd[i] + 1 : data[from + i - 1]; i -= l || 1; }
  return parse;
}

// What a symbol would cost by its share of the counts.
function costOf(llc, dc) {
  const bits = (counts) => { let sum = 0; for (const x of counts) sum += x; const all = Math.log2(sum || 1); return (x) => x ? all - Math.log2(x) : all; };
  const a = bits(llc), b = bits(dc);
  const lit = new Float64Array(256), len = new Float64Array(MAX + 1), dist = new Float64Array(30);
  for (let s = 0; s < 256; s++) lit[s] = a(llc[s]);
  for (let l = MIN; l <= MAX; l++) len[l] = a(llc[257 + lenSym[l]]) + LEN_BITS[lenSym[l]];
  for (let s = 0; s < 30; s++) dist[s] = b(dc[s]) + DIST_BITS[s];
  return { lit, len, dist };
}

function squeeze(data, matches, from, to, counts, rounds) {
  let [llc, dc] = counts, found = null, stale = 0;
  for (let r = 0; r < rounds && stale < 4; r++) {
    const parse = shortest(data, matches, from, to, costOf(llc, dc));
    const next = countOf(parse, 0, parse.count), b = block(next[0], next[1]);
    if (found === null || b.bits < found.bits) { found = { bits: b.bits, block: b, parse }; stale = 0; } else stale++;
    // Half of the last counts kept after a while, or two parses can alternate.
    if (r > 4) for (let s = 0; s < 286; s++) { next[0][s] = (next[0][s] + llc[s] + 1) >> 1; if (s < 30) next[1][s] = (next[1][s] + dc[s] + 1) >> 1; }
    [llc, dc] = next;
  }
  return found;
}

// Borders between blocks, as symbol numbers of a parse.
function split(parse) {
  const size = (a, b) => { const [llc, dc] = countOf(parse, a, b); return block(llc, dc).bits; };
  const borders = [];
  const cut = (a, b, whole) => {
    if (b - a < 200) return;
    let lo = a + 1, hi = b - 1, at = -1, least = Infinity;
    while (hi - lo > 8) {
      const step = (hi - lo) / 10;
      let m = -1;
      for (let k = 1; k < 10; k++) { const p = Math.round(lo + step * k), v = size(a, p) + size(p, b); if (v < least) { least = v; at = p; m = p; } }
      if (m < 0) { if (at < lo || at > hi) break; m = at; }
      lo = Math.max(lo, Math.floor(m - step)); hi = Math.min(hi, Math.ceil(m + step));
      if (step < 2) break;
    }
    if (at < 0 || least >= whole) return;
    cut(a, at, size(a, at)); borders.push(at); cut(at, b, size(at, b));
  };
  cut(0, parse.count, size(0, parse.count));
  return borders;
}

function denseGzip(data, rounds = 3) {
  const matches = findMatches(data);
  // One round: the parse is only where the borders are looked for, and one
  // fitted to the whole file hides where its parts differ (69 to 200 bytes).
  let parse = squeeze(data, matches, 0, data.length, [new Uint32Array(286).fill(1), new Uint32Array(30).fill(1)], 1).parse;
  let blocks = null, bits = Infinity;
  for (let pass = 0; pass < 3; pass++) {
    const borders = [0, ...split(parse), parse.count];
    const next = []; let total = 0, byte = 0;
    for (let i = 0; i + 1 < borders.length; i++) {
      let to = byte;
      for (let k = borders[i]; k < borders[i + 1]; k++) to += parse.len[k] || 1;
      const b = squeeze(data, matches, byte, to, countOf(parse, borders[i], borders[i + 1]), rounds);
      next.push(b); total += b.bits; byte = to;
    }
    if (total >= bits) break;
    blocks = next; bits = total;
    const count = blocks.reduce((n, b) => n + b.parse.count, 0);
    parse = { len: new Uint16Array(count), dist: new Uint16Array(count), count };
    let k = 0;
    for (const b of blocks) { parse.len.set(b.parse.len, k); parse.dist.set(b.parse.dist, k); k += b.parse.count; }
  }

  const out = Buffer.alloc(Math.ceil(bits / 8) + 32);
  // No name, no time, and the same system byte everywhere.
  out.set([0x1f, 0x8b, 8, 0, 0, 0, 0, 0, 2, 0xff]);
  let at = 10, held = 0, have = 0;
  const put = (v, n) => { held |= v << have; have += n; while (have >= 8) { out[at++] = held & 255; held >>>= 8; have -= 8; } };
  blocks.forEach(({ block: b, parse: p }, i) => {
    put(i === blocks.length - 1 ? 1 : 0, 1); put(2, 2);
    const { table: t, ll, dl } = b, cc = codes(t.cl), lc = codes(ll), dc = codes(dl);
    put(t.hl - 257, 5); put(t.hd - 1, 5); put(t.hc - 4, 4);
    for (let k = 0; k < t.hc; k++) put(t.cl[ORDER[k]], 3);
    for (const [s, x, n] of t.seq) { put(cc[s], t.cl[s]); if (n) put(x, n); }
    for (let k = 0; k < p.count; k++) {
      const l = p.len[k], d = p.dist[k];
      if (!l) { put(lc[d], ll[d]); continue; }
      const s = lenSym[l], q = distSym[d];
      put(lc[257 + s], ll[257 + s]); if (LEN_BITS[s]) put(l - LEN_BASE[s], LEN_BITS[s]);
      put(dc[q], dl[q]); if (DIST_BITS[q]) put(d - DIST_BASE[q], DIST_BITS[q]);
    }
    put(lc[256], ll[256]);
  });
  if (have) out[at++] = held & 255;
  out.writeUInt32LE(zlib.crc32(data), at); out.writeUInt32LE(data.length >>> 0, at + 4);
  return out.subarray(0, at + 8);
}

module.exports = { denseGzip };
