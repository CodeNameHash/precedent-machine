'use strict';

const { authenticateReviewer } = require('./phase1b-review-route');
const { createOrdinaryAnalysisResultRuntime }
  = require('./ordinary-analysis-result-runtime');
const { decodeOrdinaryAnalysisDraftPage }
  = require('../client/ordinary-analysis-draft-pages');
const { assertOrdinaryDraftDiagnostics }
  = require('../storylines/ordinary-draft-diagnostics-public');
const { isValidPublicReferenceFollowup }
  = require('../storylines/public-reference-followup');
const { selectOrdinaryAnalysisDraftPage }
  = require('./ordinary-analysis-draft-pages');
const { validCandidateExclusionPublic } = require('../client/candidate-exclusion-public');
const { assertLawyerFactPublicProjection } = require('../storylines/ordinary-lawyer-fact-public-contract');
const { projectScopedDealOverview } = require('../storylines/scoped-deal-overview');
const { projectLinkedProposalsPage }
  = require('../storylines/linked-proposals-public');
const { assertOrdinaryChronologicalAccountPage, selectOrdinaryChronologicalAccountPage,
  selectOrdinaryChronologicalOccurrencePage }
  = require('./ordinary-chronological-account-pages');
const { projectOrdinaryChronologicalAccount }
  = require('../client/ordinary-chronological-account');
const { assertOrdinaryInspectionIssueDetail, assertOrdinarySourceMetadata }
  = require('../storylines/ordinary-inspection-issue-detail');

const JOB_ID = /^ordinary-analysis-job:[a-f0-9]{64}$/;
const EVIDENCE_ID = /^evidence-span:[a-f0-9]{64}$/;
const RUN_ID = /^analysis-run:[a-f0-9]{64}$/;
const SNAPSHOT_ID = /^analysis-snapshot:[a-f0-9]{64}$/;
const DOCUMENT_ID = /^[a-f0-9]{64}$/;
const SOURCE_UNIT_ID = /^source-unit:[a-f0-9]{64}$/;
const RELEASE_ID = /^storyline-release:[a-f0-9]{64}$/;
const REVIEWED_SNAPSHOT_ID = /^reviewed-snapshot:[a-f0-9]{64}$/;
const CANDIDATE_ID = /^candidate:[a-f0-9]{64}$/;
const REVISION_ID = /^revision:[a-f0-9]{64}$/;
const LINKED_CURSOR = /^linked-proposals-page-cursor:[a-f0-9]{64}$/;
const ACCOUNT_CURSOR = /^ordinary-chronological-account-page-cursor:[a-f0-9]{64}$/;
const OCCURRENCE_CURSOR = /^ordinary-chronological-occurrence-page-cursor:[a-f0-9]{64}$/;
const OCCURRENCE_ID = /^occurrence:[a-f0-9]{64}$/;
const AUDIT_ID = /^candidate-source-audit:[a-f0-9]{64}$/;
const PUBLIC_ID = /^[a-z][a-z0-9-]*:[a-f0-9]{64}$/;

function clone(value) { return value == null ? value : JSON.parse(JSON.stringify(value)); }

function exactKeys(value, keys) {
  return value && typeof value === 'object' && !Array.isArray(value)
    && Object.keys(value).sort().join('\0') === [...keys].sort().join('\0');
}

