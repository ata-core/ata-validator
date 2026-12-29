// The 2.0 Validator on the small engine with every schema-decided group
// wired in (lib/validator-full.js): every schema works as it does on the 1.x
// Validator, but one: a schema that asserts `idn-hostname` or `idn-email` is
// refused unless the bundle imports `ata-validator/idna` (lib/need-idna.js).
// It was the browser and worker entry until the web engine took that place
// (index.v2.browser.mjs over lib/core/table/entry.mjs), and is what the web engine
// is held to: scripts/gate.js and the tests compare the two. No export of the
// package names this file.
import full from './lib/validator-full.js';
export const Validator = full.Validator;
