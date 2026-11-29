'use strict';

const { loadOrdinaryDraftPage } = require('./ordinary-analysis-client');
const { decodeOrdinaryAnalysisDraftPage }
  = require('./ordinary-analysis-draft-pages');
const { ordinaryDraftProposalOccurrenceId }
  = require('./ordinary-chronological-account-contract');

const IDS = Object.freeze({
  job: /^ordinary-analysis-job:[a-f0-9]{64}$/,
  snapshot: /^analysis-snapshot:[a-f0-9]{64}$/,
  run: /^analysis-run:[a-f0-9]{64}$/,
  occurrence: /^occurrence:[a-f0-9]{64}$/,
  audit: /^candidate-source-audit:[a-f0-9]{64}$/,
  revision: /^revision:[a-f0-9]{64}$/
});
const MAX_MATCHING_RECORDS = 25;
const REASON_TEXT = Object.freeze({
  ORIGINAL_EXTRACTION_FINDING: 'The original extraction flagged this event record.',
  LATER_REVISIONS_NOT_DISPLAYED: 'Later revisions are saved. The original value is shown.',
  COMPETING_REVISIONS: 'Saved later revisions conflict. No later version has been selected.',
  UNVERIFIED_CANDIDATE: 'The event record did not pass the saved checks for its category, required details or source text.',
  FIELD_SUPPORT_INCOMPLETE: 'Source support is incomplete for one or more original fields.',
  CONCEPT_FIT_NOT_SUPPORTED: 'The source check has not confirmed that the passage fits this event type.',
  ORIGINAL_AUDIT_FINDING: 'The source check recorded an issue with the original event record.',
  DEPENDENCY_AUDIT_FINDING: 'A referenced original event has a source-check issue.',
  CURRENT_REFERENCE_FINDING: 'The saved checks flagged a reference in the displayed value.'
});
const EXTRACTION_REASON_TEXT = Object.freeze({
  KNOWN_CONCEPT_INADEQUATE_PROOF: 'The saved extraction recognised this event type but marked its proof as inadequate. Compare the displayed fields with the cited source.',
  KNOWN_CONCEPT_EXACT_PROOF: 'The saved extraction recognised this event type and found exact source text.',
  COMPETING_CLARIFICATION_PROPOSED: 'The saved extraction found competing later versions of this event.',
  LATER_CONTEXT_CLARIFICATION_PROPOSED: 'The saved extraction found later context that may change this event.',
  POST_READ_REFERENCE_FOLLOWUP_PROPOSED: 'The saved extraction marked a source reference for follow-up.',
  STRUCTURAL_GROUP_EXTRACTION_PROPOSED: 'The saved extraction created this event from a grouped source passage.',
  PROCESS_REFERENCE_UNRESOLVED: 'The saved extraction could not verify which other event this record refers to.',
  SUPPORTED_UNKNOWN_CONCEPT: 'The saved extraction found source support but did not map the event to a known category.'
});
const NO_FINER_DETAIL = 'The saved result gives no finer source-audit explanation.';

function invalid(code = 'ORDINARY_INSPECTION_ISSUE_PAGE_INVALID') {
  throw new Error(code);
}
function same(left, right) { return JSON.stringify(left) === JSON.stringify(right); }
function extractionText(reason) {
  if (reason == null) return 'The saved extraction gives no specific disposition reason.';
  return EXTRACTION_REASON_TEXT[reason] || `The saved extraction recorded: ${reason.replaceAll('_', ' ').toLowerCase()}.`;
}

