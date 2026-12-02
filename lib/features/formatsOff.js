'use strict';
// assertFormat: false: Validator.use(formatsOff).
const { formatsOff: build } = require('../format-off');
const always = () => true;

// On the web entry (lib/core/entry.mjs): the engine and every other feature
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
    // No format is left to check. The engine refuses a schema whose text
    // names an idn format it has no check for, and data may still hold those
    // words (a `const`), so it is handed a function for each, never called.
    b.formats = { 'idn-hostname': always, 'idn-email': always };
  });
}

module.exports = { formatsOff: Object.freeze({ name: 'formatsOff', build, web }) };