function validQuery(query) {
  if (query?.source_context !== undefined) {
    const keys = ['job_id', 'evidence_span_id', 'source_context', 'analysis_snapshot_id',
      'occurrence_id', 'record_id', ...(query.storyline_release_id === undefined
        ? [] : ['storyline_release_id'])];
    return exactKeys(query, keys) && query.source_context === '1'
      && typeof query.job_id === 'string' && JOB_ID.test(query.job_id)
      && typeof query.evidence_span_id === 'string' && EVIDENCE_ID.test(query.evidence_span_id)
      && typeof query.analysis_snapshot_id === 'string'
      && SNAPSHOT_ID.test(query.analysis_snapshot_id)
      && typeof query.occurrence_id === 'string' && OCCURRENCE_ID.test(query.occurrence_id)
      && typeof query.record_id === 'string' && PUBLIC_ID.test(query.record_id)
      && (query.storyline_release_id === undefined
        || (typeof query.storyline_release_id === 'string'
          && RELEASE_ID.test(query.storyline_release_id)));
  }
  if (query?.source_metadata !== undefined) {
    const keys = ['job_id', 'source_metadata', 'analysis_snapshot_id', 'candidate_id',
      'revision_id', 'occurrence_id'];
    return exactKeys(query, keys) && query.source_metadata === '1'
      && keys.every(key => typeof query[key] === 'string')
      && JOB_ID.test(query.job_id || '') && SNAPSHOT_ID.test(query.analysis_snapshot_id || '')
      && CANDIDATE_ID.test(query.candidate_id || '') && REVISION_ID.test(query.revision_id || '')
      && OCCURRENCE_ID.test(query.occurrence_id || '');
  }
  if (query?.issue_detail !== undefined) {
    const keys = ['job_id', 'issue_detail', 'analysis_snapshot_id', 'candidate_source_audit_id',
      'candidate_id', 'revision_id', 'occurrence_id'];
    return exactKeys(query, keys) && query.issue_detail === '1'
      && keys.every(key => typeof query[key] === 'string')
      && JOB_ID.test(query.job_id || '') && SNAPSHOT_ID.test(query.analysis_snapshot_id || '')
      && AUDIT_ID.test(query.candidate_source_audit_id || '')
      && CANDIDATE_ID.test(query.candidate_id || '') && REVISION_ID.test(query.revision_id || '')
      && OCCURRENCE_ID.test(query.occurrence_id || '');
  }
  if (query?.account_page !== undefined) {
    const detail = query.occurrence_id !== undefined;
    const keys = ['job_id', 'account_page', ...(detail ? ['occurrence_id'] : []),
      ...(query.account_cursor === undefined ? [] : ['account_cursor']),
      ...(query.storyline_release_id === undefined ? [] : ['storyline_release_id'])];
    return exactKeys(query, keys) && query.account_page === '1'
      && typeof query.job_id === 'string' && JOB_ID.test(query.job_id)
      && (query.storyline_release_id === undefined
        || (typeof query.storyline_release_id === 'string'
          && RELEASE_ID.test(query.storyline_release_id)))
      && (!detail || (typeof query.occurrence_id === 'string'
        && OCCURRENCE_ID.test(query.occurrence_id)))
      && (query.account_cursor === undefined
        || (typeof query.account_cursor === 'string'
          && (detail ? OCCURRENCE_CURSOR : ACCOUNT_CURSOR).test(query.account_cursor)));
  }
  if (query?.linked_proposals !== undefined) {
    const keys = ['job_id', 'linked_proposals', 'analysis_snapshot_id',
      'anchor_candidate_id', 'stated_revision_id', 'referenced_candidate_id',
      ...(query.linked_cursor === undefined ? [] : ['linked_cursor'])];
    return exactKeys(query, keys) && query.linked_proposals === '1'
      && typeof query.job_id === 'string' && JOB_ID.test(query.job_id)
      && typeof query.analysis_snapshot_id === 'string'
      && SNAPSHOT_ID.test(query.analysis_snapshot_id)
      && typeof query.anchor_candidate_id === 'string'
      && CANDIDATE_ID.test(query.anchor_candidate_id)
      && typeof query.stated_revision_id === 'string'
      && REVISION_ID.test(query.stated_revision_id)
      && typeof query.referenced_candidate_id === 'string'
      && CANDIDATE_ID.test(query.referenced_candidate_id)
      && (query.linked_cursor === undefined
        || (typeof query.linked_cursor === 'string' && LINKED_CURSOR.test(query.linked_cursor)));
  }
  const keys = ['job_id', ...(query?.storyline_release_id === undefined
    ? [] : ['storyline_release_id']), ...(query?.evidence_span_id === undefined
    ? [] : ['evidence_span_id']), ...(query?.draft_page === undefined ? [] : ['draft_page']),
  ...(query?.cursor === undefined ? [] : ['cursor'])];
  return exactKeys(query, keys) && typeof query.job_id === 'string' && JOB_ID.test(query.job_id)
    && (query.storyline_release_id === undefined
      || (typeof query.storyline_release_id === 'string'
        && RELEASE_ID.test(query.storyline_release_id)))
    && (query.evidence_span_id === undefined || (typeof query.evidence_span_id === 'string'
      && EVIDENCE_ID.test(query.evidence_span_id)))
    && (query.draft_page === undefined || (query.draft_page === '1'
      && query.storyline_release_id === undefined && query.evidence_span_id === undefined))
    && (query.cursor === undefined || (query.draft_page === '1'
      && typeof query.cursor === 'string'
      && /^ordinary-analysis-draft-page-cursor:[a-f0-9]{64}$/.test(query.cursor)));
}

