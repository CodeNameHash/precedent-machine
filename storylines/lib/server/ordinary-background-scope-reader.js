'use strict';

async function readOrdinaryBackgroundRecordScope({ serving, result, jobId }) {
  if (typeof serving?.readBackgroundRecordScope === 'function') {
    const scoped = await serving.readBackgroundRecordScope({ job_id: jobId });
    if (scoped?.state !== 'HISTORICAL_NO_ATTACHMENT') return scoped;
  }
  return (await result()).readBackgroundRecordScope({ job_id: jobId });
}

module.exports = { readOrdinaryBackgroundRecordScope };
