'use strict';

// A browser build leaves the IDNA2008 checks out (2.7 KB gzipped) unless the
// page imports `ata-validator/idna`, which registers lib/idna-impl.js here.
// The 1.x edge entry registers it itself (lib/host.edge.js), so a Worker on
// `ata-validator/v1` checks both formats. The code generator writes this
// function's source into the code it builds in the page, so it finds the
// registration the same way.
//
// Two ways lead here. The 1.x files name lib/idna.js, which the package.json
// `browser` field maps to this file. The 2.0 entries carry no IDNA2008 in any
// build, so their files name this one exactly (lib/formats-full.js,
// lib/fmt/idna.js, lib/features/formats.js): a bundle of them holds the same
// files whether or not its bundler reads that field, and so does a process
// that loads them unbundled.
//
// Without a registration nothing here answers true for a name it cannot
// verify: a wrong rejection is seen, a wrong acceptance is not. A hostname is
// held to the letters-digits-hyphens rule, and one with hyphens in the third
// and fourth places of a label (`xn--`), which only IDNA2008 can tell from an
// invalid one, is rejected. An `idn-hostname` is rejected whatever it is.
// Both answered true before 2.0. `none` says the checks are absent: the 2.0
// Validator refuses a schema that asserts `idn-hostname` or `idn-email`
// where it is set (lib/need-idna.js), so it never reaches the second answer;
// the 1.x Validator (ata-validator/v1 in a browser bundle) does.
//
// The registration is looked for again with every name until it is found: a
// module that checks a hostname while it loads, before another module's
// `import 'ata-validator/idna'` has run, used to leave every later validator
// with the answers of the first look. What is handed out before then asks
// again on each call, so the callers keep one object (lib/formats.js idna()).
function __ataIdna () {
  let real = null;
  const found = () => {
    if (real === null) { const f = globalThis[Symbol.for('ata-validator.idna')]; if (typeof f === 'function') real = f(); }
    return real !== null;
  };
  return found() ? real : { hostnameLabels: (s) => found() && real.hostnameLabels(s), idnHostname: (s) => found() && real.idnHostname(s), get none () { return !found(); } };
}

module.exports = { __ataIdna };
