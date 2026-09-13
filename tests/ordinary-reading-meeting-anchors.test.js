'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');

const { deriveOrdinaryReadingMeetingAnchors }
  = require('../lib/server/ordinary-reading-meeting-anchors');
const { contentId } = require('../lib/storylines/phase0-analysis');

const id = (kind, number) => `${kind}:${number.toString(16).padStart(64, '0')}`;
const SNAPSHOT_ID = 'analysis-snapshot:dc52063ee8a9a5d491a2faab6c62dd5e6d7e2a098439e6ae9786bc120e54a348';
const RUN_ID = 'analysis-run:b456cf959e092deb345f08b5999005b91ac899e6358487c7f90a069abd47d569';
const DOCUMENT_ID = '6dd38b82f0d0c5e0b8fad582bff5fda50be4733aaa390fa8e736dcecb856086c';
const UNIT_ID = 'source-unit:877ebd45e2be1cf6ff29c3fc54121ec3a2963f7a1a9cd4442d805d51bbc25e9c';
const MEETING_CANDIDATE = 'candidate:1d1706147211696502d94b988a36524cd07bd7c26b573e12fd252ff03b4f03ad';
const MEETING_OCCURRENCE = 'occurrence:b73037f030bef9de9860db85bdd7c0768c4adb03e1d8341a027065f0aeea24c4';
const MEETING_REVISION = 'revision:d2f000430d37693d8ca67ee27195dc7f63531b2d9563b975199a4762dc5e1362';
const SOURCE_TEXT = 'On June 3, 2025, the Board held a meeting at which members of Metsera management were present. '
  + 'At the meeting, the Board reviewed the June 2 Pfizer Proposal. Following discussion, the Board '
  + 'determined to (i) communicate to Pfizer that the June 2 Pfizer Proposal was insufficient, (ii) '
  + 'continue to engage with Pfizer with a view to improving Pfizer’s proposal and (iii) continue to '
  + 'assess opportunities for strategic transactions. Following the Board meeting, representatives of '
  + 'Metsera management sent a letter to representatives of Pfizer rejecting the June 2 Pfizer Proposal, '
  + 'noting that the proposal significantly undervalued Metsera.';
const MEETING_QUOTATION = 'On June 3, 2025, the Board held a meeting at which members of Metsera '
  + 'management were present. At the meeting, the Board reviewed the June 2 Pfizer Proposal.';
const DECISION_QUOTATION = 'Following discussion, the Board determined to (i) communicate to Pfizer '
  + 'that the June 2 Pfizer Proposal was insufficient, (ii) continue to engage with Pfizer with a view '
  + 'to improving Pfizer’s proposal and (iii) continue to assess opportunities for strategic transactions.';
const meetingEvidenceId = 'evidence-span:40f4333c023341092fea3d5a80a50daa86ed6e2e0b9b6044c26fb349af0fb592';
const decisionEvidenceId = 'evidence-span:7b49d5969a2d7f6acbea8986084be4631b4c3582a21799e2c4bec52e2ca7a279';

const decisions = [{
  candidate: 'candidate:10ea741b611c5109607342f243f6e4e8bdf93596b431e293fc4ee7ba72e42778',
  occurrence: 'occurrence:33f94aaa8cba00d9c3408784d7b512487d759366309bfd8302d2eb49a8a135b6',
  revision: 'revision:39803b31fa625b8364e833b964e6f32e807fbf316519949e447291527b0d8795',
  unresolved: 'unresolved-reference:e1eb863298e409833b182bb4500d897333d7215728aceef0ff7a10ce617b9de4',
  action: 'Determined to continue to engage with Pfizer with a view to improving Pfizer’s proposal.',
  subject: 'Continued engagement with Pfizer to improve its proposal'
}, {
  candidate: 'candidate:6e01072be81ed2701abdb31e3182275e9b4680afb87cdc6e6a12b1083042df9f',
  occurrence: 'occurrence:008eaa101d1f71315fa8c497673d49ca090381363fef26068739ae8f99274ba3',
  revision: 'revision:e39f45668ca8aefee89bcf2942e4b41784141c8919cdb22eccc3ae6cd6a35969',
  unresolved: 'unresolved-reference:57e7594cfc171fcc6493ff51dbfb42e68e8f56ddb1d076fecf0a6fd783cf1e9f',
  action: 'Determined to communicate to Pfizer that the June 2 Pfizer Proposal was insufficient.',
  subject: 'Response to the June 2 Pfizer Proposal'
}, {
  candidate: 'candidate:c32112e3e08cbd51c36d6302e8d60cd55fefb1ac513b8de96c033da4eb158f34',
  occurrence: 'occurrence:5aacd9a612733f278f51fb1a93f9d20ead69e87378b312a8354df4cadd0f793a',
  revision: 'revision:425995a9d12ce9247e7d2f2fd29a2a85bbb5328f212b98c9998cf1d5d5dabf82',
  unresolved: 'unresolved-reference:28feae4c7ae34552fabefadb5bd0396012914ef0a061f538d679964228057740',
  action: 'Determined to continue to assess opportunities for strategic transactions.',
  subject: 'Continued assessment of opportunities for strategic transactions'
}];

