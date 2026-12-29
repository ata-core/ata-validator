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

// The search ends in another place whenever a file changes, 446,921 to 448,707
// bytes for the same package, and takes a minute. So the order it found is kept
// in scripts/tar-order.json and used as it is; a file the list does not name is
// put where it costs least. `node scripts/tar-order.js <tarball>` searches on
// from the order the tarball has and writes the list when it got smaller.
const LIST = require('path').join(__dirname, 'tar-order.json');

function reorder(tar, kept = require(LIST)) {
  const { files, tail } = members(tar);
  const place = new Map(kept.map((name, i) => ['package/' + name, i]));
  if (files.some((f) => place.has(f.name))) {
    const fresh = files.filter((f) => !place.has(f.name)).sort((a, b) => compare(a.name, b.name)).map((f) => f.bytes);
    const known = files.filter((f) => place.has(f.name)).sort((a, b) => place.get(a.name) - place.get(b.name)).map((f) => f.bytes);
    return Buffer.concat([...insert([...known, ...fresh], fresh), tail]);
  }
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
  // Two rounds, the smaller result kept. On trees a few hundred bytes apart one
  // round gave 447,523 to 448,707 bytes and two gave 446,921 to 447,425. The
  // second costs about 40 seconds.
  const first = settle(insert(order.map((i) => files[i].bytes))), second = settle(insert(first));
  return Buffer.concat([...(packed(second) < packed(first) ? second : first), tail]);
}

const packed = (list) => zlib.gzipSync(Buffer.concat(list), { level: 9 }).length;
const HISTORY = 32768, AHEAD = 16384;
const before = (list, i) => { let from = i; for (let n = 0; from > 0 && n < HISTORY;) n += list[--from].length; return Buffer.concat(list.slice(from, i)).subarray(-HISTORY); };
const following = (list, i) => { let to = i; for (let n = 0; to < list.length && n < AHEAD;) n += list[to++].length; return Buffer.concat(list.slice(i, to)).subarray(0, AHEAD); };
// The size of some files with what stands before them as the history.
const sized = (list, dictionary) => zlib.deflateRawSync(Buffer.concat(list), dictionary.length ? { level: 7, dictionary } : { level: 7 }).length;

// The chains weigh a file against one neighbor. Here each file is taken out
// once and put where it costs least, anywhere in the list, what it does to
// the text after it counted. A place is weighed in full only where a fast
// compression of the file alone comes near the best so far.
function insert(list, moved = list.slice()) {
  for (const file of moved) {
    const i = list.indexOf(file);
    const here = before(list, i), after = following(list, i + 1);
    let least = sized([file, after], here) - sized([after], here) - 8, place = -1;
    const rest = list.slice(0, i).concat(list.slice(i + 1));
    for (let j = 1; j <= rest.length; j++) {
      if (j === i) continue;
      const dictionary = before(rest, j);
      if (zlib.deflateRawSync(file, { level: 1, dictionary }).length >= least + (file.length > 4000 ? 300 : 60)) continue;
      const next = following(rest, j);
      const cost = sized([file, next], dictionary) - sized([next], dictionary);
      if (cost < least) { least = cost; place = j; }
    }
    if (place >= 0) { rest.splice(place, 0, file); list = rest; }
  }
  return list;
}

// Then a file moves a few places where that makes the text around it smaller.
// The distances were found by trying; the smallest whole order any round gave
// is kept.
function settle(list) {
  let best = list.slice(), low = packed(best);
  for (const width of [1, 3, 7, 13, 2, 5, 19, 1]) {
    for (let i = 0; i + width < list.length; i++) {
      const dictionary = before(list, i), after = following(list, i + width + 1);
      const sub = list.slice(i, i + width + 1), inner = sub.slice(1, -1), first = sub[0], last = sub[width];
      const ways = [sub, [...inner, last, first]];
      if (width > 1) ways.push([last, first, ...inner], [last, ...inner, first]);
      const cost = (l) => sized([...l, after], dictionary);
      let pick = sub, least = cost(sub);
      for (const w of ways.slice(1)) { const c = cost(w); if (c < least) { least = c; pick = w; } }
      list.splice(i, width + 1, ...pick);
    }
    const n = packed(list);
    if (n < low) { low = n; best = list.slice(); }
  }
  return best;
}

// Rounds until one makes nothing smaller.
function search(file) {
  const { files } = members(zlib.gunzipSync(require('fs').readFileSync(file)));
  const name = new Map(files.map((f) => [f.bytes, f.name.replace(/^package\//, '')]));
  let list = files.map((f) => f.bytes), low = packed(list);
  for (;;) {
    const next = settle(insert(list)), n = packed(next);
    if (n >= low) break;
    console.log(`${low} to ${n} bytes by zlib`);
    list = next; low = n;
    require('fs').writeFileSync(LIST, JSON.stringify(list.map((b) => name.get(b)), null, 0).replace(/,/g, ',\n') + '\n');
  }
}

module.exports = { reorder, members };
if (require.main === module) search(process.argv[2]);