function createInspectionIssueLoader({ jobId, analysisSnapshotId, readScope,
  initialDraftPage = null, fetchPage = loadOrdinaryDraftPage, fetchIssueDetail = null }) {
  if (!IDS.job.test(jobId || '') || !IDS.snapshot.test(analysisSnapshotId || '')
    || !readScope || Object.keys(readScope).length !== 1
    || !IDS.run.test(readScope.analysis_run_id || '') || typeof fetchPage !== 'function'
    || (fetchIssueDetail !== null && typeof fetchIssueDetail !== 'function')) {
    invalid('ORDINARY_INSPECTION_ISSUE_INPUT_INVALID');
  }
  const boundReadScope = Object.freeze({ analysis_run_id: readScope.analysis_run_id });
  const pages = new Map();

  function verify(page, cursor) {
    let decoded;
    try { decoded = decodeOrdinaryAnalysisDraftPage(200, page, jobId); } catch {
      invalid();
    }
    if (decoded.analysis_snapshot_id !== analysisSnapshotId
      || decoded.result.analysis_snapshot_id !== analysisSnapshotId
      || !same(decoded.result.read_scope, boundReadScope)
      || decoded.result.cursor !== cursor || !decoded.result.diagnostics
      || decoded.result.diagnostics.analysis_snapshot_id !== analysisSnapshotId) invalid();
    return decoded;
  }

  if (initialDraftPage) pages.set('', verify(initialDraftPage, null));

  async function pageAt(cursor) {
    const key = cursor || '';
    if (pages.has(key)) return pages.get(key);
    const pending = Promise.resolve().then(() => fetchPage({ jobId, cursor }))
      .then(page => {
        const verified = verify(page, cursor);
        pages.set(key, verified);
        return verified;
      }).catch(error => {
        pages.delete(key);
        throw error;
      });
    pages.set(key, pending);
    return pending;
  }

  return async function inspectionLoader({ occurrenceId, expectedRecordCount, includedRecordIds = null }) {
    if (!IDS.occurrence.test(occurrenceId || '') || !Number.isSafeInteger(expectedRecordCount)
      || expectedRecordCount < 1 || expectedRecordCount > MAX_MATCHING_RECORDS) {
      invalid('ORDINARY_INSPECTION_ISSUE_INPUT_INVALID');
    }
    if (includedRecordIds !== null && (!Array.isArray(includedRecordIds)
      || new Set(includedRecordIds).size !== includedRecordIds.length
      || includedRecordIds.some(id => !/^candidate:[a-f0-9]{64}$/.test(id || '')))) {
      invalid('ORDINARY_INSPECTION_ISSUE_INPUT_INVALID');
    }
    const allowed = includedRecordIds === null ? null : new Set(includedRecordIds);
    const records = [];
    const candidates = new Set();
    const cursors = new Set();
    let cursor = null;
    while (true) {
      const key = cursor || '';
      if (cursors.has(key)) invalid();
      cursors.add(key);
      const page = await pageAt(cursor);
      page.result.proposals.forEach((proposal, index) => {
        if (allowed && !allowed.has(proposal.candidate_id)) return;
        let proposalOccurrenceId;
        try { proposalOccurrenceId = ordinaryDraftProposalOccurrenceId(proposal); }
        catch { invalid(); }
        if (proposalOccurrenceId !== occurrenceId) return;
        const diagnostic = page.result.diagnostics.items[index];
        if (!diagnostic || diagnostic.candidate_id !== proposal.candidate_id
          || candidates.has(proposal.candidate_id)) invalid();
        const reasons = diagnostic.reason_codes.map(code => REASON_TEXT[code]);
        if (reasons.some(reason => !reason)) invalid();
        const revisions = proposal.revisions.filter(row => row.revision_id
          === diagnostic.selected_revision_id && row.occurrence_id === occurrenceId);
        if (revisions.length !== 1 || !IDS.revision.test(diagnostic.selected_revision_id || '')) invalid();
        const revision = revisions[0];
        candidates.add(proposal.candidate_id);
        records.push({ candidate_id: proposal.candidate_id, concept_id: proposal.concept_id,
          exception_state: diagnostic.exception_state, reasons,
          _detail_binding: { candidateSourceAuditId: page.result.diagnostics.candidate_source_audit_id,
            revisionId: diagnostic.selected_revision_id, extraction: {
              disposition: revision.disposition,
              disposition_reason: revision.disposition_reason ?? null } } });
      });
      if (records.length > expectedRecordCount) invalid();
      if (records.length === expectedRecordCount) {
        if (fetchIssueDetail === null) return { occurrence_id: occurrenceId,
          records: records.map(({ _detail_binding: omitted, ...record }) => record) };
        const detailed = [];
        for (const record of records) {
          const binding = record._detail_binding;
          if (!IDS.audit.test(binding.candidateSourceAuditId || '')) invalid();
          let detail = null;
          try {
            detail = await fetchIssueDetail({ jobId, analysisSnapshotId,
              analysisRunId: boundReadScope.analysis_run_id,
              candidateSourceAuditId: binding.candidateSourceAuditId,
              candidateId: record.candidate_id, revisionId: binding.revisionId,
              occurrenceId });
            if (detail?.analysis_snapshot_id !== analysisSnapshotId
              || detail.candidate_source_audit_id !== binding.candidateSourceAuditId
              || detail.candidate_id !== record.candidate_id
              || detail.revision_id !== binding.revisionId || detail.occurrence_id !== occurrenceId
              || detail.concept_id !== record.concept_id
              || !same(detail.extraction, binding.extraction) || !detail.source_audit) throw new Error();
          } catch { detail = null; }
          const { _detail_binding: omitted, ...base } = record;
          detailed.push({ ...base, detail_state: detail ? 'available' : 'unavailable',
            extraction: detail?.extraction || binding.extraction,
            source_audit: detail?.source_audit || null,
            what_to_review: base.reasons.includes(REASON_TEXT.ORIGINAL_EXTRACTION_FINDING)
              ? extractionText(binding.extraction.disposition_reason)
              : base.reasons.join(' ') || 'Compare the saved fields with the source checks below.' });
        }
        return { occurrence_id: occurrenceId, records: detailed };
      }
      cursor = page.result.next_cursor;
      if (cursor === null) invalid('ORDINARY_INSPECTION_ISSUE_NOT_FOUND');
    }
  };
}

module.exports = { EXTRACTION_REASON_TEXT, NO_FINER_DETAIL, REASON_TEXT,
  createInspectionIssueLoader, extractionReviewText: extractionText };
