'use strict';

// Makes the tarball that is published: what `npm pack` packs, with the
// nonessential comments and redundant whitespace removed from JavaScript and
// the `//` notes from declarations.
//
//   node scripts/pack-release.js --out <dir>     writes <dir>/<name>-<version>.tgz
//
// The publish job (.github/workflows/prebuild.yml) and the release assets
// (.github/workflows/release-assets.yml) both take the file from here. The
// working tree is only read: the files are packed, unpacked in a temporary
// directory, changed there and packed again.
//
// A comment goes by the position a parser (acorn) gives it. What a tool reads
// out of a comment stays: bundler annotations, legal comments, source map
// links, type directives and a #! line. A comment that had a line to itself
// takes the line with it.
//
// package.json goes without `scripts`, `devDependencies` and `files`, which
// npm reads in the repository and not in an installed package. A script npm
// runs when a user installs the package would stay.
//
// The tarball npm wrote is then written again: its files in an order that
// compresses better (scripts/tar-order.js), by a slower and denser gzip
// (scripts/dense-gzip.js). What is unpacked from it is the same.
//
// The file that was written is then unpacked and held against the first pack.
// Any of these stops the run, and no tarball is left in <dir>:
//   - a code file that does not parse;
//   - a token whose type, text or preceding line break differs, template text
//     included (the line break before a file's first token is not compared: a
//     leading comment had its own lines);
//   - a comment that should stay and did not, or stands elsewhere;
//   - another list of files, another mode, or another byte in a file that is
//     not code (README, LICENSE);
//   - a line of a declaration file that went and was not a `//` note, or a
//     block comment in one that differs;
//   - another package.json than the packed one without those fields, its
//     fields compared one by one, the order of the keys included;
//   - a file package.json names that is not in the tarball.

const { execSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const { reorder, members } = require('./tar-order.js');
const { denseGzip } = require('./dense-gzip.js');

const ROOT = path.join(__dirname, '..');
const CODE = /\.(?:js|mjs|cjs)$/;
// ECMAScript's line terminators: LF, CR, U+2028, U+2029.
const LINE = new RegExp('[' + String.fromCharCode(10, 13, 0x2028, 0x2029) + ']');

// Comments a tool reads. Each is recognized at the comment's start, where the
// tools look for it, except the legal tags, which bundlers accept anywhere.
const KEEP = [
  /^\s*[@#]__\w+__/, // @__PURE__, #__PURE__, @__NO_SIDE_EFFECTS__
  /^\s*(?:@vite-ignore\b|webpack[A-Z]\w*\s*:|turbopack[A-Z]\w*\s*:)/,
  /^\s*[@#]\s*source(?:Mapping)?URL=/,
  /^\s*@ts-/, /^\/\s*<(?:reference|amd-)/,
  /^!/, /@(?:license|preserve|copyright)\b/i,
];

function read(text, name) {
  const module = name.endsWith('.mjs');
  const tokens = [];
  const comments = [];
  require('acorn').parse(text, {
    ecmaVersion: 'latest',
    sourceType: module ? 'module' : 'script',
    allowReturnOutsideFunction: !module,
    allowHashBang: true,
    onToken: tokens,
    onComment: (block, value, start, end) => comments.push({
      start, end, text: text.slice(start, end),
      keep: (start === 0 && text.startsWith('#!')) || KEEP.some((re) => re.test(value)),
    }),
  });
  return { tokens, comments };
}

// The text without its comments.
function withoutComments(text, name) {
  const blank = (i) => text[i] === ' ' || text[i] === '\t';
  const breaks = (i) => i >= text.length || LINE.test(text[i]);
  let out = '';
  let at = 0;
  for (const c of read(text, name).comments) {
    if (c.keep) continue;
    let from = c.start;
    while (from > at && blank(from - 1)) from--;
    let to = c.end;
    while (blank(to)) to++;
    const opens = from === 0 || LINE.test(text[from - 1]);
    out += text.slice(at, from);
    if (opens && breaks(to)) {
      at = Math.min(to + (text[to] === '\r' && text[to + 1] === '\n' ? 2 : 1), text.length);
    } else if (breaks(to)) {
      at = to;
    } else {
      // Code follows on the line: its indentation, or what separates it from
      // the code before, which is a line break where the comment held one.
      out += opens ? text.slice(from, c.start) : LINE.test(c.text) ? '\n' : ' ';
      at = to;
    }
  }
  return out + text.slice(at);
}

// null when the two texts differ in comments that may go and in nothing else,
// otherwise what differs first.
function difference(before, after, name) {
  let a, b;
  try { a = read(before, name); } catch (e) { return `does not parse as packed: ${e.message}`; }
  try { b = read(after, name); } catch (e) { return `does not parse without its comments: ${e.message}`; }
  const list = (text, tokens) => tokens.map((t, i) => ({
    at: t.start,
    key: `${t.type.label} ${text.slice(t.start, t.end)}`,
    newLine: i > 0 && LINE.test(text.slice(tokens[i - 1].end, t.start)),
  }));
  const x = list(before, a.tokens), y = list(after, b.tokens);
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    if (x[i] && y[i] && x[i].key === y[i].key && x[i].newLine === y[i].newLine) continue;
    const line = before.slice(0, x[i] ? x[i].at : before.length).split('\n').length;
    return `token ${i} differs (line ${line} of the source): ${JSON.stringify(x[i])} became ${JSON.stringify(y[i])}`;
  }
  // Each comment that stays, with the number of the token it stands before.
  const kept = (comments, tokens) => {
    let t = 0;
    return comments.map((c) => { while (t < tokens.length && tokens[t].start < c.end) t++; return `${t} ${c.text}`; });
  };
  const p = kept(a.comments, a.tokens).filter((_, i) => a.comments[i].keep), q = kept(b.comments, b.tokens);
  const i = p.findIndex((c, n) => c !== q[n]);
  if (i !== -1 || p.length !== q.length) return `the comments that stay differ: ${JSON.stringify(p[i === -1 ? p.length : i])} became ${JSON.stringify(q[i === -1 ? p.length : i])}`;
  return null;
}

// Declarations lose the lines that hold a `//` comment and nothing else, which
// no editor shows. `/** */` stays, and so do `///` and `// @ts-` directives.
const TYPES = /\.d\.m?ts$/;
const NOTE = /^\s*\/\/(?!\/|\s*@)/;
function withoutNotes(text) {
  let block = false;
  return text.split('\n').filter((line) => {
    if (!block && NOTE.test(line)) return false;
    // Whether the line ends inside a block comment.
    for (const [m] of line.matchAll(/\/\*|\*\//g)) block = m === '/*';
    return true;
  }).join('\n');
}

// null when <after> is <before> less such lines: no other line went, and
// every block comment is as it was.
function typesDifference(before, after) {
  const y = after.split('\n');
  let n = 0;
  for (const line of before.split('\n')) {
    if (n < y.length && line === y[n]) n++;
    else if (!NOTE.test(line)) return `a line is gone or differs: ${JSON.stringify(line)}`;
  }
  if (n !== y.length) return `a line was added: ${JSON.stringify(y[n])}`;
  const blocks = (t) => (t.match(/\/\*[^]*?\*\//g) || []).join('\n');
  return blocks(before) === blocks(after) ? null : 'a block comment differs';
}

function filesOf(dir) {
  const out = [];
  (function walk(rel) {
    for (const e of fs.readdirSync(path.join(dir, rel), { withFileTypes: true })) {
      const f = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) walk(f);
      else if (e.isFile()) out.push(f);
      else throw new Error(`${f} is neither a file nor a directory`);
    }
  })('');
  return out.sort();
}

// The files package.json names one by one. `npm pack` leaves a missing one out
// without a word.
function namedFiles(pkg) {
  const named = new Set([pkg.main, pkg.module, pkg.types, ...Object.values(pkg.bin || {})].filter(Boolean));
  for (const f of pkg.files || []) if (!f.startsWith('!') && !f.endsWith('/')) named.add(f);
  (function walk(v) {
    if (typeof v === 'string') { if (!v.includes('*')) named.add(v); } else if (v) Object.values(v).forEach(walk);
  })(pkg.exports);
  for (const [k, v] of Object.entries(pkg.browser || {})) { if (k.startsWith('.')) named.add(k); if (v) named.add(v); }
  return [...named].map((f) => f.replace(/^\.\//, ''));
}

// package.json as it is published. The scripts named here are those npm runs in
// an install from the registry.
const HOOKS = ['preinstall', 'install', 'postinstall'];
function published(pkg) {
  const { scripts = {}, devDependencies, files, ...rest } = pkg;
  const hooks = HOOKS.filter((h) => scripts[h] !== undefined);
  if (hooks.length) rest.scripts = Object.fromEntries(hooks.map((h) => [h, scripts[h]]));
  return rest;
}
// One field a line.
const write = (pkg) => `{\n${Object.keys(pkg).map((k) => `${JSON.stringify(k)}:${JSON.stringify(pkg[k])}`).join(',\n')}\n}\n`;

// Every field of a published package.json that is not the packed one's.
function fields(before, after) {
  let have;
  try { have = JSON.parse(after); } catch (e) { return [`does not parse: ${e.message}`]; }
  const want = published(JSON.parse(before));
  const names = [...new Set([...Object.keys(want), ...Object.keys(have)])];
  // As text: the order of the conditions in `exports` decides what resolves.
  const found = names.filter((k) => JSON.stringify(want[k]) !== JSON.stringify(have[k])).map((k) => `${k} differs`);
  if (!found.length && Object.keys(want).join('\n') !== Object.keys(have).join('\n')) found.push('its fields are in another order');
  return found;
}

// Every way <after> is not <before> without its comments.
function problems(before, after) {
  const found = [];
  const x = filesOf(before), y = filesOf(after);
  const has = new Set(y), had = new Set(x);
  for (const f of x) if (!has.has(f)) found.push(`${f} is missing`);
  for (const f of y) if (!had.has(f)) found.push(`${f} was not packed from the tree`);
  for (const f of x) {
    if (!has.has(f)) continue;
    const a = fs.readFileSync(path.join(before, f)), b = fs.readFileSync(path.join(after, f));
    if (fs.statSync(path.join(before, f)).mode !== fs.statSync(path.join(after, f)).mode) found.push(`${f} has another mode`);
    if (f === 'package.json') { for (const d of fields(a.toString('utf8'), b.toString('utf8'))) found.push(`${f}: ${d}`); continue; }
    if (TYPES.test(f)) { const d = typesDifference(a.toString('utf8'), b.toString('utf8')); if (d !== null) found.push(`${f}: ${d}`); continue; }
    if (!CODE.test(f)) { if (!a.equals(b)) found.push(`${f} is not code and its bytes differ`); continue; }
    const d = difference(a.toString('utf8'), b.toString('utf8'), f);
    if (d !== null) found.push(`${f}: ${d}`);
  }
  if (!x.some((f) => CODE.test(f))) found.push('no code was packed');
  if (had.has('package.json')) {
    for (const f of namedFiles(JSON.parse(fs.readFileSync(path.join(before, 'package.json'), 'utf8')))) if (!has.has(f)) found.push(`package.json names ${f}, which is not in the tarball`);
  } else found.push('no package.json was packed');
  return found;
}

// Bun keeps the transpiled text of a file on disk from 4,096 bytes up and
// transpiles a smaller one at every start. These are read by every import
// of the package and fall under that without their comments, which made
// the import 0.15 to 0.2 ms slower, so line breaks at their end carry them there.
const CACHED = 4096;
const FILL = new Set(['lib/dialect.js', 'lib/keywords.js', 'lib/schema-scan.js', 'lib/validate-once.js']);
const fill = (text, f) => FILL.has(f) ? text + '\n'.repeat(Math.max(0, CACHED - Buffer.byteLength(text))) : text;

// Commands go through the shell (npm is npm.cmd on Windows) and carry no path:
// each runs in the directory it works on.
function npmPack(dir) {
  // --json is an array up to npm 11 and an object keyed by name from 12.
  const parsed = JSON.parse(execSync('npm pack --ignore-scripts --json', { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 1 << 26 }));
  const m = Array.isArray(parsed) ? parsed[0] : parsed[Object.keys(parsed)[0]];
  return { file: path.join(dir, m.filename), size: m.size, unpacked: m.unpackedSize, files: m.files.length };
}

// Writes a tarball's files again in fewer bytes. The new file has to unpack,
// by zlib, to the text that was packed into it.
function smaller(file) {
  const given = zlib.gunzipSync(fs.readFileSync(file));
  const tar = reorder(given);
  // Header and contents of every file, whatever place it has now.
  const list = (t) => members(t).files.map((f) => f.bytes.toString('latin1')).sort();
  const x = list(given), y = list(tar);
  if (tar.length !== given.length || x.length !== y.length || x.some((b, i) => b !== y[i])) throw new Error('the reordered tarball does not hold the files npm packed');
  const packed = denseGzip(tar);
  if (!zlib.gunzipSync(packed).equals(tar)) throw new Error('the denser gzip does not unpack to what was packed');
  fs.writeFileSync(file, packed);
  return packed.length;
}

// Unpacks a tarball into <dir> and returns the package's directory.
function unpack(tarball, dir) {
  fs.mkdirSync(dir, { recursive: true });
  fs.copyFileSync(tarball, path.join(dir, 'p.tgz'));
  execSync('tar -xzf p.tgz', { cwd: dir, stdio: ['ignore', 'ignore', 'pipe'] });
  fs.rmSync(path.join(dir, 'p.tgz'));
  return path.join(dir, 'package');
}

// Compact only gaps between tokens. Template text, continued strings,
// regexes and retained comments keep every byte. Keep one line break where
// there was one for ASI, and nested braces off column zero for the extractor
// in lib/aot-order.js.
function compact(text, name) {
  const { tokens, comments } = read(text, name);
  let out = '', end = 0, afterComment = false;
  for (const item of [...tokens, ...comments].sort((a, b) => a.start - b.start)) {
    const gap = text.slice(end, item.start);
    // A directive can refer to a neighboring line.
    if (afterComment || item.keep) out += gap;
    else if (gap) {
      const left = text[end - 1], right = text[item.start];
      if (LINE.test(gap)) {
        const [, line, indent] = /(\r\n|[\r\n\u2028\u2029])([^\S\r\n\u2028\u2029]*)$/.exec(gap);
        out += line + (right === '}' && indent ? ' ' : '');
      } else if (!/[(){}[\],;:]/.test(left) && !/[(){}[\],;:]/.test(right) &&
                 !(/[=<>!&|*?%+-]/.test(left) && /[\w$'"]/.test(right)) &&
                 !(/[\w$'"]/.test(left) && /[=<>!&|*?%+-]/.test(right))) {
        out += ' ';
      }
    }
    out += text.slice(item.start, item.end);
    end = item.end;
    afterComment = item.keep === true;
  }
  return out + text.slice(end);
}

// Writes the tarball into <out>. The rest is for the tests: `root` and `change`
// another tree, and a hand in the unpacked copy before it is packed again;
// `dense: false` leaves npm's order and gzip, which takes seconds less.
function packRelease(out, { root = ROOT, change, dense = true } = {}) {
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  const target = path.join(path.resolve(out), `${pkg.name.replace('@', '').replace('/', '-')}-${pkg.version}.tgz`);
  fs.rmSync(target, { force: true });
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ata-pack-'));
  try {
    const plainDir = path.join(tmp, 'plain');
    fs.mkdirSync(plainDir);
    // --pack-destination keeps the first tarball out of the tree.
    execSync(`npm pack --ignore-scripts --silent --pack-destination ${JSON.stringify(plainDir)}`, { cwd: root, stdio: ['ignore', 'ignore', 'pipe'] });
    const [plain] = fs.readdirSync(plainDir);
    const before = unpack(path.join(plainDir, plain), path.join(tmp, 'before'));
    const work = unpack(path.join(plainDir, plain), path.join(tmp, 'work'));
    for (const f of filesOf(work)) {
      const p = path.join(work, f);
      if (TYPES.test(f)) fs.writeFileSync(p, withoutNotes(fs.readFileSync(p, 'utf8')));
      if (!CODE.test(f)) continue;
      try { fs.writeFileSync(p, fill(compact(withoutComments(fs.readFileSync(p, 'utf8'), f), f), f)); } catch (e) { throw new Error(`${f}: ${e.message}`); }
    }
    const manifest = path.join(work, 'package.json');
    fs.writeFileSync(manifest, write(published(JSON.parse(fs.readFileSync(manifest, 'utf8')))));
    if (change) change(work);
    const packed = npmPack(work);
    if (dense) packed.size = smaller(packed.file);
    const found = problems(before, unpack(packed.file, path.join(tmp, 'after')));
    if (found.length) throw new Error(`the tarball is not the packed tree without its comments\n  ${found.join('\n  ')}`);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.copyFileSync(packed.file, target);
    return { ...packed, file: target, plainSize: fs.statSync(path.join(plainDir, plain)).size };
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

module.exports = { packRelease, unpack, withoutComments, withoutNotes, typesDifference, difference, filesOf, CODE };

if (require.main === module) {
  const i = process.argv.indexOf('--out');
  if (i === -1 || !process.argv[i + 1]) { console.error('usage: node scripts/pack-release.js --out <dir>'); process.exit(1); }
  try {
    const r = packRelease(process.argv[i + 1]);
    console.log(`${r.files} files, ${r.size} bytes packed (${r.plainSize} with comments), ${r.unpacked} bytes unpacked\n${r.file}`);
  } catch (e) {
    console.error(`pack-release: ${e.message}${e.stderr ? `\n${e.stderr}` : ''}`);
    process.exit(1);
  }
}