function evidence(evidence_span_id, quotation, start_byte, end_byte, source_unit_id = UNIT_ID) {
  return { evidence_span_id, document_id: DOCUMENT_ID, source_unit_id, start_byte, end_byte,
    quotation, quotation_sha256: createHash('sha256').update(quotation).digest('hex'),
    verification_state: 'EXACT_UNIQUE_MATCH' };
}
function candidate(candidate_id, concept_id, value, selectedEvidence, source_unit_id = UNIT_ID) {
  return { candidate_id, concept_id, value, document_id: DOCUMENT_ID, source_unit_id,
    evidence: selectedEvidence };
}
function occurrence(occurrence_id, concept_id, source_unit_id = UNIT_ID) {
  return { occurrence_id, concept_id, document_id: DOCUMENT_ID, source_unit_id };
}
function record(candidate_id, occurrence_id, concept_id, value, revision_id, evidence_span_id) {
  return { record_id: candidate_id, record_kind: 'DRAFT_PROPOSAL', concept_id, value,
    evidence_span_ids: [evidence_span_id], occurrence_id, selected_revision_id: revision_id,
    later_revisions: [], review_state: 'PROPOSED', qualification: null, exception_state: 'FLAGGED',
    automation_outcome: null };
}
function timedOccurrence(selectedRecord, date) {
  return { occurrence_id: selectedRecord.occurrence_id,
    timing: { state: 'EXACT_DATE', field: selectedRecord.concept_id === 'meeting.occurrence'
      ? 'meeting_date' : 'decision_date', label: date, sort_key: date }, records: [selectedRecord] };
}
function recordedJune3() {
  const meetingEvidence = evidence(meetingEvidenceId, MEETING_QUOTATION, 144105, 144262);
  const decisionEvidence = evidence(decisionEvidenceId, DECISION_QUOTATION, 144263, 144536);
  const meetingValue = { meeting_date: '2025-06-03',
    meeting_label: 'Board meeting to review the June 2 Pfizer Proposal' };
  const meetingCandidate = candidate(MEETING_CANDIDATE, 'meeting.occurrence', meetingValue,
    meetingEvidence);
  const decisionCandidates = decisions.map(row => candidate(row.candidate, 'governance.decision', {
    conditions: [], decision_action: row.action, decision_body: 'the Board',
    decision_date: '2025-06-03', related_event_references: [],
    relative_time: 'Following discussion', subject: row.subject
  }, decisionEvidence));
  const candidates = [meetingCandidate, ...decisionCandidates];
  const revisions = [{ revision_id: MEETING_REVISION, occurrence_id: MEETING_OCCURRENCE,
    candidate_id: MEETING_CANDIDATE, proposed_value: meetingValue,
    evidence_span_id: meetingEvidenceId }, ...decisions.map((row, index) => ({
    revision_id: row.revision, occurrence_id: row.occurrence, candidate_id: row.candidate,
    proposed_value: decisionCandidates[index].value, evidence_span_id: decisionEvidenceId }))];
  const meetingRecord = record(MEETING_CANDIDATE, MEETING_OCCURRENCE, 'meeting.occurrence',
    meetingValue, MEETING_REVISION, meetingEvidenceId);
  meetingRecord.exception_state = 'NONE_RECORDED';
  const decisionRecords = decisions.map((row, index) => record(row.candidate, row.occurrence,
    'governance.decision', decisionCandidates[index].value, row.revision, decisionEvidenceId));
  const account = { schema: 'storylines-ordinary-chronological-account/1.0.0',
    scope_kind: 'ANALYSIS_RUN', read_scope: { analysis_run_id: RUN_ID },
    transaction_id: '1cf52f329e480f8186f696e36c3f569ac4716c725bb3d45d830f03a9089d6d7a',
    analysis_snapshot_id: SNAPSHOT_ID, record_count: 4, occurrence_count: 4,
    dated_occurrences: [meetingRecord, ...decisionRecords].map(row =>
      timedOccurrence(row, '2025-06-03')), uncertain_occurrences: [],
    coverage: { status: 'COMPLETE', source_gaps_present: false, source_scope: null,
      qualification: 'UNQUALIFIED_DRAFT' } };
  const sourceUnit = { source_unit_id: UNIT_ID, document_id: DOCUMENT_ID,
    start_byte: 144105, end_byte: 144744,
    text_sha256: createHash('sha256').update(SOURCE_TEXT).digest('hex'), text: SOURCE_TEXT };
  const unresolved_references = decisions.map(row => ({ unresolved_reference_id: row.unresolved,
    reference_text: 'governance.decision.related_event_references:UNAVAILABLE_REFERENCE:'
      + 'meeting.occurrence:On June 3, 2025, the Board held a meeting at which members of Metsera '
      + 'management were present.',
    related_candidate_id: row.candidate, document_id: DOCUMENT_ID, source_unit_id: UNIT_ID,
    evidence_span_id: decisionEvidenceId, evidence: decisionEvidence, state: 'UNRESOLVED' }));
  const snapshot = { analysis_snapshot_id: SNAPSHOT_ID, analysis_run_id: RUN_ID,
    transaction_id: account.transaction_id, source_units: [sourceUnit], candidates,
    revisions, occurrences: [occurrence(MEETING_OCCURRENCE, 'meeting.occurrence'),
      ...decisions.map(row => occurrence(row.occurrence, 'governance.decision'))],
    unresolved_references };
  return { account, snapshot };
}

