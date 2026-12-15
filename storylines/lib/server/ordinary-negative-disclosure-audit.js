'use strict';

const { readOrdinaryBackgroundExaminationSource }
  = require('./ordinary-background-examination-source');
const { NEGATIVE_DISCLOSURE_SOURCE_AUDIT_PROFILE }
  = require('../storylines/phase1c-candidate-source-audit');
const { readCandidateSourceAuditResult, runCandidateSourceAudit }
  = require('../storylines/phase1c-candidate-source-audit-runner');

async function runOrdinaryNegativeDisclosureAudit({ analysis_snapshot: snapshot, directory,
  provider, store, idempotency_key: idempotencyKey, max_model_calls: maxModelCalls,
  should_pause: shouldPause, signal, clock, recovery }) {
  const source = await readOrdinaryBackgroundExaminationSource({ snapshot, directory });
  return runCandidateSourceAudit({ analysis_snapshot: snapshot, provider, store,
    idempotency_key: idempotencyKey, profile: NEGATIVE_DISCLOSURE_SOURCE_AUDIT_PROFILE,
    negative_disclosure_source: source,
    ...(maxModelCalls === undefined ? {} : { max_model_calls: maxModelCalls }),
    ...(shouldPause === undefined ? {} : { should_pause: shouldPause }),
    ...(signal === undefined ? {} : { signal }),
    ...(clock === undefined ? {} : { clock }),
    ...(recovery === undefined ? {} : { recovery }) });
}

async function readOrdinaryNegativeDisclosureAudit({ analysis_snapshot: snapshot, directory,
  store, idempotency_key: idempotencyKey }) {
  const source = await readOrdinaryBackgroundExaminationSource({ snapshot, directory });
  return readCandidateSourceAuditResult({ analysis_snapshot: snapshot, store,
    idempotency_key: idempotencyKey, profile: NEGATIVE_DISCLOSURE_SOURCE_AUDIT_PROFILE,
    negative_disclosure_source: source });
}

module.exports = { readOrdinaryNegativeDisclosureAudit, runOrdinaryNegativeDisclosureAudit };
