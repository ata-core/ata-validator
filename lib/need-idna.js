'use strict';

// What the 2.0 Validator asks before it takes `idn-hostname` or `idn-email`
// as a check (lib/engine-full.js, lib/validator-full.js, lib/core/). Where
// IDNA2008 is absent, which is every browser and worker bundle whose page did
// not import `ata-validator/idna` (lib/idna.browser.js, `none`), the schema is
// refused by name, never answered without the check. `formats` is the
// caller's: a function it gives for the name is the check, as for every
// format, and nothing is refused. Not asked with `assertFormat: false`, where
// a format is an annotation.
//
// Asked each time a validator is built, and the stand-in looks for the
// registration again each time (lib/idna.browser.js): a validator refused
// before `ata-validator/idna` was imported is built on its first call after
// it, and one built before it on a plain `hostname` checks `xn--` names from
// then on.
//
// The plugin's core has the same function beside its copy of idna()
// (lib/fmt/idna.js, lib/features/formats.js), written there from this text by
// scripts/gen-group-copies.js, and reads it as the `idna` of the feature that
// registered the check (lib/groups.js).
const { idna } = require('./formats-full');

function needIdna (name, formats) {
  if (!(formats && Object.hasOwn(formats, name) && typeof formats[name] === 'function') && idna().none) throw new Error('ata2: format ' + name + ", import 'ata-validator/idna'");
}

module.exports = { needIdna };
