'use strict';
// assertFormat: false: Validator.use(formatsOff).
const { formatsOff: build } = require('../format-off');
const always = () => true;
const NAMES = 'email date date-time time duration uuid ipv4 ipv6 hostname regex json-pointer relative-json-pointer uri-template idn-email idn-hostname uri uri-reference iri iri-reference url'.split(' ');

// On the web entry (lib/core/table/entry.mjs): the engine and every other feature
// read the schema and the documents with `format` taken out, so this runs
// before the others whatever the order of registration. The caller's own
// format functions are not handed over.
function web ({ BEFORE }) {
  BEFORE.unshift((v, b) => {
    if (v._options.assertFormat !== false) return;
    // The documents as the caller gave them, a list or by name, each with
    // its formats out.
    const list = b.schemas; const listed = Array.isArray(list);
    const [schema, map] = build(b.schema, list ? new Map(listed ? list.map((d, i) => [i, d]) : Object.entries(list)) : null, require('../core/pre').clone);
    b.schema = schema;
    if (map) {
      if (listed) b.schemas = [...map.values()];
      else { b.schemas = Object.create(null); for (const [k, d] of map) b.schemas[k] = d; }
    }
    // No format is left to check in these. The meta-schemas the engine adds
    // itself (the metaschemas feature) still name theirs, and the engine
    // refuses a schema whose text names an idn format it has no check for, so
    // every built-in name is handed a check that passes.
    b.formats = {};
    for (const n of NAMES) b.formats[n] = always;
  });
}

module.exports = { formatsOff: Object.freeze({ name: 'formatsOff', build, web }) };