function recordedProposalCalculation() {
  const input = recordedJune3();
  const quotation = 'Pfizer proposed to acquire Metsera for up to $39.00 per share, consisting '
    + 'of $34.00 in cash plus one CVR representing the right to receive up to $5.00 in cash.';
  const sourceUnitId = id('source-unit', 200);
  const evidenceBody = { document_id: DOCUMENT_ID, source_unit_id: sourceUnitId,
    start_byte: 200000, end_byte: 200000 + Buffer.byteLength(quotation), quotation,
    quotation_sha256: createHash('sha256').update(quotation).digest('hex'),
    verification_state: 'EXACT_UNIQUE_MATCH' };
  const evidenceId = contentId('evidence-span', evidenceBody);
  const proposalId = id('candidate', 202); const calculationId = id('candidate', 203);
  const proposalOccurrence = id('occurrence', 202); const calculationOccurrence = id('occurrence', 203);
  const proposalRevision = id('revision', 202); const calculationRevision = id('revision', 203);
  const selectedEvidence = { evidence_span_id: evidenceId, ...evidenceBody };
  const proposalValue = { proposal_date: '2025-06-02', bidder: 'Pfizer',
    consideration: 'Up to $39.00 per share, consisting of $34.00 in cash plus a CVR of up to $5.00.' };
  const sourceAnchor = { kind: 'SOURCE_ANCHOR', concept_id: 'bid.proposal',
    document_id: DOCUMENT_ID, source_unit_id: sourceUnitId, evidence_span_id: evidenceId };
  const calculationValue = { calculation_kind: 'CONSIDERATION',
    subject: 'Maximum consideration per share', inputs: [],
    formula: '$34.00 plus up to $5.00', result_amount: '39.00', result_unit: 'MONEY',
    result_currency: 'USD', result_basis: 'PER_SHARE', conversion_inputs: [],
    conversion_formula: null, result_origin: 'SOURCE_REPORTED',
    related_event_references: [sourceAnchor] };
  const proposal = candidate(proposalId, 'bid.proposal', proposalValue, selectedEvidence, sourceUnitId);
  const calculation = candidate(calculationId, 'process.consideration_calculation',
    calculationValue, selectedEvidence, sourceUnitId);
  input.snapshot.source_units.push({ source_unit_id: sourceUnitId, document_id: DOCUMENT_ID,
    start_byte: 200000, end_byte: 200000 + Buffer.byteLength(quotation), text: quotation,
    text_sha256: createHash('sha256').update(quotation).digest('hex') });
  input.snapshot.candidates.push(proposal, calculation);
  input.snapshot.revisions.push({ revision_id: proposalRevision, occurrence_id: proposalOccurrence,
    candidate_id: proposalId, proposed_value: proposalValue, evidence_span_id: evidenceId },
  { revision_id: calculationRevision, occurrence_id: calculationOccurrence,
    candidate_id: calculationId, proposed_value: calculationValue, evidence_span_id: evidenceId });
  input.snapshot.occurrences.push(occurrence(proposalOccurrence, 'bid.proposal', sourceUnitId),
    occurrence(calculationOccurrence, 'process.consideration_calculation', sourceUnitId));
  const proposalRecord = record(proposalId, proposalOccurrence, 'bid.proposal', proposalValue,
    proposalRevision, evidenceId);
  const calculationRecord = record(calculationId, calculationOccurrence,
    'process.consideration_calculation', calculationValue, calculationRevision, evidenceId);
  input.account.dated_occurrences.push({ occurrence_id: proposalOccurrence,
    timing: { state: 'EXACT_DATE', field: 'proposal_date', label: '2025-06-02',
      sort_key: '2025-06-02' }, records: [proposalRecord] },
  { occurrence_id: calculationOccurrence,
    timing: { state: 'UNSTATED', field: null, label: 'Date not stated', sort_key: null },
    records: [calculationRecord] });
  input.account.record_count += 2; input.account.occurrence_count += 2;
  return { input, proposalId, calculationId, proposalOccurrence, calculationOccurrence };
}

