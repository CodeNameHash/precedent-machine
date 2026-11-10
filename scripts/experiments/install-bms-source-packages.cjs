'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { gzipSync, gunzipSync } = require('node:zlib');
const { loadLocalSourceBundle } = require('../../lib/storylines/local-source-bundle');
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const records = [];
for (const key of ['2seventy', 'karuna', 'mirati', 'rayzebio']) {
  const loaded = loadLocalSourceBundle({ directory: path.resolve(`.extract-runs/bms-${key}-source-20261110`) });
  const bytes = Buffer.from(JSON.stringify(loaded.bundle));
  const compressed = gzipSync(bytes, { level: 9 });
  const file = `server-data/acquisition-sources/${key}-${sha(bytes).slice(0, 16)}.json.gz`;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  if (fs.existsSync(file)) {
    if (sha(gunzipSync(fs.readFileSync(file))) !== sha(bytes)) throw Error('ACQUISITION_SOURCE_CHANGED');
  } else fs.writeFileSync(file, compressed, { flag: 'wx' });
  records.push({ key, path: file, encoding: 'gzip', sha256: sha(bytes), stored_sha256: sha(compressed),
    bytes: bytes.length, stored_bytes: compressed.length, source_bundle_id: loaded.bundle.bundle_id,
    transaction_id: loaded.bundle.transaction_id, source_unit_count: loaded.bundle.source_units.length,
    source_url: loaded.bundle.package_document.validated_final_url,
    canonical_sha256: loaded.bundle.package_document.canonical_sha256,
    scope: 'BACKGROUND_ONLY', human_review: 'NOT_REVIEWED', fact_acceptance: false });
}
const value = { schema: 'acquisition-source-packages/1', packages: records };
const file = 'server-data/acquisition-source-packages.json';
if (fs.existsSync(file)) {
  if (JSON.stringify(JSON.parse(fs.readFileSync(file))) !== JSON.stringify(value)) throw Error('ACQUISITION_SOURCE_INDEX_CHANGED');
} else fs.writeFileSync(file, JSON.stringify(value, null, 2) + '\n', { flag: 'wx' });
console.log(JSON.stringify(records.map(({ key, stored_bytes, source_unit_count }) => ({ key, stored_bytes, source_unit_count }))));
