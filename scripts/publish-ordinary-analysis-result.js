#!/usr/bin/env node
'use strict';

const { createOrdinaryAnalysisResultPublisher } = require('../lib/server/ordinary-analysis-result-publisher');

async function main(argv = process.argv.slice(2), { env = process.env, stdout = process.stdout,
  publisherFactory = createOrdinaryAnalysisResultPublisher } = {}) {
  if (!Array.isArray(argv) || argv.length !== 2 || argv[0] !== '--job-id'
    || typeof argv[1] !== 'string' || !/^ordinary-analysis-job:[a-f0-9]{64}$/.test(argv[1])) {
    throw new Error('ORDINARY_ANALYSIS_RESULT_PUBLISHER_ARGUMENT_INVALID');
  }
  const result = await publisherFactory({ env }).publish(argv[1]);
  const fields = ['state', 'ordinary_analysis_job_id', 'job_version', 'receipt_id',
    'analysis_run_id', 'analysis_snapshot_id', 'candidate_source_audit_id'];
  if (!result || Object.keys(result).sort().join(',') !== fields.sort().join(',')
    || result.state !== 'DELIVERED' || result.ordinary_analysis_job_id !== argv[1]
    || !Number.isSafeInteger(result.job_version) || result.job_version < 1
    || !/^ordinary-analysis-result-package-receipt:[a-f0-9]{64}$/.test(result.receipt_id || '')
    || !/^analysis-run:[a-f0-9]{64}$/.test(result.analysis_run_id || '')
    || !/^analysis-snapshot:[a-f0-9]{64}$/.test(result.analysis_snapshot_id || '')
    || !/^candidate-source-audit:[a-f0-9]{64}$/.test(result.candidate_source_audit_id || '')) {
    throw new Error('ORDINARY_ANALYSIS_RESULT_PUBLISHER_RESULT_INVALID');
  }
  stdout.write(`${JSON.stringify(result)}\n`);
  return result;
}

if (require.main === module) main().catch(() => {
  process.stderr.write('ORDINARY_ANALYSIS_RESULT_PUBLISHER_FAILED\n');
  process.exitCode = 1;
});

module.exports = { main };
