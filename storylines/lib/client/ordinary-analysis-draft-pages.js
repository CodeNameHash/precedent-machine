'use strict';

const { assertOrdinaryDraftDiagnostics }
  = require('../storylines/ordinary-draft-diagnostics-public');
const { isValidPublicReferenceFollowupShape }
  = require('../storylines/public-reference-followup');
const { validCandidateExclusionPublic } = require('./candidate-exclusion-public');

const PAGE_SCHEMA = 'storylines-ordinary-analysis-draft-page/1.0.0';
const PAGE_SET_ID = /^ordinary-analysis-draft-page-set:[a-f0-9]{64}$/;
const CURSOR = /^ordinary-analysis-draft-page-cursor:[a-f0-9]{64}$/;
const RUN_ID = /^analysis-run:[a-f0-9]{64}$/;
const SNAPSHOT_ID = /^analysis-snapshot:[a-f0-9]{64}$/;
const CANDIDATE_ID = /^candidate:[a-f0-9]{64}$/;
const REVISION_ID = /^revision:[a-f0-9]{64}$/;
const EVIDENCE_ID = /^evidence-span:[a-f0-9]{64}$/;
const PRIVATE_KEYS = new Set(['reviewer_id', 'sealed_by', 'published_by', 'activated_by',
  'model_runs', 'batch_ids', 'raw_response', 'stdout', 'stderr', 'prompt', 'request', 'response',
  'receipt', 'receipt_id', 'request_binding', 'binding', 'directory']);

