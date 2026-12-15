'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const fixture = require('./fixtures/phase2-recorded-metsera-deal-jump-linked-result.json');
const original = require('./fixtures/phase2-recorded-metsera-deal-jump-original.json');
const { contentId } = require('../lib/storylines/phase0-analysis');
const { sha256 } = require('../lib/storylines/utf8-coordinates');

const ANCHOR_ID = 'candidate:e792121cd34e4311e0086798e103362a341005e8641657b633ec1040fd1eeb71';
const BID_ID = 'candidate:66ff353bf37909439f98a076b38f592d4da45f817bead6977879f071659bf2dd';
const NEGOTIATION_ID = 'candidate:24cac381119cd5406a5a0e18e9d99b741e0f3a95a24ff0d3f2a3e44582fdad13';

function without(value, keys) {
  return Object.fromEntries(Object.entries(value).filter(([key]) => !keys.includes(key)));
}

function record(candidateId) {
  return fixture.records.find(row => row.candidate.candidate_id === candidateId);
}

function verifyEvidence(evidence, units) {
  assert.equal(evidence.verification_state, 'EXACT_UNIQUE_MATCH');
  assert.equal(sha256(Buffer.from(evidence.quotation)), evidence.quotation_sha256);
  const unit = units.get(evidence.source_unit_id);
  assert.ok(unit);
  assert.equal(unit.document_id, evidence.document_id);
  const start = evidence.start_byte - unit.start_byte;
  const end = evidence.end_byte - unit.start_byte;
  assert.ok(start >= 0 && end <= Buffer.byteLength(unit.text) && start < end);
  assert.equal(Buffer.from(unit.text).subarray(start, end).toString('utf8'), evidence.quotation);
}

test('recorded companion binds the exact READY job and uploaded receipt', () => {
  assert.equal(fixture.fixture_schema,
    'storylines-recorded-metsera-deal-jump-linked-result/1.0.0');
  assert.equal(fixture.use, 'DEVELOPMENT_RECORDED_NOT_LEGALLY_ADJUDICATED');
  assert.equal(fixture.qualification_eligibility, 'INELIGIBLE_FOR_QUALIFICATION');
  assert.equal(fixture.human_adjudication, 'NO_HUMAN_ADJUDICATION');
  assert.equal(fixture.delivery_state, 'LIVE_LINKED_BROWSER_SOURCES_AND_RELOAD_CONFIRMED');

  assert.equal(fixture.ready_job.ordinary_analysis_job_id,
    contentId('ordinary-analysis-job', fixture.ready_job.request));
  assert.equal(fixture.ready_job.status, 'READY');
  assert.equal(fixture.ready_job.claim, null);
  assert.equal(fixture.ready_job.version, 3);
  assert.equal(fixture.ready_job.outcome.analysis_snapshot_id,
    fixture.analysis_binding.analysis_snapshot_id);
  assert.equal(fixture.ready_job.outcome.candidate_source_audit_id,
    fixture.analysis_binding.candidate_source_audit_id);
  assert.equal(fixture.result_receipt.receipt_id,
    contentId('ordinary-analysis-result-package-receipt',
      without(fixture.result_receipt, ['receipt_id'])));
  assert.equal(fixture.result_receipt.receipt_id,
    'ordinary-analysis-result-package-receipt:1bac90c55eefb4a8cb4b2c54e72a5b35e0c05923b7d2a50a8d29358d23671efc');
  assert.deepEqual(fixture.result_receipt.files.map(row => row.relative_path), [
    'local-source-bundle.json', 'combined-source-bundle.json',
    'prior-source/local-source-bundle.json', 'analysis/phase1a-analysis.json',
    'analysis/candidate-source-audit.json'
  ]);
});

