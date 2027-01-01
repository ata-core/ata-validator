// ata-validator/features: featuresFor(), the pieces a schema needs on the 2.0
// Validator, by the names ata-validator/features/<name> exports them under,
// found as the first call finds them (lib/core/table/features.mjs), and
// joinFeatures(), which joins the answers for several schemas on one page
// (lib/core/table/join.mjs). And rootFeatures, the pieces the root import of a
// browser or worker bundle registers by itself.
export { featuresFor } from '../lib/core/table/features.mjs'
export { joinFeatures } from '../lib/core/table/join.mjs'
export { rootFeatures } from '../lib/core/table/root-features.mjs'
