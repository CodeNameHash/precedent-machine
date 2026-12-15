'use strict';

const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { loadCompletedPackageDescriptors, verifyCompletedReadingPackage } = require('../lib/server/completed-reading-packages');

function filesUnder(directory) {
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
    const filename = path.join(directory, entry.name);
    assert(!entry.isSymbolicLink(), 'BUNDLE_DATA_SYMLINK_REFUSED');
    return entry.isDirectory() ? filesUnder(filename) : [filename];
  });
}

async function checkBundleSize({ repositoryRoot = process.cwd(), additionalPackages = 0 } = {}) {
  repositoryRoot = fs.realpathSync(repositoryRoot);
  assert(Number.isSafeInteger(additionalPackages) && additionalPackages >= 0, 'BUNDLE_PROJECTION_INVALID');
  const descriptors = loadCompletedPackageDescriptors({ repositoryRoot });
  const packages = [], requiredReadingFiles = new Set();
  for (const descriptor of descriptors) {
    await verifyCompletedReadingPackage({ repositoryRoot, descriptor });
    const files = filesUnder(path.join(repositoryRoot, descriptor.directory));
    for (const file of files) requiredReadingFiles.add(file);
    packages.push({ key: descriptor.key, bytes: files.reduce((sum, file) => sum + fs.statSync(file).size, 0) });
  }
  const dataFiles = filesUnder(path.join(repositoryRoot, 'server-data'));
  const hosted = path.join(repositoryRoot, 'server-data/secureworks-hosted');
  if (fs.existsSync(hosted)) for (const file of filesUnder(hosted)) requiredReadingFiles.add(file);
  const dataBytes = dataFiles.reduce((sum, file) => sum + fs.statSync(file).size, 0);
  const traces = [
    'pages/storylines/deals.js.nft.json', 'pages/storylines/deals/[dealId].js.nft.json',
    'pages/storylines/explore.js.nft.json', 'pages/api/storylines/registered-combined-reading-demand.js.nft.json',
    'pages/storylines/companies.js.nft.json', 'pages/storylines/companies/[companyId].js.nft.json',
    'pages/api/storylines/registered-combined-reading-search.js.nft.json',
    'pages/api/storylines/registered-combined-reading-notes.js.nft.json'
  ];
  const limitBytes = 250000000, reservedRuntimeBytes = 25000000;
  const projectedDataBytes = dataBytes + additionalPackages * Math.max(0, ...packages.map(row => row.bytes));
  const routes = [];
  for (const relative of traces) {
    // The build output belongs to the host application. When this module is
    // checked from inside the Precedent Machine repository, .next/ is one
    // level above the process-side root.
    const buildRoot = fs.existsSync(path.join(repositoryRoot, '.next')) ? repositoryRoot : path.dirname(repositoryRoot);
    const tracePath = path.join(buildRoot, '.next/server', relative);
    assert(fs.existsSync(tracePath), 'BUNDLE_BUILD_TRACE_REQUIRED: ' + relative);
    const trace = JSON.parse(fs.readFileSync(tracePath)), files = new Set(dataFiles);
    assert(Array.isArray(trace.files), 'BUNDLE_TRACE_INVALID');
    const tracedFiles = new Set(trace.files.map(file => path.resolve(path.dirname(tracePath), file)));
    for (const file of requiredReadingFiles) assert(tracedFiles.has(file),
      'BUNDLE_READING_FILE_MISSING: ' + relative + ': ' + path.relative(repositoryRoot, file));
    files.add(tracePath.slice(0, -9));
    for (const relativeFile of trace.files) files.add(path.resolve(path.dirname(tracePath), relativeFile));
    const bytes = [...files].reduce((sum, file) => sum + fs.statSync(file).size, 0);
    const projectedBytes = bytes + projectedDataBytes - dataBytes;
    assert(projectedBytes + reservedRuntimeBytes <= limitBytes, 'BUNDLE_SIZE_LIMIT_EXCEEDED: ' + relative);
    routes.push({ route: relative.replace('.nft.json', ''), bytes, projected_bytes: projectedBytes,
      headroom_bytes: limitBytes - reservedRuntimeBytes - projectedBytes });
  }
  return { state: 'WITHIN_STANDARD_LIMIT_WITH_RESERVED_RUNTIME', limit_bytes: limitBytes,
    reserved_runtime_bytes: reservedRuntimeBytes, data_bytes: dataBytes, packages,
    additional_packages_projection: additionalPackages,
    projection_basis: 'Each additional package is assumed to equal the largest installed package, not measured final output.', routes };
}

module.exports = { checkBundleSize };
if (require.main === module) {
  const flag = process.argv[2];
  assert(!flag || /^--additional-packages=\d+$/.test(flag), 'BUNDLE_FLAG_INVALID');
  checkBundleSize({ additionalPackages: flag ? Number(flag.split('=')[1]) : 0 })
    .then(value => console.log(JSON.stringify(value))).catch(error => { console.error(error.stack); process.exitCode = 1; });
}