test('recorded companion binds the actual serving attachment to the exact package and job', () => {
  const recorded = fixture.serving_attachment;
  const attachment = recorded.attachment;
  assert.equal(recorded.file_sha256,
    'b96b45eac31dcbd4c3c96094dd21d0507b1462d28052e981f7583723068a140a');
  assert.equal(sha256(Buffer.from(`${JSON.stringify(attachment)}\n`)), recorded.file_sha256);
  assert.equal(attachment.attachment_id,
    contentId('ordinary-analysis-serving-attachment', without(attachment, ['attachment_id'])));
  assert.equal(attachment.authority.ordinary_analysis_job_id,
    fixture.ready_job.ordinary_analysis_job_id);
  assert.equal(attachment.authority.job_version, fixture.ready_job.version);
  assert.deepEqual(attachment.authority.ready_outcome, fixture.ready_job.outcome);
  assert.deepEqual(attachment.authority.request_binding, fixture.ready_job.request.binding);
  assert.deepEqual(attachment.authority.package_files, fixture.result_receipt.files);
  assert.equal(attachment.result_package_receipt_id, fixture.result_receipt.receipt_id);
  assert.equal(attachment.authority.derivation_version,
    'storylines-ordinary-analysis-serving-derivation/1.1.0');
  assert.equal(attachment.authority.derivation_digest,
    '3838bebde07aec8b66ab032bbab25d600e1f006964061f6151c8f74ebf969498');
  assert.deepEqual(attachment.manifest_descriptor, {
    sha256: '13c0dc6ee69cc47ed13005c13c0d1ff911c8dbb246b6c9dcafe14521e53f6d43',
    byte_length: 58534,
    serving_manifest_id:
      'ordinary-analysis-serving-manifest:0f8a1da0b37530f12b17f03792ed585613a990c6c437f1d9dd0e6d25193b836b'
  });
});

test('recorded companion binds a compact exact projection of the external live response', () => {
  const live = fixture.live_linked_page;
  const page = live.page_projection;
  assert.equal(live.state, 'ACTUAL_LIVE_API_RESPONSE_CONFIRMED');
  assert.equal(live.response_sha256,
    '611a6535c3bd7dcbca84414827e7871687dc3784e875c727502b1291bdb376bf');
  assert.equal(live.response_byte_length, 32335);
  assert.equal(live.response_contents, 'EXTERNAL_ACTUAL_RESPONSE_NOT_EMBEDDED');
  assert.equal(live.page_projection_kind, 'COMPACT_EXACT_FIELD_PROJECTION');
  assert.deepEqual(live.observed_linked_open_ms, [1862, 1870, 1874, 42407]);
  assert.equal(live.observed_min_ms, Math.min(...live.observed_linked_open_ms));
  assert.equal(live.observed_max_ms, Math.max(...live.observed_linked_open_ms));
  assert.equal(live.timing_interpretation, 'OBSERVED_RUNS_NOT_A_LATENCY_GUARANTEE');
  assert.equal(live.status, 'ready');
  assert.equal(live.ordinary_analysis_job_id, fixture.ready_job.ordinary_analysis_job_id);
  assert.equal(live.analysis_run_id, fixture.analysis_binding.analysis_run_id);
  assert.equal(live.analysis_snapshot_id, fixture.analysis_binding.analysis_snapshot_id);
  assert.equal(page.schema, 'storylines-linked-proposals-page/1.0.0');
  assert.equal(page.anchor_candidate_id, fixture.expected_display.anchor_candidate_id);
  assert.equal(page.stated_revision_id, fixture.expected_display.stated_revision_id);
  assert.equal(page.referenced_candidate_id, fixture.expected_display.referenced_candidate_id);
  assert.deepEqual({ total_rows: page.total_rows, start_ordinal: page.start_ordinal,
    cursor: page.cursor, next_cursor: page.next_cursor },
  { total_rows: 5, start_ordinal: 0, cursor: null, next_cursor: null });
  assert.deepEqual(page.rows.map(row => [row.relation, row.candidate_id, row.concept_id]), [
    ['STATED_REFERENCED_PROPOSAL', BID_ID, 'bid.proposal'],
    ['SEPARATE_PROPOSAL_REFERENCING_SAME_BID',
      'candidate:74a9f01d7515b175ce05f4fb77b6684ec04bda21a4b2f7b5b50838aa18c15342',
      'contact.event'],
    ['SEPARATE_PROPOSAL_REFERENCING_SAME_BID',
      'candidate:98bcf369564081bb0f3531bde620bf9e96267f45dcb24d5f236be12b57a414ef',
      'bid.change'],
    ['SEPARATE_PROPOSAL_REFERENCING_SAME_BID', NEGOTIATION_ID, 'negotiation.event'],
    ['SEPARATE_PROPOSAL_REFERENCING_SAME_BID',
      'candidate:25230146652c0b269de78dd20d44a96ab804d1a51cc915b26b3d4d96c23f3e9d',
      'governance.decision']
  ]);
  assert.deepEqual(page.rows[3].conditions, [fixture.expected_display.deadline]);
  assert.equal(page.rows[0].reference_owner_revision_ids[0], page.stated_revision_id);
  assert.equal(page.rows[3].relation_revision_ids[0],
    'revision:135a96a35d286d8ef21f717c5d8def303e8111b7adc0c274cd8206a294634a2b');
});