function containsPrivateKey(value) {
  if (!value || typeof value !== 'object') return false;
  if (Array.isArray(value)) return value.some(containsPrivateKey);
  const forbidden = new Set(['receipt', 'receipt_id', 'request_binding', 'binding', 'directory',
    'verified_artifact',
    'model_runs', 'batch_ids', 'raw_response', 'stdout', 'stderr', 'prompt', 'request', 'response',
    'reviewer_id', 'sealed_by',
    'published_by', 'activated_by']);
  return Object.entries(value).some(([key, item]) => forbidden.has(key) || containsPrivateKey(item));
}

function validReadScope(value, query, analysisRunId) {
  return query.storyline_release_id === undefined
    ? exactKeys(value, ['analysis_run_id']) && value.analysis_run_id === analysisRunId
    : exactKeys(value, ['storyline_release_id'])
      && value.storyline_release_id === query.storyline_release_id;
}

function validProjection(result, value, query) {
  if (query.evidence_span_id === undefined) {
    const releaseRead = query.storyline_release_id !== undefined;
    const negative = releaseRead && result.schema === 'storylines-read-scope/3.0.0';
    const authored = releaseRead && (result.schema === 'storylines-read-scope/2.0.0'
      || (negative && Object.hasOwn(result, 'lawyer_authored_facts')));
    const hasDiagnostics = Object.hasOwn(result, 'diagnostics');
    const hasReferenceFollowup = Object.hasOwn(result, 'reference_followup');
    const hasExclusions = Object.hasOwn(result, 'candidate_exclusions');
    if (releaseRead && (hasDiagnostics || hasReferenceFollowup || hasExclusions)) return false;
    if (authored) {
      if (!Array.isArray(result.lawyer_authored_facts) || result.lawyer_authored_facts.length === 0
        || !Array.isArray(result.evidence_span_ids)) return false;
      const ids = new Set();
      for (const fact of result.lawyer_authored_facts) {
        assertLawyerFactPublicProjection(fact);
        if (ids.has(fact.lawyer_fact_id)
          || fact.evidence_span_ids.some(id => !result.evidence_span_ids.includes(id))) return false;
        ids.add(fact.lawyer_fact_id);
      }
      const human = result.trust?.human_review_scope;
      if (!(negative ? ['storylines-selected-human-review-scope/2.0.0',
        'storylines-selected-human-review-scope/3.0.0']
        : ['storylines-selected-human-review-scope/2.0.0']).includes(human?.schema)
        || !Array.isArray(human.included_lawyer_fact_ids)
        || human.included_lawyer_fact_ids.length !== ids.size
        || new Set(human.included_lawyer_fact_ids).size !== ids.size
        || human.included_lawyer_fact_ids.some(id => !ids.has(id))
        || !Array.isArray(result.facts)) return false;
      const evidence = new Set([...result.facts.flatMap(fact => fact.evidence_span_ids || [fact.evidence_span_id]),
        ...result.lawyer_authored_facts.flatMap(fact => fact.evidence_span_ids)]);
      if (result.evidence_span_ids.length !== evidence.size
        || new Set(result.evidence_span_ids).size !== evidence.size
        || result.evidence_span_ids.some(id => !EVIDENCE_ID.test(id) || !evidence.has(id))) return false;
    }
    if (negative) {
      try {
        const publicProjection = clone(result);
        delete publicProjection.release.published_by;
        projectScopedDealOverview(publicProjection);
      } catch { return false; }
    }
    if (hasDiagnostics) assertOrdinaryDraftDiagnostics(result.diagnostics, result);
    return exactKeys(result, ['schema', 'read_scope', 'scope_kind', 'transaction_id',
      'analysis_snapshot_id', 'status', 'release', 'facts', 'proposals', 'execution_coverage',
      'trust', 'evidence_span_ids', ...(hasDiagnostics ? ['diagnostics'] : []),
      ...(hasReferenceFollowup ? ['reference_followup'] : []),
      ...(hasExclusions ? ['candidate_exclusions', 'semantic_coverage'] : []),
      ...(authored ? ['lawyer_authored_facts'] : []),
      ...(negative ? ['negative_disclosures'] : [])])
      && result.scope_kind === (releaseRead ? 'STORYLINE_RELEASE' : 'ANALYSIS_RUN')
      && result.analysis_snapshot_id === value.analysis_snapshot_id
      && result.status === 'ready'
      && (releaseRead ? exactKeys(result.release, ['analysis_snapshot_id', 'parent_release_id',
        'published_at', 'published_by', 'release_state', 'reviewed_snapshot_id',
        'storyline_release_id', 'transaction_id'])
        && result.release.storyline_release_id === query.storyline_release_id
        && result.release.analysis_snapshot_id === value.analysis_snapshot_id
        && (result.release.parent_release_id === null
          || RELEASE_ID.test(result.release.parent_release_id || ''))
        && REVIEWED_SNAPSHOT_ID.test(result.release.reviewed_snapshot_id || '')
        && result.release.release_state === 'REVIEWED'
        && typeof result.release.transaction_id === 'string'
        && typeof result.release.published_at === 'string'
        && typeof result.release.published_by === 'string'
        : result.release === null)
      && validReadScope(result.read_scope, query, value.analysis_run_id)
      && typeof result.transaction_id === 'string' && result.transaction_id.length > 0
      && Array.isArray(result.facts) && (releaseRead || result.facts.length === 0)
      && Array.isArray(result.proposals) && (!releaseRead || result.proposals.length === 0)
      && Array.isArray(result.evidence_span_ids)
      && validCandidateExclusionPublic(result)
      && (!hasReferenceFollowup
        || isValidPublicReferenceFollowup(result.reference_followup, result))
      && (!releaseRead || result.trust && typeof result.trust === 'object'
        && !Array.isArray(result.trust));
  }
  return exactKeys(result, ['schema', 'read_scope', 'evidence_span_id', 'document_id',
    'source_unit_id', 'start_byte', 'end_byte', 'quotation', 'context_start_byte',
    'context_end_byte', 'context_text'])
    && validReadScope(result.read_scope, query, value.analysis_run_id)
    && result.evidence_span_id === query.evidence_span_id
    && typeof result.document_id === 'string' && DOCUMENT_ID.test(result.document_id)
    && typeof result.source_unit_id === 'string' && SOURCE_UNIT_ID.test(result.source_unit_id)
    && typeof result.quotation === 'string' && result.quotation.length > 0
    && typeof result.context_text === 'string' && result.context_text.length > 0
    && [result.start_byte, result.end_byte, result.context_start_byte, result.context_end_byte]
      .every(number => Number.isSafeInteger(number) && number >= 0)
    && result.context_start_byte <= result.start_byte && result.start_byte < result.end_byte
    && result.end_byte <= result.context_end_byte;
}