test('recorded June 3 source proof creates three display anchors and preserves four identities', () => {
  const input = recordedJune3();
  const before = structuredClone(input);
  const result = deriveOrdinaryReadingMeetingAnchors(input);
  assert.equal(result.analysis_snapshot_id, SNAPSHOT_ID);
  assert.deepEqual(result.source_links, []);
  assert.equal(result.anchors.length, 3);
  assert.deepEqual(result.anchors.map(row => row.child_occurrence_id).sort(),
    decisions.map(row => row.occurrence).sort());
  assert.ok(result.anchors.every(row => row.meeting_occurrence_id === MEETING_OCCURRENCE
    && row.meeting_candidate_id === MEETING_CANDIDATE
    && row.source_unit_id === UNIT_ID
    && row.basis === 'EXPLICIT_UNRESOLVED_MEETING_REFERENCE'
    && row.unresolved_reference_id));
  assert.equal(new Set([MEETING_OCCURRENCE,
    ...result.anchors.map(row => row.child_occurrence_id)]).size, 4);
  assert.deepEqual(input, before);
});

test('an exact source-reported proposal calculation links to its proposal', () => {
  const fixture = recordedProposalCalculation();
  const links = deriveOrdinaryReadingMeetingAnchors(fixture.input).source_links;
  assert.deepEqual(links, [{ anchor_occurrence_id: fixture.proposalOccurrence,
    child_occurrence_id: fixture.calculationOccurrence,
    anchor_candidate_id: fixture.proposalId, child_candidate_id: fixture.calculationId,
    anchor_concept_id: 'bid.proposal', child_concept_id: 'process.consideration_calculation',
    document_id: DOCUMENT_ID, source_unit_id: id('source-unit', 200),
    anchor_evidence_span_id: fixture.input.snapshot.candidates.find(row => row.candidate_id
      === fixture.proposalId).evidence.evidence_span_id,
    child_evidence_span_id: fixture.input.snapshot.candidates.find(row => row.candidate_id
      === fixture.proposalId).evidence.evidence_span_id,
    basis: 'EXACT_PROPOSAL_CONSIDERATION_CALCULATION' }]);
});