test('recorded companion binds the final read-only browser evidence and reload proof', () => {
  const browser = fixture.browser_projection;
  assert.equal(browser.state, 'ACTUAL_ROWS_DEADLINE_SOURCES_AND_RELOAD_CONFIRMED');
  assert.equal(browser.observation_origin, 'MANAGER_BROWSER_RUN');
  assert.equal(browser.deployment_url,
    'https://deal-storylines-ozk9voi3c-codenamehashs-projects.vercel.app');
  assert.equal(browser.deployment_commit, '374b252');
  assert.deepEqual(browser.browser_check, {
    script_contents: 'EXTERNAL_ACTUAL_SCRIPT_NOT_EMBEDDED',
    script_sha256: '44242b84177d1757b78792595f47e246f70cc1aeb48bc72c200b557e0dfd5dd2',
    arguments: ['https://deal-storylines-ozk9voi3c-codenamehashs-projects.vercel.app',
      'admin', '--combined'], exit_code: 0, linked_open_elapsed_ms: 42407
  });
  assert.equal(browser.displayed_row_count, 5);
  assert.equal(browser.displayed_deadline, fixture.expected_display.deadline);
  assert.deepEqual(browser.opened_deadline_evidence, {
    evidence_span_id: fixture.expected_display.deadline_evidence_span_id,
    quotation: 'development and regulatory milestones by specified deadlines, which milestones '
      + 'and deadlines were consistent with the CVR Agreement. The November 4 Novo Nordisk '
      + 'Proposal stated that it would be void if not accepted by November 6, 2025 at 10:00 '
      + 'a.m. Eastern Time.'
  });
  assert.deepEqual(browser.prior_signing_evidence, {
    http_status: 200,
    evidence_span_id: 'evidence-span:22a40554761440e9c32b4de8bede78991623566884bffdcb200d6b54b15e90cd',
    document_id: '3d7aa015e33327d27d15f8d0c2c2d25d96f28b6e7cd83f4c270f82a35dc96b0b',
    quotation: 'Following the conclusion of the September 21 Board meeting, Metsera, Pfizer and '
      + 'Merger Sub executed and delivered the Merger Agreement and Metsera, Pfizer and the '
      + 'stockholder parties thereto executed and delivered the Voting and Support Agreements.'
  });
  assert.equal(browser.source_click_state, 'EXACT_DEADLINE_EVIDENCE_CONFIRMED');
  assert.equal(browser.reload_state, 'ANCHOR_REFIND_CONFIRMED');
  assert.equal(browser.page_errors, 0);
  assert.equal(browser.write_requests, 0);
  assert.deepEqual(browser.screenshot, {
    contents: 'EXTERNAL_ACTUAL_SCREENSHOT_NOT_EMBEDDED',
    sha256: 'a4dadcb489184d6fefd5ce79dd1d48604631fffb96390b0c793e356ded110938',
    width: 1314, height: 8331
  });
  assert.equal(fixture.expected_display.assertion_state,
    'ACTUAL_BROWSER_ROWS_DEADLINE_SOURCES_AND_RELOAD_CONFIRMED');
});

test('recorded companion binds the read-only reopen of the external actual package', () => {
  const reopened = fixture.offline_package_reopen;
  assert.equal(reopened.state, 'ACTUAL_PACKAGE_REOPENED');
  assert.equal(reopened.package_contents, 'EXTERNAL_ACTUAL_PACKAGE_NOT_EMBEDDED');
  assert.equal(reopened.verifier, 'reopenOrdinaryAnalysisResultPackageWithArtifact');
  assert.equal(reopened.model_provider_calls, 0);
  assert.equal(reopened.network_calls, 0);
  assert.equal(reopened.process_calls, 0);
  assert.equal(reopened.files_unchanged_after_reopen, true);
  assert.equal(reopened.receipt_id, fixture.result_receipt.receipt_id);
  assert.equal(reopened.analysis_run_id, fixture.analysis_binding.analysis_run_id);
  assert.equal(reopened.analysis_snapshot_id, fixture.analysis_binding.analysis_snapshot_id);
  assert.equal(reopened.candidate_source_audit_id,
    fixture.analysis_binding.candidate_source_audit_id);
  assert.equal(reopened.source_bundle_id, fixture.source_binding.primary_source_bundle.bundle_id);
  assert.equal(reopened.combined_source_bundle_id,
    fixture.source_binding.combined_source_bundle_id);
  assert.equal(reopened.projection_schema, 'storylines-read-scope/1.0.0');
  assert.deepEqual(reopened.file_hashes, Object.fromEntries(
    fixture.result_receipt.files.map(row => [row.relative_path, row.sha256])));
});

