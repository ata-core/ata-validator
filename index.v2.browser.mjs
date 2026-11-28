// 2.0 browser and worker entry, what the `browser`, `workerd` and
// `edge-light` conditions resolve: the small Validator with every
// schema-decided group wired in (lib/validator-full.js), so every schema
// works as it does on the 1.x Validator, but one: a schema that asserts
// `idn-hostname` or `idn-email` is refused unless the bundle imports
// `ata-validator/idna` (lib/need-idna.js). The plugin's target, which
// registers only the groups a schema needs, is index.v2.core.mjs.
import full from './lib/validator-full.js';
export const Validator = full.Validator;