function publicReady(value, query) {
  const resultSchema = query.evidence_span_id === undefined
    ? query.storyline_release_id !== undefined
      && ['storylines-read-scope/2.0.0', 'storylines-read-scope/3.0.0']
        .includes(value.result?.schema)
      ? value.result.schema : 'storylines-read-scope/1.0.0'
    : 'storylines-scoped-evidence/1.0.0';
  if (!exactKeys(value, ['state', 'ordinary_analysis_job_id', 'analysis_run_id',
    'analysis_snapshot_id', 'result']) || value.state !== 'READY'
    || value.ordinary_analysis_job_id !== query.job_id
    || !RUN_ID.test(value.analysis_run_id || '') || !SNAPSHOT_ID.test(value.analysis_snapshot_id || '')
    || !value.result || typeof value.result !== 'object' || Array.isArray(value.result)
    || value.result.schema !== resultSchema
    || !validProjection(value.result, value, query)) {
    throw new Error('ORDINARY_ANALYSIS_RESULT_PUBLIC_RESULT_INVALID');
  }
  const projected = clone(value.result);
  if (query.storyline_release_id !== undefined && query.evidence_span_id === undefined) {
    delete projected.release.published_by;
  }
  if (containsPrivateKey(projected)) {
    throw new Error('ORDINARY_ANALYSIS_RESULT_PUBLIC_RESULT_INVALID');
  }
  const { state, result: omitted, ...safe } = value;
  void omitted;
  return { status: state.toLowerCase(), ...safe, result: projected };
}

