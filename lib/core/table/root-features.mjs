// The pieces lib/core/table/whole.mjs registers on the root import of a
// browser or worker bundle, by the names ata-validator/features/<name> exports
// them under. A list beside the registration, so that a build tool reads it
// without loading the engine; tests/test_root_common_set.mjs holds the two
// together.
export const rootFeatures = Object.freeze([
  'formatDate',
  'formatDateTime',
  'formatTime',
  'formatDuration',
  'formatEmail',
  'formatHostname',
  'formatIpv4',
  'formatIpv6',
  'formatUri',
  'formatUriReference',
  'formatRegex',
  'formatUuid',
  'formatUrl',
  'draft7',
  'defaults',
  'uniqueItems',
  'patterns',
  'pattern',
  'deepEqual',
  'more',
  'unevaluated',
  'dynamic',
  'resources',
  'branchCollapse',
  'errorCode',
  'formatsOff',
  'abortEarly',
  'order',
  'branches',
  'lax',
])
