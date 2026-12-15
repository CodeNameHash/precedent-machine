'use strict';
const assert = require('node:assert/strict');
const { prepare } = require('./run-normal-development-run.cjs');
if (require.main === module) {
  const [sourceDirectory, directory, baselineFile, ...extra] = process.argv.slice(2);
  assert(sourceDirectory && directory && baselineFile && extra.length === 0,
    'Usage: node prepare-normal-development-run.cjs SOURCE_DIRECTORY NEW_DIRECTORY SETTINGS_BASELINE');
  prepare({ sourceDirectory, directory, baselineFile }).then(result => console.log(JSON.stringify(result)))
    .catch(error => { console.error(error.stack); process.exitCode = 1; });
}
