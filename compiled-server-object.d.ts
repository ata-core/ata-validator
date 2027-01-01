// ata-validator/compiled-server-object: the wrapper a bundler plugin puts
// around a module of `serverModuleFor` that is handed to other code.
import type { ValidationResult, Validator } from './index.js';

export function serverObject<T = unknown>(
  mod: { validate(data: unknown): ValidationResult; isValid(data: unknown): boolean },
  schema: object,
): Pick<Validator<T>, 'validate' | 'isValidObject' | '~standard'>;