function publicPending(value, query) {
  if (!exactKeys(value, ['state', 'ordinary_analysis_job_id', 'analysis_status', 'reason'])
    || value.state !== 'PENDING' || value.ordinary_analysis_job_id !== query.job_id
    || !['QUEUED', 'RUNNING', 'PAUSED', 'FAILED', 'RECOVERY_REQUIRED', 'READY']
      .includes(value.analysis_status)
    || !['ANALYSIS_NOT_READY', 'RESULT_NOT_DELIVERED'].includes(value.reason)
    || (value.reason === 'RESULT_NOT_DELIVERED' && value.analysis_status !== 'READY')
    || (value.reason === 'ANALYSIS_NOT_READY' && value.analysis_status === 'READY')) {
    throw new Error('ORDINARY_ANALYSIS_RESULT_PUBLIC_RESULT_INVALID');
  }
  const { state, ...safe } = value;
  return { status: state.toLowerCase(), ...safe };
}

function createOrdinaryAnalysisResultHandler({ env = process.env,
  runtimeProvider, servingRuntimeProvider } = {}) {
  let retainedRuntime; let retainedServingRuntime;
  const readRuntime = runtimeProvider || (() => {
    retainedRuntime ??= createOrdinaryAnalysisResultRuntime({ env }); return retainedRuntime;
  });
  const readServingRuntime = servingRuntimeProvider || (runtimeProvider ? null : () => {
    const { createOrdinaryAnalysisServingReadRuntime }
      = require('./ordinary-analysis-serving-read-runtime');
    retainedServingRuntime ??= createOrdinaryAnalysisServingReadRuntime({ env });
    return retainedServingRuntime;
  });
  return async function handler(req, res) {
    res.setHeader('Cache-Control', 'private, no-store, max-age=0');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Vary', 'Authorization');
    const reject = (status, error) => res.status(status).json({ error });
    if (env.VERCEL_ENV === 'production'
      || (env.VERCEL_ENV !== 'preview' && env.NODE_ENV !== 'development')) {
      return reject(404, 'not_found');
    }
    try {
      authenticateReviewer(req, env);
      if (req.method !== 'GET') {
        res.setHeader('Allow', 'GET');
        return reject(405, 'method_not_allowed');
      }
      const query = req.query || {};
      if (!validQuery(query)) return reject(400, 'invalid_request');
      const draftSourceContext = query.source_context === '1'
        && query.storyline_release_id === undefined;
      const servingRead = query.storyline_release_id === undefined
        && (draftSourceContext || (query.source_context === undefined
          && (query.draft_page === '1' || query.evidence_span_id !== undefined
            || query.linked_proposals === '1' || query.account_page === '1')))
        && readServingRuntime !== null;
      let result;
      let legacyFallback = false;
      if (servingRead) {
        const serving = await readServingRuntime();
        if (!serving
          || (query.account_page === '1'
            && typeof serving.readChronologicalAccountPage !== 'function')
          || (query.linked_proposals === '1' && typeof serving.readDraft !== 'function')
          || (query.draft_page === '1' && typeof serving.readDraftPage !== 'function')
          || (draftSourceContext && typeof serving.readSourceContext !== 'function')
          || (query.evidence_span_id !== undefined
            && !draftSourceContext
            && typeof serving.readEvidence !== 'function')) {
          throw new Error('ORDINARY_ANALYSIS_SERVING_READ_RUNTIME_INVALID');
        }
        result = draftSourceContext
          ? await serving.readSourceContext({ job_id: query.job_id,
            evidence_span_id: query.evidence_span_id,
            analysis_snapshot_id: query.analysis_snapshot_id,
            occurrence_id: query.occurrence_id, record_id: query.record_id })
          : query.account_page === '1'
          ? await serving.readChronologicalAccountPage({ job_id: query.job_id,
            ...(query.occurrence_id === undefined ? {} : { occurrence_id: query.occurrence_id }),
            ...(query.account_cursor === undefined ? {} : { cursor: query.account_cursor }) })
          : query.linked_proposals === '1'
          ? await serving.readDraft({ job_id: query.job_id })
          : query.draft_page === '1'
          ? await serving.readDraftPage({ job_id: query.job_id,
            ...(query.cursor === undefined ? {} : { cursor: query.cursor }) })
          : await serving.readEvidence({ job_id: query.job_id,
            evidence_span_id: query.evidence_span_id });
        if (result?.state === 'HISTORICAL_NO_ATTACHMENT') {
          if (!exactKeys(result, ['state', 'ordinary_analysis_job_id'])
            || result.ordinary_analysis_job_id !== query.job_id) {
            throw new Error('ORDINARY_ANALYSIS_RESULT_HISTORICAL_INVALID');
          }
          legacyFallback = true;
        } else if (draftSourceContext
          && result?.state === 'UNSUPPORTED_SOURCE_CONTEXT_LAYOUT') {
          if (!exactKeys(result, ['state', 'ordinary_analysis_job_id', 'reason'])
            || result.ordinary_analysis_job_id !== query.job_id
            || result.reason !== 'COMBINED_SOURCE_PACKAGE') {
            throw new Error('ORDINARY_ANALYSIS_RESULT_UNSUPPORTED_LAYOUT_INVALID');
          }
          legacyFallback = true;
        }
      }
      const runtime = legacyFallback || !servingRead ? await readRuntime() : null;
      if (runtime && (query.source_metadata === '1'
        ? typeof runtime.readInspectionIssueSourceMetadata !== 'function'
        : query.issue_detail === '1'
        ? typeof runtime.readInspectionIssue !== 'function'
        : query.source_context === '1' ? typeof runtime.readSourceContext !== 'function'
          : typeof runtime.read !== 'function')) {
        throw new Error('ORDINARY_ANALYSIS_RESULT_RUNTIME_INVALID');
      }
      if (runtime) result = query.source_metadata === '1'
        ? await runtime.readInspectionIssueSourceMetadata({ job_id: query.job_id,
          analysis_snapshot_id: query.analysis_snapshot_id,
          candidate_id: query.candidate_id, revision_id: query.revision_id,
          occurrence_id: query.occurrence_id })
        : query.issue_detail === '1'
        ? await runtime.readInspectionIssue({ job_id: query.job_id,
          analysis_snapshot_id: query.analysis_snapshot_id,
          candidate_source_audit_id: query.candidate_source_audit_id,
          candidate_id: query.candidate_id, revision_id: query.revision_id,
          occurrence_id: query.occurrence_id })
        : query.source_context === '1'
        ? await runtime.readSourceContext({ job_id: query.job_id,
          evidence_span_id: query.evidence_span_id,
          analysis_snapshot_id: query.analysis_snapshot_id,
          occurrence_id: query.occurrence_id, record_id: query.record_id,
          ...(query.storyline_release_id === undefined
            ? {} : { storyline_release_id: query.storyline_release_id }) })
        : await runtime.read({ job_id: query.job_id,
          ...(query.storyline_release_id === undefined
            ? {} : { storyline_release_id: query.storyline_release_id }),
          ...(query.evidence_span_id === undefined
            ? {} : { evidence_span_id: query.evidence_span_id }) });
      if (exactKeys(result, ['state']) && result.state === 'NOT_FOUND') {
        return reject(404, 'job_not_found');
      }
      if (result?.state === 'PENDING') return res.status(202).json(publicPending(result, query));
      if (query.source_metadata === '1') {
        if (!exactKeys(result, ['state', 'ordinary_analysis_job_id', 'analysis_run_id',
          'analysis_snapshot_id', 'result']) || result.state !== 'READY'
          || result.ordinary_analysis_job_id !== query.job_id
          || result.analysis_snapshot_id !== query.analysis_snapshot_id
          || !RUN_ID.test(result.analysis_run_id || '')) {
          throw new Error('ORDINARY_ANALYSIS_RESULT_SOURCE_METADATA_ENVELOPE_INVALID');
        }
        const metadata = assertOrdinarySourceMetadata(result.result);
        if (metadata.analysis_snapshot_id !== query.analysis_snapshot_id
          || metadata.candidate_id !== query.candidate_id
          || metadata.revision_id !== query.revision_id
          || metadata.occurrence_id !== query.occurrence_id || containsPrivateKey(metadata)) {
          throw new Error('ORDINARY_ANALYSIS_RESULT_SOURCE_METADATA_ENVELOPE_INVALID');
        }
        return res.status(200).json({ status: 'ready',
          ordinary_analysis_job_id: result.ordinary_analysis_job_id,
          analysis_run_id: result.analysis_run_id,
          analysis_snapshot_id: result.analysis_snapshot_id, result: metadata });
      }
      if (query.issue_detail === '1') {
        if (!exactKeys(result, ['state', 'ordinary_analysis_job_id', 'analysis_run_id',
          'analysis_snapshot_id', 'result']) || result.state !== 'READY'
          || result.ordinary_analysis_job_id !== query.job_id
          || result.analysis_snapshot_id !== query.analysis_snapshot_id
          || !RUN_ID.test(result.analysis_run_id || '')) {
          throw new Error('ORDINARY_ANALYSIS_RESULT_ISSUE_ENVELOPE_INVALID');
        }
        const detail = assertOrdinaryInspectionIssueDetail(result.result);
        if (detail.analysis_snapshot_id !== query.analysis_snapshot_id
          || detail.candidate_source_audit_id !== query.candidate_source_audit_id
          || detail.candidate_id !== query.candidate_id || detail.revision_id !== query.revision_id
          || detail.occurrence_id !== query.occurrence_id || containsPrivateKey(detail)) {
          throw new Error('ORDINARY_ANALYSIS_RESULT_ISSUE_ENVELOPE_INVALID');
        }
        return res.status(200).json({ status: 'ready',
          ordinary_analysis_job_id: result.ordinary_analysis_job_id,
          analysis_run_id: result.analysis_run_id,
          analysis_snapshot_id: result.analysis_snapshot_id, result: detail });
      }
      if (query.linked_proposals === '1') {
        const ready = publicReady(result, { job_id: query.job_id });
        const linked = projectLinkedProposalsPage(ready.result, {
          ordinary_analysis_job_id: query.job_id,
          analysis_snapshot_id: query.analysis_snapshot_id,
          anchor_candidate_id: query.anchor_candidate_id,
          stated_revision_id: query.stated_revision_id,
          referenced_candidate_id: query.referenced_candidate_id,
          cursor: query.linked_cursor ?? null
        });
        if (containsPrivateKey(linked)) {
          throw new Error('ORDINARY_ANALYSIS_RESULT_PUBLIC_RESULT_INVALID');
        }
        return res.status(200).json({ status: 'ready',
          ordinary_analysis_job_id: ready.ordinary_analysis_job_id,
          analysis_run_id: ready.analysis_run_id,
          analysis_snapshot_id: ready.analysis_snapshot_id, result: linked });
      }
      if (query.account_page === '1' && servingRead && runtime === null) {
        if (!exactKeys(result, ['state', 'ordinary_analysis_job_id', 'analysis_run_id',
          'analysis_snapshot_id', 'result']) || result.state !== 'READY'
          || result.ordinary_analysis_job_id !== query.job_id
          || result.result.analysis_snapshot_id !== result.analysis_snapshot_id
          || containsPrivateKey(result.result)) {
          throw new Error('ORDINARY_ANALYSIS_RESULT_ACCOUNT_ENVELOPE_INVALID');
        }
        const accountPage = assertOrdinaryChronologicalAccountPage(result.result);
        if (!exactKeys(accountPage.read_scope, ['analysis_run_id'])
          || accountPage.read_scope.analysis_run_id !== result.analysis_run_id) {
          throw new Error('ORDINARY_ANALYSIS_RESULT_ACCOUNT_ENVELOPE_INVALID');
        }
        return res.status(200).json({ status: 'ready',
          ordinary_analysis_job_id: result.ordinary_analysis_job_id,
          analysis_run_id: result.analysis_run_id,
          analysis_snapshot_id: result.analysis_snapshot_id,
          result: accountPage });
      }
      if (query.draft_page === '1' && servingRead && runtime === null) {
        if (!exactKeys(result, ['state', 'ordinary_analysis_job_id', 'analysis_run_id',
          'analysis_snapshot_id', 'result']) || result.state !== 'READY') {
          throw new Error('ORDINARY_ANALYSIS_RESULT_PAGE_ENVELOPE_INVALID');
        }
        const body = { status: 'ready', ordinary_analysis_job_id: result.ordinary_analysis_job_id,
          analysis_run_id: result.analysis_run_id,
          analysis_snapshot_id: result.analysis_snapshot_id, result: result.result };
        return res.status(200).json(decodeOrdinaryAnalysisDraftPage(200, body, query.job_id));
      }
      const ready = publicReady(result, query);
      if (query.account_page === '1') {
        const account = projectOrdinaryChronologicalAccount(ready.result);
        return res.status(200).json({ status: 'ready',
          ordinary_analysis_job_id: ready.ordinary_analysis_job_id,
          analysis_run_id: ready.analysis_run_id,
          analysis_snapshot_id: ready.analysis_snapshot_id,
          result: assertOrdinaryChronologicalAccountPage(
            query.occurrence_id === undefined
              ? selectOrdinaryChronologicalAccountPage(account, query.account_cursor ?? null)
              : selectOrdinaryChronologicalOccurrencePage(account, query.occurrence_id,
                query.account_cursor ?? null)) });
      }
      return res.status(200).json(query.draft_page === '1'
        ? selectOrdinaryAnalysisDraftPage(ready, query.cursor) : ready);
    } catch (error) {
      if (error.message === 'PHASE1B_AUTH_REQUIRED') {
        res.setHeader('WWW-Authenticate', 'Basic realm="Deal Storylines review", charset="UTF-8"');
        return reject(401, 'authentication_required');
      }
      return reject(503, 'analysis_result_unavailable');
    }
  };
}

module.exports = { createOrdinaryAnalysisResultHandler,
  projectOrdinaryAnalysisReadyResult: publicReady };
