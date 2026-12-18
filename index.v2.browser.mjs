// 2.0 browser and worker entry, what the `browser`, `workerd` and
// `edge-light` conditions resolve, and `ata-validator/v2` everywhere: the
// Validator on the keyword-table core (lib/core/table/entry.mjs) with nothing
// registered. A schema that needs a piece the page did not register (a
// pattern, a format, uniqueItems, an object or array enum, a reference into
// another resource, an older dialect's spelling) is refused at its first call
// with an Error naming the piece: `ata2: <what> needs
// 'ata-validator/features/<name>'`. Validator.use(piece) registers one;
// `ata-validator/load` fetches them for a schema that arrives at run time.
export { Validator } from './lib/core/table/entry.mjs';
export { defineSchema } from './lib/schema-helpers.mjs';
