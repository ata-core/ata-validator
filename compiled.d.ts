// ata-validator/compiled: the wrapper a bundler plugin puts in place of
// `new Validator(schema)` for a schema known at build time.
import type { ValidationResult } from './index.js';

export interface CompiledModule {
  // A module's accepted result is frozen, so the array is read-only here;
  // under Bun's ahead-of-time compiler a type error fails the build.
  validate(data: unknown): { valid: boolean; errors: readonly unknown[] };
  isValid(data: unknown): boolean;
}

export interface CompiledValidator<T = unknown> {
  validate(data: unknown): ValidationResult<T>;
  isValidObject(data: unknown): data is T;
  validateJSON(json: string): { valid: boolean; errors: unknown[] };
  isValidJSON(json: string): boolean;
}

/** The Validator options `fromCompiled` reproduces. Any other option throws. */
export const COMPILED_OPTIONS: readonly ['useDefaults'];

export interface CompiledOptions {
  /** `true` fills each missing `default` before the check, as `new Validator(schema, { useDefaults: true })` does. Left out, the input is not changed. */
  useDefaults?: boolean;
}

export function fromCompiled<T = unknown>(mod: CompiledModule, schema: object, options?: CompiledOptions): CompiledValidator<T>;
