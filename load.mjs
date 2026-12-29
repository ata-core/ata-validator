// ata-validator/load on Node: the Validator there carries every piece, so
// there is nothing to fetch. The browser and worker form is lib/core/load.mjs.
import { Validator } from './index.mjs';
export const load = async (schema, options) => new Validator(schema, options);
