import type { Validator, ValidatorOptions } from './index.v2.js';
import type { Infer, JSONSchema } from './index.js';

/**
 * A validator for a schema that arrives at run time. In a browser or worker
 * bundle it starts from the engine alone (`ata-validator/v2`); `load` imports the
 * pieces this schema names (format checks, default filling, the duplicate
 * search, the meta-schemas, the linear pattern engine, IDNA2008) and the ones
 * its options need, registers them and resolves to the validator, built. `ata-validator/v2/load` does
 * this on every platform. `ata-validator/load` on Node resolves to
 * `new Validator(schema, options)` of the Node entry.
 */
export declare function load<const S extends JSONSchema>(schema: S, options?: ValidatorOptions): Promise<Validator<Infer<S>>>;
export declare function load<T = unknown>(schema: object | string | boolean, options?: ValidatorOptions): Promise<Validator<T>>;
