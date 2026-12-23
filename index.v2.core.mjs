// The target the build plugin (@ata-project/unplugin) rewrites an import of
// the 2.0 browser entry to: the keyword-table core, the same module and the
// same registry as the browser entry (lib/core/table/entry.mjs), with nothing
// registered. The plugin
// adds Validator.use() of exactly the pieces featuresFor()
// (ata-validator/features) names for the schemas it reads. A schema that
// needs a piece this page was not given is refused at its first call with
// `ata2: <what> needs 'ata-validator/features/<name>'`.
export { Validator } from './lib/core/table/entry.mjs';
