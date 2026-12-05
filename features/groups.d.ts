// ata-validator/features/groups: every schema-decided group, as the full 2.0
// entries register them, for a caller of the small Validator that wants the
// entries' behaviour: Validator.use(...all).
import type { Feature } from './index.js';
export declare const all: readonly [
  Feature<'formats'>,
  Feature<'uri'>,
  Feature<'draft7'>,
  Feature<'defaults'>,
  Feature<'uniqueItems'>,
  Feature<'branchCollapse'>,
  Feature<'patterns'>,
];
