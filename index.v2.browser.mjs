// 2.0 browser and worker entry, what the `browser`, `workerd` and
// `edge-light` conditions resolve: the Validator on the keyword-table core
// with every piece registered (lib/core/table/whole.mjs). It answers every
// schema and takes the options with the errors the Node entry gives, and
// generates no code. `ata-validator/v2` is the same class with nothing
// registered, for a page that names its pieces.
export { Validator } from './lib/core/table/whole.mjs';
export { defineSchema } from './lib/schema-helpers.mjs';