test('proposal calculation display links fail closed on amount, currency, basis and ambiguity', () => {
  for (const mutate of [
    fixture => { fixture.input.snapshot.candidates.find(row => row.candidate_id
      === fixture.calculationId).value.result_amount = '40.00'; },
    fixture => { fixture.input.snapshot.candidates.find(row => row.candidate_id
      === fixture.calculationId).value.result_currency = 'EUR'; },
    fixture => { fixture.input.snapshot.candidates.find(row => row.candidate_id
      === fixture.calculationId).value.result_basis = 'AGGREGATE'; },
    fixture => {
      const selected = fixture.input.snapshot.candidates.find(row => row.candidate_id
        === fixture.calculationId);
      selected.value.related_event_references.push(structuredClone(
        selected.value.related_event_references[0]));
    }
  ]) {
    const fixture = recordedProposalCalculation(); mutate(fixture);
    const selected = fixture.input.snapshot.candidates.find(row => row.candidate_id
      === fixture.calculationId);
    fixture.input.snapshot.revisions.find(row => row.candidate_id === fixture.calculationId)
      .proposed_value = structuredClone(selected.value);
    fixture.input.account.dated_occurrences.find(row => row.occurrence_id
      === fixture.calculationOccurrence).records[0].value = structuredClone(selected.value);
    assert.deepEqual(deriveOrdinaryReadingMeetingAnchors(fixture.input).source_links, []);
  }
});

test('generic Following discussion alone is not a meeting link', () => {
  const input = recordedJune3();
  input.snapshot.unresolved_references = [];
  const anchors = deriveOrdinaryReadingMeetingAnchors(input).anchors;
  assert.deepEqual(anchors, []);
});

test('an explicit at-the-meeting phrase can supply the display-only link', () => {
  const input = recordedJune3();
  input.snapshot.unresolved_references = [];
  const selected = input.snapshot.candidates.find(row => row.candidate_id === decisions[0].candidate);
  selected.value.relative_time = 'At the meeting, following discussion';
  input.snapshot.revisions.find(row => row.candidate_id === decisions[0].candidate)
    .proposed_value.relative_time = selected.value.relative_time;
  input.account.dated_occurrences.find(row => row.occurrence_id === decisions[0].occurrence)
    .records[0].value.relative_time = selected.value.relative_time;
  const anchors = deriveOrdinaryReadingMeetingAnchors(input).anchors;
  assert.deepEqual(anchors.map(row => row.child_occurrence_id), [decisions[0].occurrence]);
  assert.equal(anchors[0].basis, 'EXPLICIT_MEETING_RELATIVE_TIME');
  assert.equal(anchors[0].unresolved_reference_id, null);
});

test('an event following the Board meeting remains a separate occurrence', () => {
  const input = recordedJune3();
  const selected = input.snapshot.candidates.find(row => row.candidate_id === decisions[0].candidate);
  selected.value.relative_time = 'Following the Board meeting';
  input.snapshot.revisions.find(row => row.candidate_id === decisions[0].candidate)
    .proposed_value.relative_time = selected.value.relative_time;
  input.account.dated_occurrences.find(row => row.occurrence_id === decisions[0].occurrence)
    .records[0].value.relative_time = selected.value.relative_time;
  const anchors = deriveOrdinaryReadingMeetingAnchors(input).anchors;
  assert.equal(anchors.length, decisions.length - 1);
  assert.ok(!anchors.some(row => row.child_candidate_id === decisions[0].candidate));
});

