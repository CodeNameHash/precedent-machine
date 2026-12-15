'use strict';

const { createClient } = require('@supabase/supabase-js');
const { loadOrdinaryAnalysisJobStoreConfig } = require('./ordinary-analysis-job-store');
const { MAX_FILE_BYTES: MAX_OBJECT_BYTES, MAX_RECEIPT_BYTES }
  = require('./ordinary-analysis-result-limits');
const { createPrivateVerifiedJsonStorage } = require('./private-verified-json-storage');

const RESULT_BUCKET = 'storylines-analysis-results';
const OBJECT_KEY = /^objects\/([a-f0-9]{64})\.json$/;
const RECEIPT_KEY = /^jobs\/[a-f0-9]{64}\/(?:0|[1-9][0-9]{0,14})\.json$/;

function failure(code) {
  return new Error(`ORDINARY_ANALYSIS_RESULT_STORAGE_${code}`);
}

function keyPolicy(key) {
  if (typeof key !== 'string') throw failure('KEY_INVALID');
  const object = OBJECT_KEY.exec(key);
  if (object) return { limit: MAX_OBJECT_BYTES, sha256: object[1] };
  if (RECEIPT_KEY.test(key)) return { limit: MAX_RECEIPT_BYTES };
  throw failure('KEY_INVALID');
}

function createSupabaseOrdinaryAnalysisResultStorage({ clientFactory = createClient,
  env = process.env } = {}) {
  const config = loadOrdinaryAnalysisJobStoreConfig(env);
  return createPrivateVerifiedJsonStorage({ config, clientFactory, bucketName: RESULT_BUCKET,
    bucketByteLimit: MAX_OBJECT_BYTES, keyPolicy, failure });
}

module.exports = { RESULT_BUCKET, MAX_OBJECT_BYTES, MAX_RECEIPT_BYTES,
  createSupabaseOrdinaryAnalysisResultStorage };
