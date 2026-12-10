// 2.0 browser and worker entry, what the `browser`, `workerd` and
// `edge-light` conditions resolve: the Validator on the web engine
// (lib/core/entry.mjs, lib/core/web.mjs). Its first load is the engine. A
// schema that names a format, a default, uniqueItems, a reference to a
// meta-schema or a pattern for the linear engine needs that piece registered,
// `Validator.use(...)` with imports from `ata-validator/features/<name>`, or
// fetched for it by `load` of `ata-validator/load`. Without the piece the
// schema is refused with an "ata2:" Error on its first call. The same files
// are `ata-validator/v2` under every condition. defineSchema is the authoring
// helper of the Node entry, identity at run time, so a module shared by a
// server and a page can import it from either.
export { Validator } from './lib/core/entry.mjs';
export { defineSchema } from './lib/schema-helpers.mjs';
