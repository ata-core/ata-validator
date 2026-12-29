// ata-validator/kernels: what a module written by the IR backend
// (lib/ir/emit.mjs) imports. Each name is an export of its own, so a bundle
// keeps one copy of the helpers its modules use, however many modules there
// are, and none of the rest.
export * from './rt.mjs'
export * from './kernels.mjs'
export * from './formats.mjs'
export * from './fill.mjs'
export * from './table.mjs'
export * from './formats-small.mjs'
export * from './order.mjs'
export * from './closures.mjs'
// The linear-time pattern engine, for the patterns a module writer found the
// platform RegExp may not run in linear time. Nothing else here imports it,
// so a bundle whose modules do not name it carries none of it.
export { compileSafe } from './safe-re.mjs'
// The runner of a pattern table (lib/pattern-table-runner.js): a pattern the
// linear engine would run, written by the module writer as its automaton.
export { patternTable } from './pattern-table.mjs'
