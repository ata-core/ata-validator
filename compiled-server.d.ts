// ata-validator/compiled-server: what the modules of `serverModuleFor`
// (ata-validator/build) import. Written for them, not called by hand.
import type { ValidationResult } from './index.js';

export function server(verdict: (data: unknown) => boolean, parts: {
  plain: boolean;
  noPairs: boolean;
  schema: () => object;
  errors: (helpers: object) => unknown;
  issues: ((helpers: object) => unknown) | null;
  more: ((data: unknown) => object[] | null) | null;
}): {
  validate(data: unknown): ValidationResult;
  standard(value: unknown): { value: unknown } | { issues: { message: string; path: readonly PropertyKey[] }[] };
};
