'use strict';

// The members of a tarball in an order that compresses better: beside a file
// goes the one whose start repeats most of its end, since DEFLATE looks back
// 32 KB. Headers and contents are moved as they are. A tarball with anything
// but regular files under plain headers is refused, not guessed at.

const zlib = require('zlib');

const BLOCK = 512;
const text = (b) => { const end = b.indexOf(0); return b.toString('utf8', 0, end < 0 ? b.length : end); };

function members(tar) {
  const out = [], seen = new Set();
  let at = 0;
  while (at < tar.length && tar[at] !== 0) {
    const h = tar.subarray(at, at + BLOCK);
    const name = (text(h.subarray(345, 500)) + '/' + text(h.subarray(0, 100))).replace(/^\//, '');
    const type = h[156], octal = text(h.subarray(124, 136)).trim();
    if (text(h.subarray(257, 263)) !== 'ustar' || (type !== 0x30 && type !== 0) || !/^[0-7]+$/.test(octal)) throw new Error(`tar: ${JSON.stringify(name)} is not a regular file under a plain header`);
    if (seen.has(name)) throw new Error(`tar: ${name} is there twice`);
    seen.add(name);
    const end = at + BLOCK + Math.ceil(parseInt(octal, 8) / BLOCK) * BLOCK;
    if (end > tar.length) throw new Error(`tar: ${name} is cut short`);
    out.push({ name, bytes: tar.subarray(at, end) });
    at = end;
  }
  const tail = tar.subarray(at);
  if (tail.length < 2 * BLOCK || tail.some((b) => b !== 0)) throw new Error('tar: no plain end after the last file');
  return { files: out, tail };
}

// Names that belong together stand together before the search, and decide ties.
const key = (name) => { const s = name.toLowerCase().replace('/twins/', '/').replace(/\.(?:mjs|cjs|js)$/, ''); return s.slice(s.lastIndexOf('/') + 1) + '\0' + s; };
const compare = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

function reorder(tar) {
  const { files, tail } = members(tar);
  files.sort((a, b) => compare(key(a.name), key(b.name)) || compare(a.name, b.name));
  const n = files.length;
  const words = (b) => new Set(b.toString('latin1').match(/[A-Za-z_$][A-Za-z_$0-9]{3,}/g));
  const ends = files.map((f) => f.bytes.subarray(-32500)), starts = files.map((f) => f.bytes.subarray(0, 30000));
  const holders = new Map();
  files.forEach((f, i) => { for (const w of words(f.bytes.subarray(-30000))) { const l = holders.get(w); if (l) l.push(i); else holders.set(w, [i]); } });
  const size = (b, dictionary) => zlib.deflateRawSync(b, dictionary ? { level: 6, dictionary } : { level: 6 }).length;
  const pairs = [];
  for (let b = 0; b < n; b++) {
    const score = new Float64Array(n);
    for (const w of words(starts[b])) { const l = holders.get(w); if (l && l.length <= 55) for (const a of l) score[a] += 1 / l.length; }
    const near = new Set(Array.from(score.keys()).filter((a) => score[a] > 0).sort((x, y) => score[y] - score[x] || x - y).slice(0, 16));
    for (let a = Math.max(0, b - 4); a <= Math.min(n - 1, b + 4); a++) near.add(a);
    near.delete(b);
    const alone = size(starts[b]);
    for (const a of near) { const gain = alone - size(starts[b], ends[a]); if (gain > 0) pairs.push([gain, a, b]); }
  }
  // The largest gains first; a pair joins the end of one chain to the start
  // of another.
  pairs.sort((x, y) => y[0] - x[0] || x[1] - y[1] || x[2] - y[2]);
  const chain = files.map((_, i) => [i]);
  for (const [, a, b] of pairs) {
    const left = chain[a], right = chain[b];
    if (left === right || left[left.length - 1] !== a || right[0] !== b) continue;
    left.push(...right);
    for (const i of right) chain[i] = left;
  }
  const order = [];
  for (let i = 0; i < n; i++) if (chain[i][0] === i) order.push(...chain[i]);
  return Buffer.concat([...settle(order.map((i) => files[i].bytes)), tail]);
}

// The chains weigh a file against one neighbor. Here a file moves a few places
// where that makes the text around it smaller, with what stands before it as
// the history and what follows it counted. The distances were found by trying;
// the smallest whole order any round gave is kept.
function settle(list) {
  const whole = (l) => zlib.gzipSync(Buffer.concat(l), { level: 9 }).length;
  let best = list.slice(), low = whole(best);
  for (const width of [1, 3, 7, 13, 2, 5, 19, 1]) {
    for (let i = 0; i + width < list.length; i++) {
      let from = i, to = i + width + 1;
      for (let n = 0; from > 0 && n < 32768;) n += list[--from].length;
      for (let n = 0; to < list.length && n < 16384;) n += list[to++].length;
      const dictionary = Buffer.concat(list.slice(from, i)).subarray(-32768);
      const after = Buffer.concat(list.slice(i + width + 1, to)).subarray(0, 16384);
      const sub = list.slice(i, i + width + 1), inner = sub.slice(1, -1), first = sub[0], last = sub[width];
      const ways = [sub, [...inner, last, first]];
      if (width > 1) ways.push([last, first, ...inner], [last, ...inner, first]);
      const cost = (l) => zlib.deflateRawSync(Buffer.concat([...l, after]), dictionary.length ? { level: 7, dictionary } : { level: 7 }).length;
      let pick = sub, least = cost(sub);
      for (const w of ways.slice(1)) { const c = cost(w); if (c < least) { least = c; pick = w; } }
      list.splice(i, width + 1, ...pick);
    }
    const n = whole(list);
    if (n < low) { low = n; best = list.slice(); }
  }
  return best;
}

module.exports = { reorder, members };
