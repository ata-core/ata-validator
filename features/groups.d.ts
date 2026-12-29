// ata-validator/features/groups: the schema-decided pieces in one list, for a
// page that wants every schema answered: Validator.use(...all). Imported, the
// list holds every piece a schema can need on the browser and worker entry
// (formats, uri, draft7, defaults, uniqueItems, branchCollapse, patterns,
// pattern, deepEqual, more, unevaluated, dynamic, resources, metaschemas);
// required, the seven groups of 2.0.0-rc.1, as the Node 2.0 Validators take them.
import type { Feature } from './index.js';
export declare const all: readonly Feature[];
