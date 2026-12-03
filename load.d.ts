import type { Validator, ValidatorOptions } from './index.v2.js';
import type { Infer, JSONSchema } from './index.js';

/**
 * A validator for a schema that arrives at run time. In a browser or worker
 * bundle the Validator's first load is the engine and the eight common format
 * checks; `load` imports the pieces this schema needs (other format checks,
 * default filling, the duplicate
 * search, the meta-schemas, the linear pattern engine, IDNA2008), registers
 * them and resolves to the validator, built. On Node it resolves to
 * `new Validator(schema, options)`.
 */
export declare function load<const S extends JSONSchema>(schema: S, options?: ValidatorOptions): Promise<Validator<Infer<S>>>;
export declare function load<T = unknown>(schema: object | string | boolean, options?: ValidatorOptions): Promise<Validator<T>>;