test('recorded companion preserves the original fixture and binds both admitted SEC documents', () => {
  const originalPath = path.join(__dirname, 'fixtures', fixture.original_fixture.relative_path);
  assert.equal(sha256(fs.readFileSync(originalPath)), fixture.original_fixture.sha256);
  assert.equal(original.candidate.candidate_id, fixture.original_fixture.candidate_id);
  assert.equal(original.base_revision.revision_id, fixture.original_fixture.base_revision_id);
  for (const key of ['analysis_snapshot_id', 'candidate_source_audit_id', 'current_projection']) {
    assert.equal(Object.hasOwn(original, key), false);
  }

  assert.equal(fixture.source_binding.combined_source_bundle_id,
    'combined-local-source-bundle:c29baaf1ad5d1d72eadd3402f291eb57bd3388851778956462ac4a171c2f4b78');
  assert.equal(fixture.source_binding.combined_admission_set_id,
    '504ff4df0e6fa278f88d5a663ccc2575e2fcede44e41fd70c9146eca3347ec0e');
  assert.equal(fixture.source_binding.documents.length, 2);
  assert.deepEqual(fixture.source_binding.documents.map(row => row.sec_identity), [{
    issuer_cik: '0002040807', accession_number: '0001193125-25-273435',
    document_name: 'd94128ddefa14a.htm', source_role: 'PROXY_SUPPLEMENT'
  }, {
    issuer_cik: '0002040807', accession_number: '0001193125-25-242494',
    document_name: 'd53787ddefm14a.htm', source_role: 'MERGER_PROXY_DEFINITIVE'
  }]);
  assert.deepEqual(fixture.source_binding.documents.map(row => row.admission_set_id), [
    'e9554023477fe3eb7456c0b98ddc237992e954619876bbb5561da4d23b4f0071',
    '86cf8134ec15f41c35503c24843af81a140e70b279ea6abff1139a94aa968b50'
  ]);
});

test('recorded companion binds exact candidate and revision identities without merging values', () => {
  assert.deepEqual(fixture.records.map(row => row.candidate.candidate_id),
    [ANCHOR_ID, BID_ID, NEGOTIATION_ID]);
  for (const row of fixture.records) {
    const candidate = row.candidate;
    const identity = Object.fromEntries([
      'concept_id', 'value', 'document_id', 'source_unit_id', 'evidence',
      'producer_model_run_id', 'extraction_profile_id', 'extraction_profile_version',
      'field_evidence'
    ].map(key => [key, candidate[key]]));
    assert.equal(contentId('candidate', identity), candidate.candidate_id);
    for (const revision of row.revisions) {
      const revisionBody = Object.hasOwn(revision, 'prior_revision_id')
        || Object.hasOwn(revision, 'prior_revision_ids')
        ? without(revision, ['revision_id'])
        : without(revision, ['revision_id', 'candidate_id']);
      assert.equal(contentId('revision', revisionBody), revision.revision_id);
      assert.equal(revision.candidate_id, candidate.candidate_id);
      assert.equal(revision.review_state, 'PROPOSED');
    }
  }

  const anchor = record(ANCHOR_ID);
  assert.deepEqual(anchor.revisions.map(row => row.revision_id), [
    'revision:8e2ee4e4003e8369c2de66ae697fdd330147f101ff5b75a84b775dfee4cb6044',
    'revision:a26a48b0ef9a646c958452823479d565abee591ea86f37c6ebe288cc23758e5e'
  ]);
  assert.deepEqual(anchor.revisions[0].proposed_value.related_event_references, []);
  assert.deepEqual(anchor.revisions[1].proposed_value.related_event_references, [{
    kind: 'CANDIDATE', candidate_id: BID_ID, concept_id: 'bid.proposal',
    evidence_span_id: fixture.expected_display.reference_evidence_span_id
  }]);
  assert.notDeepEqual(anchor.revisions[0].proposed_value, anchor.revisions[1].proposed_value);
});

