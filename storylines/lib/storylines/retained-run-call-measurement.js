'use strict';
const crypto = require('node:crypto');
const { isDeepStrictEqual } = require('node:util');
const { contentId } = require('./phase0-analysis');
const { modelRequestDigest } = require('./phase1a-model-provider');
const { retainedRunMeasurementSummary } = require('./retained-run-measurement-summary');
const { createCodexCliModelProvider, parseCodexJsonLinesV1_2, describeCodexCliRequest,
  checkedHistoricalInvocationBase } = require('./codex-cli-model-provider');
const FIELDS = ['input_tokens', 'cached_input_tokens', 'cache_write_input_tokens',
  'output_tokens', 'reasoning_output_tokens'];
const PAUSE = 'LOCAL_RUN_PAUSED_BEFORE_NEXT_CALL';
function fail() { throw Error('RETAINED_RUN_CALL_MEASUREMENT_INVALID'); }
function stable(value) {
  if (Array.isArray(value)) return value.map(stable);
  if (value && typeof value === 'object') return Object.fromEntries(
    Object.keys(value).sort().map(key => [key, stable(value[key])]));
  return value;
}
function hash(value) {
  return crypto.createHash('sha256').update(typeof value === 'string'
    ? value : JSON.stringify(stable(value))).digest('hex');
}
function unique(rows, key) {
  if (!Array.isArray(rows) || rows.some(row => typeof row?.[key] !== 'string')
    || new Set(rows.map(row => row[key])).size !== rows.length) fail();
}
function duration(record, audit) {
  function auditTime(value) {
    if (typeof value !== 'string') return value;
    const parsed = Date.parse(value);
    if (!Number.isSafeInteger(parsed) || new Date(parsed).toISOString() !== value) fail();
    return parsed;
  }
  const start = audit ? auditTime(record.started_at) : record.started_at_ms;
  const end = audit ? auditTime(record.ended_at) : record.completed_at_ms;
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end < start
    || (!audit && record.elapsed_ms !== end - start)) fail();
  return end - start;
}
function extractionRecord(record, run) {
  if (record.analysis_run_id !== run.analysis_run_id
    || !['source-unit-extraction', 'section-reconciliation'].includes(record.purpose)
    || record.request?.purpose !== record.purpose
    || record.request_digest !== modelRequestDigest(record.request)
    || record.request.request_digest !== record.request_digest
    || !['COMPLETED', 'FAILED'].includes(record.status)) fail();
  const keys = ['analysis_run_id', 'purpose', 'request_digest', 'prompt_template_digest',
    'extraction_profile_version', 'source_unit_digest', 'status'];
  keys.push(...(record.status === 'COMPLETED' ? ['response_digest', 'response'] : ['error', 'attempt']));
  const body = Object.fromEntries(keys.map(key => [key, record[key]]));
  if (record.model_run_id !== contentId('model-run', body)
    || (record.status === 'COMPLETED'
      && record.response_digest !== contentId('model-response', record.response))) fail();
}
function auditRecord(record, run) {
  const { model_run_id, ...body } = record;
  if (!run || record.audit_run_id !== run.audit_run_id
    || !run.batch_ids.includes(record.audit_batch_id)
    || record.request?.purpose !== 'candidate-source-audit'
    || record.request?.audit_batch_id !== record.audit_batch_id
    || record.request?.request_digest !== record.request_digest
    || !['COMPLETED', 'FAILED'].includes(record.status)
    || model_run_id !== contentId('candidate-source-audit-model-run', body)
    || (record.status === 'COMPLETED'
      && record.response_digest !== contentId('model-response', record.raw_response))) fail();
}
function checkedJournal(record) {
  const { record_sha256, ...body } = record;
  if (record.schema !== 'storylines-codex-cli-response-journal/1.0.0'
    || Object.hasOwn(record, 'retry_of_attempt_id')
    || record_sha256 !== hash(body)
    || record.provider_invocation_digest !== hash(record.provider_invocation)
    || record.attempt_id !== 'codex-cli-attempt:' + hash({
      request_digest: record.request_digest, provider_invocation: record.provider_invocation })
    || !/^[a-f0-9]{64}$/.test(record.request_digest)
    || !['RECEIVED', 'TRANSPORT_FAILED'].includes(record.state)
    || !Array.isArray(record.validations)
    || record.validations.some(row => typeof row.parser_version !== 'string'
      || !['ACCEPTED', 'REFUSED'].includes(row.state))) fail();
  const response = record.state === 'RECEIVED' ? record.response : record.transport_failure;
  if (!response || (record.state === 'RECEIVED' && record.transport_failure !== null)
    || (record.state === 'TRANSPORT_FAILED' && record.response !== null)) fail();
  if (response.stdout != null && (typeof response.stdout !== 'string'
    || response.stdout_sha256 !== hash(response.stdout))) fail();
  if (response.final_response != null && (typeof response.final_response !== 'string'
    || response.final_response_sha256 !== hash(response.final_response))) fail();
  if (!['PRESENT', 'MISSING', 'INVALID_TYPE', 'LIMIT_EXCEEDED', 'IO_FAILURE']
    .includes(response.final_response_state)
    || (response.final_response_state === 'PRESENT') !== (response.final_response != null)
    || (response.final_response == null && response.final_response_sha256 != null)
    || (response.stdout == null && response.stdout_sha256 != null)
    || (response.exit_signal != null && !/^SIG[A-Z0-9]+$/.test(response.exit_signal))) fail();
  if (record.state === 'TRANSPORT_FAILED'
    && (typeof response.failure_code !== 'string'
      || !/^CODEX_CLI_[A-Z0-9_:]+$/.test(response.failure_code)
      || response.stdout === '')) fail();
  if (record.state === 'RECEIVED' && (typeof response.stdout !== 'string'
    || response.final_response_state === 'PRESENT' && typeof response.final_response !== 'string')) fail();
  return record;
}

