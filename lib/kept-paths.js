'use strict'

// The paths of errors inside arrays, kept by index (keptPath in
// lib/js-compiler-errors.js). Apart from the generator, for the modules that
// carry its program and not the generator (lib/compiled-server.js).

// A path with indexes in it is put together once for each place and kept by
// index, up to KEPT of them: the same few come back with every document that
// fails there. Two paths that read the same share one record in a program.
const KEPT = 32
const row = () => new Array(KEPT).fill(null)
function at1 (site, i) {
  const { text } = site
  if (i >= KEPT) return site.far(text[0] + i + text[1])
  const kept = site.kept !== null ? site.kept : (site.kept = row())
  return kept[i] !== null ? kept[i] : (kept[i] = site.make(text[0] + i + text[1]))
}
function at2 (site, i, k) {
  const { text } = site
  if (i >= KEPT || k >= KEPT) return site.far(text[0] + i + text[1] + k + text[2])
  const kept = site.kept !== null ? site.kept : (site.kept = row())
  const line = kept[i] !== null ? kept[i] : (kept[i] = row())
  return line[k] !== null ? line[k] : (line[k] = site.make(text[0] + i + text[1] + k + text[2]))
}
function at3 (site, i, k, l) {
  const { text } = site
  return site.far(text[0] + i + text[1] + k + text[2] + l + text[3])
}
const BY_INDEX = [null, at1, at2, at3]

module.exports = { BY_INDEX }