test('recorded companion keeps the original-value audit limitation and exact machine proposal', () => {
  assert.equal(fixture.analysis_binding.audit_status, 'ready');
  assert.equal(fixture.analysis_binding.audit_target_scope, 'ORIGINAL_CANDIDATE_PROPOSALS');
  assert.deepEqual(fixture.analysis_binding.audit_revision_limit, {
    revision_id: 'revision:a26a48b0ef9a646c958452823479d565abee591ea86f37c6ebe288cc23758e5e',
    state: 'NOT_IN_ORIGINAL_CANDIDATE_PROPOSALS_AUDIT'
  });
  assert.equal(fixture.analysis_binding.audit_coverage.state, 'PARTIAL');
  assert.equal(fixture.analysis_binding.audit_coverage.field_support_state, 'PARTIAL');
  assert.equal(fixture.analysis_binding.audit_coverage.absence_of_other_contradictions,
    'NOT_CLAIMED');
  assert.deepEqual(fixture.analysis_binding.audit_coverage.missing_candidate_ids, []);

  const anchor = record(ANCHOR_ID);
  const bid = record(BID_ID);
  const negotiation = record(NEGOTIATION_ID);
  assert.equal(anchor.audit_assessment.evidence_state, 'SUPPORTED');
  assert.equal(anchor.audit_assessment.concept_fit.state, 'SUPPORTED');
  assert.deepEqual(anchor.audit_proposals, []);
  assert.equal(negotiation.audit_assessment.evidence_state, 'SUPPORTED');
  assert.equal(negotiation.audit_assessment.concept_fit.state, 'SUPPORTED');
  assert.deepEqual(negotiation.audit_proposals, []);
  assert.equal(bid.audit_assessment.evidence_state, 'PARTIAL');
  assert.equal(bid.audit_assessment.field_support.find(row =>
    row.json_pointer === '/consideration').origin, 'UNSUPPORTED');
  assert.equal(bid.audit_assessment.concept_fit.state, 'SUPPORTED');
  assert.equal(bid.audit_proposals.length, 1);
  assert.equal(bid.audit_proposals[0].proposal_state, 'MACHINE_PROPOSED');
  assert.equal(bid.audit_proposals[0].proposal_kind, 'NORMALISED_CANDIDATE_VALUE');
  assert.match(bid.audit_proposals[0].proposed_value.source_binding_characterisation,
    /void if not accepted by November 6, 2025 at 10:00 a\.m\. Eastern Time/u);
  assert.notDeepEqual(bid.candidate.value, bid.audit_proposals[0].proposed_value);
  assert.deepEqual(bid.model_runs.map(row => row.status), ['FAILED', 'COMPLETED']);
  assert.equal(new Set(bid.model_runs.map(row => row.request_digest)).size, 1);
});

test('recorded companion closes every selected evidence citation over exact source bytes', () => {
  const units = new Map(fixture.source_units.map(unit => [unit.source_unit_id, unit]));
  assert.equal(units.size, 4);
  for (const unit of units.values()) {
    assert.equal(Buffer.byteLength(unit.text), unit.end_byte - unit.start_byte);
    assert.equal(sha256(Buffer.from(unit.text)), unit.text_sha256);
  }
  for (const row of fixture.records) {
    verifyEvidence(row.candidate.evidence, units);
    for (const evidence of row.candidate.supporting_evidence || []) {
      verifyEvidence(evidence, units);
    }
  }
  const auditEvidence = new Map(fixture.audit_evidence.map(row => [row.evidence_span_id, row]));
  assert.equal(auditEvidence.size, fixture.audit_evidence.length);
  for (const evidence of auditEvidence.values()) verifyEvidence(evidence, units);
  const cited = new Set();
  const collect = value => {
    if (typeof value === 'string' && value.startsWith('candidate-source-audit-evidence:')) {
      cited.add(value);
    } else if (value && typeof value === 'object') Object.values(value).forEach(collect);
  };
  fixture.records.forEach(collect);
  assert.deepEqual([...auditEvidence.keys()].sort(), [...cited].sort());
});

test('recorded display labels the deadline as a separate same-bid proposal', () => {
  const display = fixture.expected_display;
  assert.deepEqual({ anchor: display.anchor_candidate_id, bid: display.referenced_candidate_id,
    related: display.related_candidate_id },
  { anchor: ANCHOR_ID, bid: BID_ID, related: NEGOTIATION_ID });
  assert.equal(display.referenced_label, 'STATED_REFERENCED_PROPOSAL');
  assert.equal(display.related_label, 'SEPARATE_PROPOSAL_REFERENCING_SAME_BID');
  assert.equal(display.deadline,
    'Acceptance by November 6, 2025 at 10:00 a.m. Eastern Time.');
  assert.equal(display.assertion_state,
    'ACTUAL_BROWSER_ROWS_DEADLINE_SOURCES_AND_RELOAD_CONFIRMED');
  const negotiation = record(NEGOTIATION_ID);
  assert.deepEqual(negotiation.revisions[0].proposed_value.conditions, [display.deadline]);
  assert.equal(negotiation.revisions[0].evidence_span_id,
    display.deadline_evidence_span_id);
  assert.equal(negotiation.revisions[0].proposed_value.related_event_references[0].candidate_id,
    BID_ID);
  assert.equal(negotiation.revisions[0].proposed_value.related_event_references[0].evidence_span_id,
    display.reference_evidence_span_id);
});
