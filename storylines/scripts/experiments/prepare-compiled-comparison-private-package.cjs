'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { isDeepStrictEqual } = require('node:util');
const { performance } = require('node:perf_hooks');
const { prepareCompiledComparisonAvailability } = require('../../lib/server/prepare-compiled-comparison-availability');
const { loadCompiledComparisonAvailability } = require('../../lib/server/compiled-comparison-availability');

async function main() {
  const rootDirectory = path.resolve(__dirname, '../../.extract-runs/saved-comparison-private-package-20261018');
  const relative = 'server-data/ordinary-analysis-comparison/compiled-availability.json';
  const target = path.join(rootDirectory, relative);
  if (fs.existsSync(target)) throw Error('COMPILED_COMPARISON_PACKAGE_EXISTS');
  const start = performance.now();
  const value = await prepareCompiledComparisonAvailability({ rootDirectory,
    configSha256: 'e1b148fcebcff0d6acaff257b9d917ce46078d9922b7dd67782f4405d31135d8' });
  const bytes = Buffer.from(JSON.stringify(value) + '\n');
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  fs.writeFileSync(target, bytes, { flag: 'wx', mode: 0o600 });
  const preparedMs = performance.now() - start;
  const readStart = performance.now();
  const result = loadCompiledComparisonAvailability({ rootDirectory, compiled: { path: relative, sha256 } });
  if (!isDeepStrictEqual(result, value.availability)) throw Error('COMPILED_COMPARISON_MISMATCH');
  console.log(JSON.stringify({ path: relative, sha256, bytes: bytes.length,
    preparation_ms: preparedMs, load_ms: performance.now() - readStart,
    state: result.state, comparison_enabled: result.comparison_enabled,
    eligible_deal_count: result.eligible_releases.length, calls: 0, publication: false }));
}

if (require.main === module) main().catch(error => { console.error(error.message); process.exitCode = 1; });
module.exports = { main };