function exactKeys(value, keys) {
  return value && typeof value === 'object' && !Array.isArray(value)
    && Object.keys(value).sort().join('\0') === [...keys].sort().join('\0');
}
function clone(value) { return JSON.parse(JSON.stringify(value)); }
function same(left, right) { return JSON.stringify(left) === JSON.stringify(right); }
function invalid() { throw new Error('ORDINARY_ANALYSIS_DRAFT_PAGE_INVALID'); }
function containsPrivate(value) {
  if (!value || typeof value !== 'object') return false;
  if (Array.isArray(value)) return value.some(containsPrivate);
  return Object.entries(value).some(([key, child]) => PRIVATE_KEYS.has(key) || containsPrivate(child));
}
function decodeOrdinaryAnalysisDraftPage(status, body, expectedJobId) {
  const result = body?.result;
  const hasDiagnostics = result && Object.hasOwn(result, 'diagnostics');
  const hasFollowup = result && Object.hasOwn(result, 'reference_followup');
  const hasExclusions = result && Object.hasOwn(result, 'candidate_exclusions');
  if (new TextEncoder().encode(JSON.stringify(body)).byteLength > 250000
    || status !== 200 || !exactKeys(body, ['status', 'ordinary_analysis_job_id', 'analysis_run_id',
    'analysis_snapshot_id', 'result']) || body.status !== 'ready'
    || body.ordinary_analysis_job_id !== expectedJobId || !result
    || !RUN_ID.test(body.analysis_run_id || '')
    || !SNAPSHOT_ID.test(body.analysis_snapshot_id || '')
    || !exactKeys(result, ['schema', 'page_set_id', 'read_scope', 'scope_kind', 'transaction_id',
      'analysis_snapshot_id', 'status', 'release', 'facts', 'proposals', 'execution_coverage',
      'trust', 'evidence_span_ids', 'total_proposals', 'start_ordinal', 'cursor', 'next_cursor',
      'candidate_ids', ...(hasDiagnostics ? ['diagnostics'] : []),
      ...(hasFollowup ? ['reference_followup'] : []),
      ...(hasExclusions ? ['candidate_exclusions', 'semantic_coverage'] : [])])
    || result.schema !== PAGE_SCHEMA || !PAGE_SET_ID.test(result.page_set_id || '')
    || result.scope_kind !== 'ANALYSIS_RUN' || result.status !== 'ready' || result.release !== null
    || result.analysis_snapshot_id !== body.analysis_snapshot_id
    || !exactKeys(result.read_scope, ['analysis_run_id'])
    || result.read_scope.analysis_run_id !== body.analysis_run_id
    || !Array.isArray(result.facts) || result.facts.length !== 0
    || !Array.isArray(result.proposals) || !Array.isArray(result.evidence_span_ids)
    || !Array.isArray(result.candidate_ids)
    || result.candidate_ids.length !== result.proposals.length
    || result.candidate_ids.some((id, index) => id !== result.proposals[index]?.candidate_id)
    || new Set(result.candidate_ids).size !== result.candidate_ids.length
    || result.proposals.some(proposal => !CANDIDATE_ID.test(proposal?.candidate_id || '')
      || typeof proposal.concept_id !== 'string' || !proposal.value
      || typeof proposal.value !== 'object' || Array.isArray(proposal.value)
      || proposal.review_state !== 'PROPOSED' || !Array.isArray(proposal.revisions)
      || proposal.revisions.some(revision => !REVISION_ID.test(revision?.revision_id || '')
        || revision.candidate_id !== proposal.candidate_id)
      || !Array.isArray(proposal.evidence_span_ids)
      || proposal.evidence_span_ids.some(id => !EVIDENCE_ID.test(id || '')))
    || !Number.isSafeInteger(result.total_proposals) || result.total_proposals < 0
    || !Number.isSafeInteger(result.start_ordinal) || result.start_ordinal < 0
    || (result.total_proposals > 0 && result.proposals.length === 0)
    || result.start_ordinal + result.proposals.length > result.total_proposals
    || (result.cursor !== null && !CURSOR.test(result.cursor || ''))
    || (result.next_cursor !== null && !CURSOR.test(result.next_cursor || ''))
    || (result.execution_coverage !== null
      && (!exactKeys(result.execution_coverage,
        ['status', 'processed_source_unit_ids', 'failed_source_unit_ids', 'source_gaps'])
        || !['COMPLETE', 'PARTIAL'].includes(result.execution_coverage.status)
        || !Array.isArray(result.execution_coverage.processed_source_unit_ids)
        || !Array.isArray(result.execution_coverage.failed_source_unit_ids)
        || !Array.isArray(result.execution_coverage.source_gaps)))
    || (result.trust !== null && (typeof result.trust !== 'object' || Array.isArray(result.trust)
      || (Object.hasOwn(result.trust, 'legal_meaning_state')
        && result.trust.legal_meaning_state !== 'PROPOSED')))
    || !validCandidateExclusionPublic(result)
    || (hasFollowup && !isValidPublicReferenceFollowupShape(result.reference_followup))
    || containsPrivate(result)) invalid();
  if (hasDiagnostics && (!Array.isArray(result.diagnostics?.items)
    || result.diagnostics.items.length !== result.proposals.length
    || result.diagnostics.items.some((item, index) =>
      item.candidate_id !== result.proposals[index]?.candidate_id)
    || (result.diagnostics.automation
      && (!Array.isArray(result.diagnostics.automation.assessments)
        || result.diagnostics.automation.assessments.length !== result.proposals.length
        || result.diagnostics.automation.assessments.some((item, index) =>
          item.candidate_id !== result.proposals[index]?.candidate_id))))) invalid();
  if (hasDiagnostics) {
    try { assertOrdinaryDraftDiagnostics(result.diagnostics, { ...result,
      schema: 'storylines-read-scope/1.0.0' }); } catch { invalid(); }
  }
  return clone(body);
}
function common(result) {
  const copy = clone(result);
  delete copy.proposals; delete copy.diagnostics; delete copy.start_ordinal; delete copy.cursor;
  delete copy.next_cursor; delete copy.schema; delete copy.page_set_id;
  delete copy.total_proposals; delete copy.candidate_ids;
  return copy;
}
function diagnosticHeaders(diagnostics) {
  if (!diagnostics) return null;
  const value = clone(diagnostics); delete value.items;
  if (value.automation) delete value.automation.assessments;
  return value;
}
function partialResult(state) {
  const result = { ...clone(state.common), schema: state.next_cursor === null
    ? 'storylines-read-scope/1.0.0' : 'storylines-read-scope-partial/1.0.0',
    proposals: clone(state.proposals) };
  if (state.diagnostics) result.diagnostics = { ...clone(state.diagnostics),
    items: clone(state.items), ...(state.automation ? { automation: { ...clone(state.automation),
      assessments: clone(state.assessments) } } : {}) };
  try {
    if (result.diagnostics) assertOrdinaryDraftDiagnostics(result.diagnostics, result);
  } catch { invalid(); }
  if (result.reference_followup
    && !isValidPublicReferenceFollowupShape(result.reference_followup)) invalid();
  if (containsPrivate(result)) invalid();
  return result;
}
function stable(value) {
  if (Array.isArray(value)) return value.map(stable);
  if (value && typeof value === 'object') return Object.fromEntries(Object.keys(value).sort()
    .map(key => [key, stable(value[key])]));
  return value;
}
async function digest(value) {
  const bytes = new TextEncoder().encode(JSON.stringify(stable(value)));
  const hashed = await globalThis.crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(hashed)].map(byte => byte.toString(16).padStart(2, '0')).join('');
}
async function verifyOrdinaryAnalysisDraftPageSet(assembly, finalPage) {
  if (!assembly.complete || assembly.state.next_cursor !== null) invalid();
  const body = { status: finalPage.status,
    ordinary_analysis_job_id: finalPage.ordinary_analysis_job_id,
    analysis_run_id: finalPage.analysis_run_id,
    analysis_snapshot_id: finalPage.analysis_snapshot_id, result: clone(assembly.result) };
  const expected = `ordinary-analysis-draft-page-set:${await digest(body)}`;
  if (expected !== assembly.state.page_set_id) invalid();
  return body;
}
function startOrdinaryAnalysisDraftAssembly(page) {
  const result = page.result;
  if (result.start_ordinal !== 0 || result.cursor !== null
    || (result.total_proposals > result.proposals.length
    && result.next_cursor === null) || (result.total_proposals === result.proposals.length
      && result.next_cursor !== null)) invalid();
  const diagnostics = result.diagnostics && clone(result.diagnostics);
  const automation = diagnostics?.automation && clone(diagnostics.automation);
  const state = { page_set_id: result.page_set_id, common: common(result),
    total_proposals: result.total_proposals,
    proposals: clone(result.proposals), diagnostics: diagnostics && { ...diagnostics,
      items: undefined, automation: undefined }, items: diagnostics?.items || [],
    automation: automation && { ...automation, assessments: undefined },
    assessments: automation?.assessments || [], next_cursor: result.next_cursor };
  return { state, result: partialResult(state), loaded: state.proposals.length,
    total: result.total_proposals, complete: result.next_cursor === null };
}
function appendOrdinaryAnalysisDraftPage(assembly, page) {
  const prior = assembly.state; const result = page.result;
  if (!prior.next_cursor || result.cursor !== prior.next_cursor
    || result.page_set_id !== prior.page_set_id
    || result.total_proposals !== prior.total_proposals
    || result.start_ordinal !== prior.proposals.length || !same(common(result), prior.common)
    || !Array.isArray(result.candidate_ids)
    || result.candidate_ids.length !== result.proposals.length
    || result.candidate_ids.some((id, index) => id !== result.proposals[index]?.candidate_id)
    || Boolean(result.diagnostics) !== Boolean(prior.diagnostics)
    || !same(diagnosticHeaders(result.diagnostics), diagnosticHeaders(partialResult(prior).diagnostics))
    || result.proposals.some(proposal => prior.proposals.some(row =>
      row.candidate_id === proposal.candidate_id))) invalid();
  const state = { ...prior, proposals: [...prior.proposals, ...clone(result.proposals)],
    items: [...prior.items, ...(result.diagnostics?.items || [])],
    assessments: [...prior.assessments, ...(result.diagnostics?.automation?.assessments || [])],
    next_cursor: result.next_cursor };
  if (state.proposals.length < result.total_proposals && state.next_cursor === null) invalid();
  if (state.proposals.length === result.total_proposals && state.next_cursor !== null) invalid();
  return { state, result: partialResult(state), loaded: state.proposals.length,
    total: result.total_proposals, complete: state.next_cursor === null };
}

module.exports = { appendOrdinaryAnalysisDraftPage, decodeOrdinaryAnalysisDraftPage,
  startOrdinaryAnalysisDraftAssembly, verifyOrdinaryAnalysisDraftPageSet };
