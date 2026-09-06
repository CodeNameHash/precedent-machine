'use strict';

const { createClient } = require('@supabase/supabase-js');
const { loadOrdinaryAnalysisJobStoreConfig } = require('./ordinary-analysis-job-store');
const { createPrivateVerifiedJsonStorage } = require('./private-verified-json-storage');

const SHARED_SOURCE_BODY_BUCKET = 'shared-source-records';
const MAX_SHARED_SOURCE_BODY_BYTES = 50 * 1024 * 1024;
const OBJECT_KEY = /^objects\/([a-f0-9]{64})\.json$/;

function failure(code) { return new Error(`SHARED_SOURCE_BODY_STORAGE_${code}`); }
function keyPolicy(key) {
  if (typeof key !== 'string') throw failure('KEY_INVALID');
  const match = OBJECT_KEY.exec(key);
  if (!match) throw failure('KEY_INVALID');
  return { limit: MAX_SHARED_SOURCE_BODY_BYTES, sha256: match[1] };
}

function createSupabaseSharedSourceBodyStorage({ env = process.env,
  clientFactory = createClient } = {}) {
  const config = loadOrdinaryAnalysisJobStoreConfig(env);
  return createPrivateVerifiedJsonStorage({ config, clientFactory,
    bucketName: SHARED_SOURCE_BODY_BUCKET, bucketByteLimit: MAX_SHARED_SOURCE_BODY_BYTES,
    keyPolicy, failure });
}

module.exports = { SHARED_SOURCE_BODY_BUCKET, MAX_SHARED_SOURCE_BODY_BYTES,
  createSupabaseSharedSourceBodyStorage };
