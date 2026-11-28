'use strict';

// Browser and edge builds leave the IDNA2008 checks out (2.7 KB gzipped)
// unless the page imports `ata-validator/idna`, which registers
// lib/idna-impl.js here. The code generator writes this function's source
// into the code it builds in the page, so it finds the registration the same
// way. Bundlers reach this file through the `#idna` entry of package.json
// `imports` (the workerd, edge-light and browser conditions), and through
// the `browser` field where a file still names lib/idna.js.
//
// Without the import nothing here answers true for a name it cannot verify:
// a wrong rejection is seen, a wrong acceptance is not. A hostname is held
// to the letters-digits-hyphens rule, and one with hyphens in the third and
// fourth places of a label (`xn--`), which only IDNA2008 can tell from an
// invalid one, is rejected. An `idn-hostname` is rejected whatever it is.
// Both answered true before 2.0. `none` says the checks are absent: the 2.0
// Validator refuses a schema that asserts `idn-hostname` or `idn-email`
// where it is set (lib/need-idna.js), so it never reaches the second answer;
// the 1.x Validator (ata-validator/v1 in a browser bundle) does.
function __ataIdna () {
  const real = globalThis[Symbol.for('ata-validator.idna')];
  return typeof real === 'function' ? real() : { hostnameLabels: () => false, idnHostname: () => false, none: true };
}

module.exports = { __ataIdna };
