'use strict';

const { isDeepStrictEqual } = require('node:util');

const { contentId } = require('./phase0-analysis');

const SCHEMA = 'storylines-linked-proposals-page/1.0.0';
const MAX_PAGE_BYTES = 225000;
const MAX_PAGE_ROWS = 25;
const CANDIDATE_ID = /^candidate:[a-f0-9]{64}$/;
const REVISION_ID = /^revision:[a-f0-9]{64}$/;
const SNAPSHOT_ID = /^analysis-snapshot:[a-f0-9]{64}$/;
const EVIDENCE_ID = /^evidence-span:[a-f0-9]{64}$/;
const CURSOR = /^linked-proposals-page-cursor:[a-f0-9]{64}$/;
const JOB_ID = /^ordinary-analysis-job:[a-f0-9]{64}$/;

function fail(code) { throw new Error(`LINKED_PROPOSALS_${code}`); }
function clone(value) { return JSON.parse(JSON.stringify(value)); }
function bytes(value) { return Buffer.byteLength(JSON.stringify(value), 'utf8'); }

function references(value, ownerCandidateId, ownerRevisionId, found = []) {
  if (!value || typeof value !== 'object') return found;
  if (!Array.isArray(value) && value.kind === 'CANDIDATE'
    && value.concept_id === 'bid.proposal') {
    if (!CANDIDATE_ID.test(value.candidate_id || '')
      || !EVIDENCE_ID.test(value.evidence_span_id || '')) fail('REFERENCE_INVALID');
    const row = { owner_candidate_id: ownerCandidateId, owner_revision_id: ownerRevisionId,
      kind: value.kind, candidate_id: value.candidate_id, concept_id: value.concept_id,
      evidence_span_id: value.evidence_span_id };
    if (!found.some(item => isDeepStrictEqual(item, row))) found.push(row);
    return found;
  }
  for (const child of Object.values(value)) references(child, ownerCandidateId, ownerRevisionId, found);
  return found;
}

function pageCursor(scope, ordinal) {
  return contentId('linked-proposals-page-cursor', { ...scope, ordinal });
}

function resultPage(common, rows, start, end) {
  return { schema: SCHEMA, ...common, total_rows: rows.length, start_ordinal: start,
    cursor: start === 0 ? null : pageCursor(common, start), rows: clone(rows.slice(start, end)),
    next_cursor: end < rows.length ? pageCursor(common, end) : null };
}

function planPages(common, rows) {
  const pages = [];
  let start = 0;
  while (start < rows.length) {
    let end = start + 1;
    let selected = resultPage(common, rows, start, end);
    if (bytes(selected) > MAX_PAGE_BYTES) fail('ROW_TOO_LARGE');
    while (end < rows.length && end - start < MAX_PAGE_ROWS) {
      const trial = resultPage(common, rows, start, end + 1);
      if (bytes(trial) > MAX_PAGE_BYTES) break;
      selected = trial;
      end += 1;
    }
    pages.push(selected);
    start = end;
  }
  return pages;
}

