// ata-validator/features/patternFallback: the patternFallback option, for a pattern ata cannot show to run in linear time.
import type { Feature } from './index.js';
export declare const patternFallback: Feature<'patternFallback'>;

/** The matcher a `patternFallback` function returns for one pattern. `test` must return a boolean. */
export interface PatternMatcher {
  test(input: string): boolean;
}
/**
 * Asked for a matcher for each pattern outside the linear-time engine, with
 * the pattern and the flags the platform RegExp would use (`'u'` where the
 * pattern is valid with it, else `''`): once per pattern of a validator, at the
 * validator's first use on the 2.0 entries and in the constructor on Node.
 * `load()` of `ata-validator/load` builds a validator again for each piece it
 * fetches, and can ask again.
 */
export type PatternFallbackFunction = (source: string, flags: string) => PatternMatcher;
/**
 * The values of the `patternFallback` option. `'platform'` (the default) runs
 * such a pattern on the platform RegExp, which can backtrack. `'reject'`
 * refuses the schema, naming the pattern and its location: on the 2.0 entries
 * the validator's first use and `addSchema()` throw, on Node the constructor
 * and `addSchema()`. A function answers for each such pattern. On the 2.0
 * entries the option needs `Validator.use(patternFallback)`, whatever its
 * value; on the browser and worker entry a schema with patterns needs the
 * `pattern` piece and, for one only the linear engine can judge, `patterns`.
 */
export type PatternFallback = 'platform' | 'reject' | PatternFallbackFunction;
