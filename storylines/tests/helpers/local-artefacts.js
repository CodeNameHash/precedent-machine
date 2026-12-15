'use strict';
// Some Sale Process tests read things that exist only on the owner's machine
// and are not in git:
//
//   - saved local runs under .extract-runs/ (model outputs, compiled readings,
//     recorded requests and responses), and
//   - the installed private reading package, which the runtime verifies with
//     exact file modes that git cannot carry.
//
// Where one is absent (CI, any clean clone) such a test skips and names what
// is missing. Where it is present the test runs exactly as before. Do not use
// these helpers for any other kind of failure: a test that fails for another
// reason must be fixed, not skipped.
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const STORYLINES_ROOT = path.resolve(__dirname, '..', '..');
const PRIVATE_READING_PACKAGE = '.extract-runs/inphi-reviewed-connected-private-20261028-v1';

function missingLocalPaths(paths) {
  return paths.filter((relative) => !fs.existsSync(path.resolve(STORYLINES_ROOT, relative)));
}

function localRunMissingReason(paths) {
  const missing = missingLocalPaths(paths);
  return missing.length ? `local run missing: ${missing.join(', ')}` : null;
}

// Inside a test: `if (skipWithoutLocalRun(t, '.extract-runs/<run>')) return;`
function skipWithoutLocalRun(t, ...paths) {
  const reason = localRunMissingReason(paths);
  if (!reason) return false;
  t.skip(reason);
  return true;
}

// Inside a test: `if (skipWithoutPrivatePackage(t)) return;`
function skipWithoutPrivatePackage(t) {
  if (!missingLocalPaths([PRIVATE_READING_PACKAGE]).length) return false;
  t.skip(`private reading package not installed: ${PRIVATE_READING_PACKAGE}`);
  return true;
}

// For a file that reads a local run while loading. At the top of the file,
// before the read: `if (skipFileWithoutLocalRun(__filename, '.extract-runs/<run>')) return;`
// It registers one skipped test in place of the file's tests.
function skipFileWithoutLocalRun(filename, ...paths) {
  const reason = localRunMissingReason(paths);
  if (!reason) return false;
  test(path.basename(filename), (t) => t.skip(reason));
  return true;
}

module.exports = {
  PRIVATE_READING_PACKAGE,
  skipWithoutLocalRun,
  skipWithoutPrivatePackage,
  skipFileWithoutLocalRun,
};
