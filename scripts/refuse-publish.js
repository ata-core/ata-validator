'use strict';

// prepublishOnly: npm runs it before it publishes a directory and not before
// it publishes a tarball. The package is published from the tarball
// scripts/pack-release.js makes, so a plain `npm publish` in a checkout, which
// would send the files with their comments and unchecked, stops here.
// `npm pack` does not run this.

const { name, version } = require('../package.json');

console.error(`This would publish the checkout as it is. Publish the tarball instead:

  npm run publish:check
  npm run pack:release
  npm publish ./release/${name}-${version}.tgz

.github/workflows/prebuild.yml does this for a GitHub release.`);
process.exit(1);
