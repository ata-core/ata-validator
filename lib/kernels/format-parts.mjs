// Two pieces of expression shared by the small format checks
// (./formats-small.mjs) and the browser entry's own (lib/core/web-formats.mjs):
// a dotted IPv4 address, and a hostname label of 1 to 63 letters, digits and
// inner hyphens. A file of their own, so ./index.mjs, which re-exports
// ./formats-small.mjs, does not add them to ata-validator/kernels.
export const V4 = '(?:(?:25[0-5]|2[0-4]\\d|1\\d\\d|[1-9]?\\d)\\.){3}(?:25[0-5]|2[0-4]\\d|1\\d\\d|[1-9]?\\d)'
export const LABEL = '[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?'
