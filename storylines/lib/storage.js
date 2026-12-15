// Supabase Storage helpers for filing artifacts.
// Bucket `filings` (private), objects keyed by content hash so uploads are
// idempotent and versions are immutable:
//   raw/{sha256}.html            raw EDGAR bytes
//   normalized/{sha256}.txt      normalized text with <h_synth> markers
// URLs stored on filing_versions use the scheme storage://filings/<path>.

const BUCKET = 'filings';

function storageUrl(path) {
  return `storage://${BUCKET}/${path}`;
}

function parseStorageUrl(url) {
  const m = /^storage:\/\/([^/]+)\/(.+)$/.exec(url || '');
  if (!m) throw new Error(`Not a storage:// URL: ${url}`);
  return { bucket: m[1], path: m[2] };
}

async function ensureBucket(client) {
  const { data, error } = await client.storage.getBucket(BUCKET);
  if (data) return;
  if (error && !/not found/i.test(error.message || '')) {
    // some client versions return a generic error for missing buckets; try create anyway
  }
  const { error: createErr } = await client.storage.createBucket(BUCKET, { public: false });
  if (createErr && !/already exists/i.test(createErr.message || '')) {
    throw new Error(`Failed to create bucket ${BUCKET}: ${createErr.message}`);
  }
}

async function uploadText(client, path, content, contentType) {
  const { error } = await client.storage
    .from(BUCKET)
    .upload(path, Buffer.from(content, 'utf8'), { contentType, upsert: true });
  if (error) throw new Error(`Storage upload failed for ${path}: ${error.message}`);
  return storageUrl(path);
}

async function uploadRawHtml(client, contentHash, html) {
  return uploadText(client, `raw/${contentHash}.html`, html, 'text/html; charset=utf-8');
}

async function uploadNormalizedText(client, contentHash, text) {
  return uploadText(client, `normalized/${contentHash}.txt`, text, 'text/plain; charset=utf-8');
}

/** Download a storage:// URL as utf8 text (WP3 uses this to read normalized text). */
async function readStoredText(client, url) {
  const { bucket, path } = parseStorageUrl(url);
  const { data, error } = await client.storage.from(bucket).download(path);
  if (error) throw new Error(`Storage download failed for ${url}: ${error.message}`);
  return Buffer.from(await data.arrayBuffer()).toString('utf8');
}

module.exports = {
  BUCKET,
  storageUrl,
  parseStorageUrl,
  ensureBucket,
  uploadRawHtml,
  uploadNormalizedText,
  readStoredText,
};