function retainedRunCallMeasurement({ run, snapshot, modelRuns, journalRecords,
  providerOptions, historicalInvocationBase = null, sourceAuditRun = null, auditModelRuns = [] }) {
  const summary = retainedRunMeasurementSummary({ run, snapshot, sourceAuditRun });
  unique(modelRuns, 'model_run_id'); unique(auditModelRuns, 'model_run_id');
  unique(journalRecords, 'attempt_id');
  if (!providerOptions || Object.hasOwn(providerOptions, 'transport')
    || Object.hasOwn(providerOptions, 'journal') || Object.hasOwn(providerOptions, 'nativeFinalReader')) fail();
  let describe;
  if (historicalInvocationBase !== null) {
    let providerInvocationBase;
    try { providerInvocationBase = checkedHistoricalInvocationBase(historicalInvocationBase, providerOptions); }
    catch { fail(); }
    describe = request => {
      const result = describeCodexCliRequest(request, { providerInvocationBase,
        maxInputBytes: providerOptions.maxInputBytes });
      return { request_digest: result.requestIdentity, provider_invocation: result.providerInvocation };
    };
  } else {
    const provider = createCodexCliModelProvider({ ...providerOptions,
      transport: async () => { throw Error('MEASUREMENT_DISPATCH_FORBIDDEN'); } });
    describe = request => provider.describeRequestIdentity(request);
  }
  const journals = journalRecords.map(checkedJournal);
  const used = new Set(), records = [], pauses = [];
  for (const [rows, audit] of [[modelRuns, false], [auditModelRuns, true]]) {
    for (const record of rows) {
      if (audit) auditRecord(record, sourceAuditRun); else extractionRecord(record, run);
      const elapsed = duration(record, audit);
      const error = audit ? record.error_code : record.error;
      if (record.status === 'FAILED' && error === PAUSE) {
        if (audit || record.cost_usd !== 0 || record.provider !== 'unknown'
          || record.model !== 'unknown' || record.response != null) fail();
        pauses.push(record);
        continue;
      }
      const described = describe(record.request);
      const matches = journals.filter(j => j.request_digest === described.request_digest
        && isDeepStrictEqual(j.provider_invocation, described.provider_invocation));
      if (matches.length !== 1 || used.has(matches[0].attempt_id)) fail();
      const journal = matches[0]; used.add(journal.attempt_id);
      const response = audit ? record.raw_response : record.response;
      let parsed = null;
      if (journal.state === 'RECEIVED' && journal.response.exit_code === 0
        && journal.response.exit_signal === null && journal.response.exit_classification === null) {
        try {
          parsed = parseCodexJsonLinesV1_2(journal.response.stdout, {
            nativeFinalState: journal.response.final_response_state,
            nativeFinalResponse: journal.response.final_response
          });
        } catch { if (record.status === 'COMPLETED') fail(); }
      }
      if (record.status === 'COMPLETED') {
        if (!parsed || !response || !isDeepStrictEqual(parsed.output, response.output)
          || !isDeepStrictEqual(parsed.usage, response.usage)
          || response.provider !== 'codex-cli'
          || response.model !== journal.provider_invocation.requested_model
          || response.parameters?.actual_model_reporting !== 'NOT_REPORTED_BY_CLI'
          || !journal.validations.some(row => row.state === 'ACCEPTED')) fail();
      }
      records.push({ record, journal, parsed, elapsed, audit });
    }
  }
  if (used.size !== journals.length) fail();
  const totals = Object.fromEntries(FIELDS.map(key => [key, 0]));
  for (const row of records.filter(row => row.parsed)) {
    for (const key of FIELDS) {
      totals[key] += row.parsed.usage[key];
      if (!Number.isSafeInteger(totals[key])) fail();
    }
  }
  const completed = records.filter(row => row.record.status === 'COMPLETED');
  const candidates = Object.values(run.unit_results).flatMap(unit => unit.candidates);
  const dispositions = { total_candidates: candidates.length, resolved: 0, review_queue: 0, open_world: 0,
    other: 0, review_queue_reasons: {} };
  for (const candidate of candidates) {
    if (candidate.disposition === 'resolved') dispositions.resolved++;
    else if (candidate.disposition === 'review_queue') {
      dispositions.review_queue++;
      const reason = candidate.disposition_reason || 'UNSPECIFIED';
      dispositions.review_queue_reasons[reason] = (dispositions.review_queue_reasons[reason] || 0) + 1;
    } else if (candidate.disposition === 'open_world') dispositions.open_world++;
    else dispositions.other++;
  }
  const runElapsed = run.metrics?.analysis_processing_elapsed_ms ?? null;
  if (runElapsed !== null && (!Number.isSafeInteger(runElapsed) || runElapsed < 0)) fail();
  return {
    schema: 'retained-run-call-measurement/1', analysis_run_id: run.analysis_run_id,
    analysis_snapshot_id: snapshot.analysis_snapshot_id,
    calls: { native_attempts: journals.length, completed: completed.length,
      failed_model_rows: records.length - completed.length,
      transport_failed_attempts: journals.filter(j => j.state === 'TRANSPORT_FAILED').length,
      planned_zero_dispatch_pauses: pauses.length },
    tokens: { reported: totals, measured_attempts: records.filter(row => row.parsed).length,
      unknown_attempts: records.filter(row => !row.parsed).length,
      billing_total: null, counters_are_not_additive: true },
    timings: { completed_model_operation_ms: completed.reduce((sum, row) => sum + row.elapsed, 0),
      failed_model_operation_ms: records.filter(row => row.record.status === 'FAILED')
        .reduce((sum, row) => sum + row.elapsed, 0),
      run_elapsed_ms_including_pauses: runElapsed,
      per_call: records.map(row => ({ model_run_id: row.record.model_run_id,
        native_attempt_id: row.journal.attempt_id, elapsed_ms: row.elapsed,
        stage: row.audit ? 'SOURCE_AUDIT' : row.record.purpose, status: row.record.status })) },
    models: { requested_models: [...new Set(journals.map(j => j.provider_invocation.requested_model))],
      actual_model: null, basis: 'NOT_REPORTED_BY_CLI' },
    extraction_dispositions: dispositions, quotation_checks: summary.quotation_checks,
    source_checks: summary.source_checks, semantic_error_rate: summary.semantic_error_rate,
    linkage_error_rate: summary.linkage_error_rate, costs: summary.costs,
    complete_deal_evaluation: false, historical_metrics_changed: false
  };
}
module.exports = { retainedRunCallMeasurement };
