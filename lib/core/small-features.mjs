// featuresFor() of 2.0.0-rc.1: the features a schema needs on its small core
// (lib/validator-small.js), by their require() names. Not in the package:
// the tests and the gate paths of that core read it, until they go with it.
// ata-validator/features is the table core's (lib/core/table/features.mjs).
import small from '../validator-small.js';
import d7 from '../features/draft7.js';
import ms from '../features/metaschemas.js';
import fo from '../features/formatsOff.js';
import groups from '../groups.js';
import { joinFeatures } from './table/join.mjs';

// What _build is handed for each feature a question asks for. It stops
// before it builds the engine, so a feature whose code only runs after that
// is a stand-in: the passes it builds and the functions it hands over are
// not called.
const NONE = () => null;
const ALL = {
  draft7: d7.draft7, metaschemas: ms.metaschemas, formatsOff: fo.formatsOff,
  defaults: { buildDefaultsApplier: NONE }, coerceTypes: { build: NONE }, removeAdditional: { build: NONE },
  errorMessage: {}, verbose: {}, richErrors: {}, codegen: {}, formats: {}, uri: {}, uniqueItems: {}, branchCollapse: {}, patterns: {},
};

// The features a Validator built from `schema` with `options`, and given
// `schemas` through addSchema(), needs registered. Asked by the same code
// that refuses a schema at run time (lib/validator-small.js), so a
// Validator with exactly these features takes the schema, and one without
// any of them refuses it. Throws where any Validator would refuse the schema
// for another reason. It never names standardSchema (`~standard`): no schema
// says whether its validator reaches a Standard Schema consumer, so the
// caller that hands it to one (the build plugin, from its reading of the
// code) registers standardSchema itself.
export function featuresFor (schema, options, schemas) {
  const got = new Set();
  // patternFallback is an option the Validator does not know until its
  // feature is registered (lib/features/patternFallback.js), so it is named
  // here and left out of what the Validator is asked: any value but
  // 'platform' needs the feature. What the feature would refuse the schema
  // for ('reject' and a pattern outside the linear engine) is not asked.
  if (options && options.patternFallback !== undefined) {
    if (options.patternFallback !== 'platform') got.add('patternFallback');
    options = { ...options };
    delete options.patternFallback;
  }
  small._probe({ all: ALL, got });
  try {
    const v = new small.Validator(schema, options);
    if (schemas) for (const s of schemas) v.addSchema(s);
    v._build();
  } finally { small._probe(null); }
  return joinFeatures([...got]);
}