test('an event following a named dated Board meeting remains separate', () => {
  const input = recordedJune3();
  const selected = input.snapshot.candidates.find(row => row.candidate_id === decisions[0].candidate);
  selected.value.relative_time = 'Following the June 3, 2025 Board meeting';
  input.snapshot.revisions.find(row => row.candidate_id === decisions[0].candidate)
    .proposed_value.relative_time = selected.value.relative_time;
  input.account.dated_occurrences.find(row => row.occurrence_id === decisions[0].occurrence)
    .records[0].value.relative_time = selected.value.relative_time;
  const anchors = deriveOrdinaryReadingMeetingAnchors(input).anchors;
  assert.equal(anchors.length, decisions.length - 1);
  assert.ok(!anchors.some(row => row.child_candidate_id === decisions[0].candidate));
});

test('two eligible meetings are ambiguous and create no display anchor', () => {
  const input = recordedJune3();
  input.snapshot.unresolved_references = [];
  const selected = input.snapshot.candidates.find(row => row.candidate_id === decisions[0].candidate);
  selected.value.relative_time = 'Following the meeting';
  input.snapshot.revisions.find(row => row.candidate_id === decisions[0].candidate)
    .proposed_value.relative_time = selected.value.relative_time;
  input.account.dated_occurrences.find(row => row.occurrence_id === decisions[0].occurrence)
    .records[0].value.relative_time = selected.value.relative_time;
  const secondCandidate = id('candidate', 90); const secondOccurrence = id('occurrence', 90);
  const secondRevision = id('revision', 90);
  input.snapshot.candidates.push(candidate(secondCandidate, 'meeting.occurrence', {
    meeting_date: '2025-06-03', meeting_label: 'Second meeting' },
  input.snapshot.candidates[0].evidence));
  input.snapshot.revisions.push({ revision_id: secondRevision, occurrence_id: secondOccurrence,
    candidate_id: secondCandidate, proposed_value: input.snapshot.candidates.at(-1).value,
    evidence_span_id: meetingEvidenceId });
  input.snapshot.occurrences.push(occurrence(secondOccurrence, 'meeting.occurrence'));
  const secondRecord = record(secondCandidate, secondOccurrence, 'meeting.occurrence',
    input.snapshot.candidates.at(-1).value, secondRevision, meetingEvidenceId);
  input.account.dated_occurrences.push(timedOccurrence(secondRecord, '2025-06-03'));
  input.account.record_count += 1; input.account.occurrence_count += 1;
  assert.deepEqual(deriveOrdinaryReadingMeetingAnchors(input).anchors, []);
});

test('wrong source unit or wrong exact date cannot create a display anchor', () => {
  for (const change of ['source', 'date']) {
    const input = recordedJune3();
    const row = decisions[0];
    if (change === 'date') {
      const candidateRow = input.snapshot.candidates.find(item => item.candidate_id === row.candidate);
      candidateRow.value.decision_date = '2025-06-04';
      input.snapshot.revisions.find(item => item.candidate_id === row.candidate)
        .proposed_value.decision_date = '2025-06-04';
      const accountRow = input.account.dated_occurrences.find(item => item.occurrence_id === row.occurrence);
      accountRow.records[0].value.decision_date = '2025-06-04';
      accountRow.timing.label = '2025-06-04'; accountRow.timing.sort_key = '2025-06-04';
    } else {
      const foreignUnit = id('source-unit', 99);
      const candidateRow = input.snapshot.candidates.find(item => item.candidate_id === row.candidate);
      candidateRow.source_unit_id = foreignUnit; candidateRow.evidence.source_unit_id = foreignUnit;
      input.snapshot.occurrences.find(item => item.occurrence_id === row.occurrence)
        .source_unit_id = foreignUnit;
      const copied = structuredClone(input.snapshot.source_units[0]); copied.source_unit_id = foreignUnit;
      input.snapshot.source_units.push(copied);
      input.snapshot.unresolved_references.find(item => item.related_candidate_id === row.candidate)
        .source_unit_id = foreignUnit;
    }
    assert.ok(!deriveOrdinaryReadingMeetingAnchors(input).anchors
      .some(anchor => anchor.child_occurrence_id === row.occurrence));
  }
});

test('account and snapshot identity must match before any anchor is returned', () => {
  const input = recordedJune3();
  input.account.analysis_snapshot_id = id('analysis-snapshot', 99);
  assert.throws(() => deriveOrdinaryReadingMeetingAnchors(input), /INPUT_INVALID/);
});