function projectLinkedProposalsPage(result, input) {
  if (!result || result.schema !== 'storylines-read-scope/1.0.0'
    || result.scope_kind !== 'ANALYSIS_RUN' || !Array.isArray(result.proposals)
    || !Array.isArray(result.evidence_span_ids)
    || !result.read_scope || typeof result.read_scope.analysis_run_id !== 'string' || !input
    || !JOB_ID.test(input.ordinary_analysis_job_id || '')
    || !CANDIDATE_ID.test(input.anchor_candidate_id || '')
    || !REVISION_ID.test(input.stated_revision_id || '')
    || !CANDIDATE_ID.test(input.referenced_candidate_id || '')
    || !SNAPSHOT_ID.test(input.analysis_snapshot_id || '')
    || input.analysis_snapshot_id !== result.analysis_snapshot_id
    || (input.cursor !== null && !CURSOR.test(input.cursor || ''))) fail('SCOPE_INVALID');
  const anchorMatches = result.proposals.filter(row => row.candidate_id === input.anchor_candidate_id);
  const candidateIds = result.proposals.map(row => row?.candidate_id);
  if (candidateIds.some(id => !CANDIDATE_ID.test(id || ''))
    || new Set(candidateIds).size !== candidateIds.length
    || result.proposals.some(row => !Array.isArray(row.revisions)
      || row.revisions.some(revision => revision.candidate_id !== row.candidate_id
        || !REVISION_ID.test(revision.revision_id || '')))) fail('PROPOSAL_INVALID');
  if (anchorMatches.length !== 1) fail('ANCHOR_INVALID');
  const anchor = anchorMatches[0];
  const revisionMatches = (anchor.revisions || [])
    .filter(row => row.revision_id === input.stated_revision_id
      && row.candidate_id === input.anchor_candidate_id);
  if (revisionMatches.length !== 1) fail('REVISION_INVALID');
  const statedReferences = references(revisionMatches[0].proposed_value,
    anchor.candidate_id, revisionMatches[0].revision_id);
  if (statedReferences.length === 0) fail('REFERENCE_NOT_FOUND');
  const targetId = input.referenced_candidate_id;
  if (!statedReferences.some(row => row.candidate_id === targetId)) fail('REFERENCE_NOT_FOUND');
  const targetFor = candidateId => {
    const matches = result.proposals.filter(row => row.candidate_id === candidateId
      && row.concept_id === 'bid.proposal');
    if (matches.length !== 1) fail('TARGET_INVALID');
    return matches[0];
  };
  const exactTargetEvidence = proposal => new Set(proposal.revisions.flatMap(revision => [
    revision.evidence_span_id, ...(revision.evidence_span_ids || [])].filter(Boolean)));
  for (const reference of statedReferences) {
    if (!exactTargetEvidence(targetFor(reference.candidate_id)).has(reference.evidence_span_id)) {
      fail('REFERENCE_EVIDENCE_INVALID');
    }
  }
  const targetMatches = result.proposals.filter(row => row.candidate_id === targetId
    && row.concept_id === 'bid.proposal');
  if (targetMatches.length !== 1) fail('TARGET_INVALID');
  const evidenceScope = new Set(result.evidence_span_ids);
  const selectedReferences = statedReferences.filter(row => row.candidate_id === targetId);
  if (selectedReferences.some(row => !evidenceScope.has(row.evidence_span_id))) {
    fail('REFERENCE_EVIDENCE_INVALID');
  }
  const diagnostics = result.diagnostics?.items || [];
  const diagnosticFor = candidateId => {
    const matches = diagnostics.filter(row => row.candidate_id === candidateId);
    if (result.diagnostics && matches.length !== 1) fail('DIAGNOSTIC_INVALID');
    return matches.length === 1 ? clone(matches[0]) : null;
  };
  const rows = [{ relation: 'STATED_REFERENCED_PROPOSAL',
    references: clone(selectedReferences), proposal: clone(targetMatches[0]),
    relation_revisions: [], diagnostic: diagnosticFor(targetId) }];
  for (const proposal of result.proposals) {
    if (proposal.candidate_id === anchor.candidate_id || proposal.candidate_id === targetId) continue;
    const matchedRevisions = (proposal.revisions || []).map(revision => ({ revision,
      references: references(revision.proposed_value, proposal.candidate_id,
        revision.revision_id).filter(row => row.candidate_id === targetId) }))
      .filter(row => row.references.length > 0);
    const matches = matchedRevisions.flatMap(row => row.references);
    if (matches.some(row => !evidenceScope.has(row.evidence_span_id)
      || !exactTargetEvidence(targetMatches[0]).has(row.evidence_span_id))) {
      fail('REFERENCE_EVIDENCE_INVALID');
    }
    if (matches.length > 0) rows.push({ relation: 'SEPARATE_PROPOSAL_REFERENCING_SAME_BID',
      references: clone(matches), proposal: clone(proposal),
      relation_revisions: clone(matchedRevisions.map(row => row.revision)),
      diagnostic: diagnosticFor(proposal.candidate_id) });
  }
  const common = { ordinary_analysis_job_id: input.ordinary_analysis_job_id,
    read_scope: clone(result.read_scope),
    analysis_snapshot_id: result.analysis_snapshot_id,
    anchor_candidate_id: anchor.candidate_id, stated_revision_id: revisionMatches[0].revision_id,
    referenced_candidate_id: targetId };
  const pages = planPages(common, rows);
  const matches = pages.filter(page => page.cursor === input.cursor);
  if (matches.length !== 1) fail('CURSOR_INVALID');
  return clone(matches[0]);
}

module.exports = { MAX_PAGE_BYTES, MAX_PAGE_ROWS, SCHEMA, projectLinkedProposalsPage };
