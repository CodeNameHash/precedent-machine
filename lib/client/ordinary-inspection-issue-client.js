'use strict';

const { loadOrdinaryDraftPage } = require('./ordinary-analysis-client');
const { decodeOrdinaryAnalysisDraftPage }
  = require('./ordinary-analysis-draft-pages');
const { ordinaryDraftProposalOccurrenceId }
  = require('./ordinary-chronological-account');

const IDS = Object.freeze({
  job: /^ordinary-analysis-job:[a-f0-9]{64}$/,
  snapshot: /^analysis-snapshot:[a-f0-9]{64}$/,
  run: /^analysis-run:[a-f0-9]{64}$/,
  occurrence: /^occurrence:[a-f0-9]{64}$/
});
const REASON_TEXT = Object.freeze({
  ORIGINAL_EXTRACTION_FINDING: 'The original extraction flagged this proposal.',
  LATER_REVISIONS_NOT_DISPLAYED: 'Later revisions are saved. The original value is shown.',
  COMPETING_REVISIONS: 'Saved later revisions conflict. No later version has been selected.',
  UNVERIFIED_CANDIDATE: 'The proposal did not pass the saved checks for its category, required details or source text.',
  FIELD_SUPPORT_INCOMPLETE: 'Source support is incomplete for one or more original fields.',
  CONCEPT_FIT_NOT_SUPPORTED: 'The source check has not confirmed that the passage fits this proposal type.',
  ORIGINAL_AUDIT_FINDING: 'The source check recorded an issue with the original proposal.',
  DEPENDENCY_AUDIT_FINDING: 'A referenced original proposal has a source-check issue.',
  CURRENT_REFERENCE_FINDING: 'The saved checks flagged a reference in the displayed value.'
});

function invalid(code = 'ORDINARY_INSPECTION_ISSUE_PAGE_INVALID') {
  throw new Error(code);
}
function same(left, right) { return JSON.stringify(left) === JSON.stringify(right); }

function createInspectionIssueLoader({ jobId, analysisSnapshotId, readScope,
  initialDraftPage = null, fetchPage = loadOrdinaryDraftPage }) {
  if (!IDS.job.test(jobId || '') || !IDS.snapshot.test(analysisSnapshotId || '')
    || !readScope || Object.keys(readScope).length !== 1
    || !IDS.run.test(readScope.analysis_run_id || '') || typeof fetchPage !== 'function') {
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

  return async function inspectionLoader({ occurrenceId, expectedRecordCount }) {
    if (!IDS.occurrence.test(occurrenceId || '') || !Number.isSafeInteger(expectedRecordCount)
      || expectedRecordCount < 1) invalid('ORDINARY_INSPECTION_ISSUE_INPUT_INVALID');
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
        let proposalOccurrenceId;
        try { proposalOccurrenceId = ordinaryDraftProposalOccurrenceId(proposal); }
        catch { invalid(); }
        if (proposalOccurrenceId !== occurrenceId) return;
        const diagnostic = page.result.diagnostics.items[index];
        if (!diagnostic || diagnostic.candidate_id !== proposal.candidate_id
          || candidates.has(proposal.candidate_id)) invalid();
        const reasons = diagnostic.reason_codes.map(code => REASON_TEXT[code]);
        if (reasons.some(reason => !reason)) invalid();
        candidates.add(proposal.candidate_id);
        records.push({ candidate_id: proposal.candidate_id, concept_id: proposal.concept_id,
          exception_state: diagnostic.exception_state, reasons });
      });
      if (records.length > expectedRecordCount) invalid();
      if (records.length === expectedRecordCount) {
        return { occurrence_id: occurrenceId, records };
      }
      cursor = page.result.next_cursor;
      if (cursor === null) invalid('ORDINARY_INSPECTION_ISSUE_NOT_FOUND');
    }
  };
}

module.exports = { REASON_TEXT, createInspectionIssueLoader };
