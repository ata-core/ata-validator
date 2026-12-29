// Types of the 2.0 entry: what `ata-validator` resolves to under the
// `browser`, `workerd` and `edge-light` conditions (index.v2.browser.mjs, every
// piece registered but patternFallback), `ata-validator/v2` under every
// condition (index.v2.small.mjs, nothing registered) and
// `ata-validator/v2/plugin-core`, the same Validator. "Needs
// Validator.use(...)" below is for the last two. Two
// exports, Validator and defineSchema. `ata-validator/v2/verdict-core` is
// typed by index.v2.edge.d.ts, Validator alone. The Node entries are
// described by index.d.ts, and the same Validator as 1.x under every
// condition by `ata-validator/v1`.

import type { FormatChecker, Infer, JSONSchema, StandardSchemaV1Props, ValidationError, ValidationResult } from './index.js';
import type { Feature } from './features/index.js';
import type { PatternFallback } from './features/patternFallback.js';

export type { FormatChecker, Infer, JSONSchema, StandardSchemaV1Props, ValidationError, ValidationResult };
export type { Feature, FeatureName } from './features/index.js';

/**
 * The options the 2.0 Validator knows. Any other key whose value is not
 * `undefined` is refused by the constructor with `ata2: option <name>`. An
 * option that needs a piece the page did not register is refused with
 * `ata2: option <name> needs 'ata-validator/features/<piece>'`. The root import
 * registers every piece but `patternFallback`; "needs" below is for
 * `ata-validator/v2`.
 */
export interface ValidatorOptions {
  /** Needs `Validator.use(coerceTypes)`, from `ata-validator/features/coerceTypes`. */
  coerceTypes?: boolean | 'array';
  /** Needs `Validator.use(removeAdditional)`, from `ata-validator/features/removeAdditional`. */
  removeAdditional?: boolean | 'all' | 'failing';
  /**
   * When true, missing properties are filled in from their `default` before
   * validation, which needs `Validator.use(defaults)`, from
   * `ata-validator/features/defaults`. Left out or false, a `default` is an
   * annotation and nothing is filled, on this entry as on the Node entries.
   */
  useDefaults?: boolean;
  /**
   * When true (default), `format` is asserted. Set to false to treat it as an
   * annotation, which needs `Validator.use(formatsOff)`. While formats are
   * asserted, a schema with `idn-hostname` or `idn-email` is refused with
   * `ata2: format <name> needs 'ata-validator/idna'` unless the bundle
   * imports `ata-validator/idna` or `formats` has a function for the name.
   */
  assertFormat?: boolean;
  /** Documents a reference may name, by `$id`. Needs `Validator.use(resources)`, from `ata-validator/features/resources`. */
  schemas?: Record<string, object> | object[];
  /** Custom format checkers, by the name a schema's `format` uses. */
  formats?: Record<string, FormatChecker>;
  /**
   * `parentSchema`, `schema` and `data` on each error. Needs
   * `Validator.use(verbose)`, from `ata-validator/features/verbose`.
   */
  verbose?: boolean;
  /** The URI the schema was retrieved from, for a schema that declares no `$id`. Needs `Validator.use(resources)`. */
  baseURI?: string;
  /** When true, validate() returns a shared frozen result on the first failure. Needs `Validator.use(abortEarly)`. */
  abortEarly?: boolean;
  /**
   * `true` asks for the rich error fields (`code`, `docUrl`, `expected`,
   * `received` and the others) and needs `Validator.use(richErrors)`, from
   * `ata-validator/features/richErrors`. Left out, errors are rich where that
   * feature is registered and have the five plain fields where it is not.
   * `false` gives the plain fields either way.
   */
  richErrors?: boolean;
  /**
   * What a pattern ata cannot show to run in linear time gets, for schemas that
   * come from others: `'reject'` refuses the schema at the validator's first
   * use and in `addSchema()`, a function answers for the pattern. Needs
   * `Validator.use(patternFallback)`, from
   * `ata-validator/features/patternFallback`, and without it is refused with
   * `ata2: option patternFallback`.
   */
  patternFallback?: PatternFallback;
}

/** Instance surface of the 2.0 Validator. */
export interface Validator<T = unknown> {
  /** Add a schema to the registry for cross-schema `$ref` resolution, before the first call. */
  addSchema(schema: object): void;
  /** Validate data, returns the result with errors. Applies defaults. */
  validate(data: unknown): ValidationResult<T>;
  /** Boolean check, no error collection. */
  isValidObject(data: unknown): data is T;
  /** Validate a JSON string, parsed with JSON.parse. */
  validateJSON(jsonString: string): ValidationResult<T>;
  /** Boolean check for a JSON string. */
  isValidJSON(jsonString: string): boolean;
  /** Standard Schema V1 interface. */
  readonly '~standard': StandardSchemaV1Props<T>;
}

/** Constructor and statics of the 2.0 {@link Validator}. */
export interface ValidatorConstructor {
  /** Construct from a JSON Schema literal; the validated data type is inferred. */
  new <const S extends JSONSchema>(schema: S, options?: ValidatorOptions): Validator<Infer<S>>;
  /** Construct from a plain object or string schema, or with an explicit data type. */
  new <T = unknown>(schema: object | string | boolean, options?: ValidatorOptions): Validator<T>;
  /**
   * Register pieces for every Validator of the bundle, each imported from
   * `ata-validator/features/<name>`: `pattern`, `patterns`, `deepEqual`,
   * `uniqueItems`, `more`, `unevaluated`, `dynamic`, `resources`, `draft7`,
   * `metaschemas`, `formats`, `uri` (or one format's own file), `defaults` and
   * the options' pieces. A validator that needs one that is not registered
   * throws `ata2: <what> needs 'ata-validator/features/<name>'` on its first
   * call. `load` of `ata-validator/load` fetches the pieces a schema names
   * instead, and featuresFor() of `ata-validator/features` lists them.
   *
   * Three pieces change what a rejection reports, and no schema needs them:
   * `order` (errors in the order of the schema, as on 2.0.0-rc.1), `branches`
   * (the closest branch's errors under a failed anyOf or oneOf) and `lax` (a
   * reference that names nothing fails where it stands instead of refusing the
   * schema). A feature in its require() form is refused by name: import it.
   */
  use(...features: Feature[]): ValidatorConstructor;
  readonly prototype: Validator;
}

export const Validator: ValidatorConstructor;

/**
 * Authoring helper for writing a JSON Schema inline in TypeScript, the same
 * function the Node entry exports. Returns the schema unchanged at run time;
 * it applies the {@link JSONSchema} type for keyword completion and an error
 * on a malformed value, and the `const` type parameter keeps the literal shape
 * for {@link Infer}. A page that imports it adds no bytes to its bundle.
 *
 * ```ts
 * import { defineSchema, Validator } from 'ata-validator/v2';
 *
 * const user = defineSchema({
 *   type: 'object',
 *   properties: { id: { type: 'integer', minimum: 1 } },
 *   required: ['id'],
 * });
 * const v = new Validator(user);
 * ```
 */
export declare function defineSchema<const S extends JSONSchema>(schema: S): S;
