const fs = require('node:fs');
const { resolveWithinRoot, sha256 } = require('./programme-briefs');

function readFeatures(rootDir) {
  const bytes = fs.readFileSync(resolveWithinRoot(rootDir, 'docs/core/FEATURES.json'));
  return JSON.parse(bytes.toString('utf8'));
}

function readFeaturesWithDigest(rootDir) {
  const bytes = fs.readFileSync(resolveWithinRoot(rootDir, 'docs/core/FEATURES.json'));
  return {
    digest: sha256(bytes),
    features: JSON.parse(bytes.toString('utf8'))
  };
}

function buildFeatureSummary(rootDir) {
  const features = readFeatures(rootDir);
  const rows = Array.isArray(features?.features) ? features.features : [];
  const horizonCounts = {};
  const deliveryStatusCounts = {};
  for (const feature of rows) {
    const horizon = feature?.horizon || 'unknown';
    const delivery = feature?.delivery_status || 'unknown';
    horizonCounts[horizon] = (horizonCounts[horizon] || 0) + 1;
    deliveryStatusCounts[delivery] = (deliveryStatusCounts[delivery] || 0) + 1;
  }
  return {
    total: rows.length,
    horizonCounts,
    deliveryStatusCounts
  };
}

module.exports = {
  buildFeatureSummary,
  readFeatures,
  readFeaturesWithDigest
};
