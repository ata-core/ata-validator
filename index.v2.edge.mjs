// The 2.0 Validator with the verdict core as a second engine
// (lib/core/feature.js): `ata-validator/v2/verdict-core`. No condition of
// the root import resolves here. Under `workerd` and `edge-light` the root
// is the browser entry (index.v2.browser.mjs), one engine
// with every piece. This entry is for a process that keeps its validators:
// the core answers a passing value several times faster once warm and holds
// less memory per schema (docs/v2-edge.md has the measurements). A class of
// its own, so a bundle that loads this entry and the browser entry leaves the
// browser entry's Validator on its one engine. Here the rich
// error fields and `verbose` come with Validator.use(richErrors) and
// Validator.use(verbose), as on ata-validator/v2; every schema-decided group is wired in
// (lib/validator-full.js).
import full from './lib/validator-full.js';
import core from './lib/core/feature.js';
export class Validator extends full.Validator {}
Validator.prototype.core = core;
