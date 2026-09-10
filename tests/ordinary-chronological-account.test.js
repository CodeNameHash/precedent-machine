'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { projectOrdinaryChronologicalAccount }
  = require('../lib/client/ordinary-chronological-account');

const id = (kind, character) => `${kind}:${character.repeat(64)}`;

function proposal(character, conceptId, value, occurrenceCharacter, dateCharacter = character) {
  const candidateId = id('candidate', character);
  const baseId = id('revision', dateCharacter);
  return { candidate_id: candidateId, concept_id: conceptId, value,
    disposition: 'resolved', review_state: 'PROPOSED',
    evidence_span_ids: [id('evidence-span', character)], revisions: [{
      revision_id: baseId, occurrence_id: id('occurrence', occurrenceCharacter),
      candidate_id: candidateId, proposed_value: structuredClone(value),
      evidence_span_id: id('evidence-span', character), review_state: 'PROPOSED',
      disposition: 'resolved', disposition_reason: null, producer_model_run_id: id('model-run', character)
    }] };
}

function diagnostic(candidate, revision) {
  return { candidate_id: candidate.candidate_id, selected_revision_id: revision.revision_id,
    selected_value_id: id('ordinary-draft-value', candidate.candidate_id.at(-1)),
    qualification: 'UNQUALIFIED', stage: 'DRAFT', exception_state: 'FLAGGED',
    reason_codes: ['CONCEPT_FIT_NOT_SUPPORTED'] };
}

function scope() {
  const sameDayMeeting = proposal('1', 'meeting.occurrence', {
    meeting_date: '2025-09-01', meeting_label: 'First Board meeting'
  }, 'a');
  const laterSameDayMeeting = proposal('2', 'meeting.occurrence', {
    meeting_date: '2025-09-01', meeting_label: 'Second Board meeting'
  }, 'b');
  const contact = proposal('3', 'contact.event', {
    contact_date: '2025-09-03', relative_time: null, actors: ['Metsera', 'Pfizer'],
    contact_form: 'Call', subject: 'Potential transaction', conditions: [],
    related_event_references: []
  }, 'c');
  contact.revisions.push({ ...structuredClone(contact.revisions[0]),
    revision_id: id('revision', '9'), prior_revision_id: contact.revisions[0].revision_id,
    proposed_value: { ...structuredClone(contact.value), subject: 'Later unaccepted wording' } });
  const relative = proposal('4', 'governance.decision', {
    decision_date: null, relative_time: 'After the September 1 meetings',
    decision_body: 'Board', decision_action: 'Continue discussions', subject: 'Pfizer',
    conditions: [], related_event_references: []
  }, 'd');
  const unsortedDate = proposal('5', 'process.signing', {
    signing_date: 'September 21, 2025', relative_time: null, parties: ['Metsera', 'Pfizer'],
    agreement_name: 'Merger Agreement', conditions: [], related_event_references: []
  }, 'e');
  const invalidDate = proposal('a', 'process.material_event', {
    event_date: 'February 30, 2025', relative_time: null, actors: ['Metsera'],
    subject: 'Invalid date', description: 'Preserved without calendar placement.',
    conditions: [], related_event_references: []
  }, 'f');
  const missingYear = proposal('b', 'process.important_event', {
    event_date: 'September 22', relative_time: null, actors: ['Metsera'],
    subject: 'Missing year', description: 'Preserved without calendar placement.',
    importance_reason: 'Source date has no year.', conditions: [], related_event_references: []
  }, '9');
  const proposals = [contact, sameDayMeeting, relative, laterSameDayMeeting, unsortedDate,
    invalidDate, missingYear];
  return { schema: 'storylines-read-scope/1.0.0',
    read_scope: { analysis_run_id: id('analysis-run', '6') }, scope_kind: 'ANALYSIS_RUN',
    transaction_id: 'transaction:metsera', analysis_snapshot_id: id('analysis-snapshot', '7'),
    status: 'ready', release: null, facts: [], proposals,
    execution_coverage: { status: 'COMPLETE', processed_source_unit_ids: [],
      failed_source_unit_ids: [], source_gaps: [] }, trust: { legal_meaning_state: 'PROPOSED' },
    evidence_span_ids: proposals.map(row => row.evidence_span_ids[0]),
    diagnostics: { schema: 'storylines-ordinary-draft-diagnostics/1.1.0',
      analysis_snapshot_id: id('analysis-snapshot', '7'),
      candidate_source_audit_id: id('candidate-source-audit', '8'),
      items: proposals.map(row => diagnostic(row, row.revisions[0])),
      automation: { schema: 'storylines-ordinary-automation-assessment-public/1.0.0',
        policy: { automation_policy_id: id('automation-policy', 'a'), version: '1.0.0',
          qualification_state: 'UNQUALIFIED' },
        assessments: proposals.map(row => ({ candidate_id: row.candidate_id,
          selected_revision_id: row.revisions[0].revision_id,
          selected_value_id: id('ordinary-draft-value', row.candidate_id.at(-1)), outcome: 'EXCLUDED',
          reason_codes: ['NO_QUALIFIED_POLICY'] })), eligible_revision_ids: [] } } };
}

test('complete saved scope becomes one exact-date account plus visibly unplaced timing', () => {
  const source = scope();
  const before = structuredClone(source);
  const account = projectOrdinaryChronologicalAccount(source);
  assert.equal(account.schema, 'storylines-ordinary-chronological-account/1.0.0');
  assert.equal(account.record_count, 7);
  assert.deepEqual(account.dated_occurrences.map(row => row.date),
    ['2025-09-01', '2025-09-01', '2025-09-03', 'September 21, 2025']);
  assert.notEqual(account.dated_occurrences[0].occurrence_id,
    account.dated_occurrences[1].occurrence_id);
  assert.deepEqual(account.uncertain_occurrences.map(row => row.timing.state),
    ['RELATIVE_ONLY', 'STATED_DATE_UNSORTED', 'STATED_DATE_UNSORTED']);
  assert.equal(account.uncertain_occurrences[0].timing.label,
    'After the September 1 meetings');
  const contact = account.dated_occurrences[2].records[0];
  assert.equal(contact.selected_revision_id, source.proposals[0].revisions[0].revision_id);
  assert.deepEqual(contact.value, source.proposals[0].value);
  assert.equal(contact.later_revisions.length, 1);
  assert.equal(contact.qualification, 'UNQUALIFIED');
  assert.equal(contact.automation_outcome, 'EXCLUDED');
  assert.equal(account.coverage.status, 'COMPLETE');
  assert.deepEqual(source, before);
});

test('partial pages and contradictory occurrence timing cannot claim a complete account', () => {
  const partial = scope();
  partial.schema = 'storylines-read-scope-partial/1.0.0';
  assert.throws(() => projectOrdinaryChronologicalAccount(partial),
    /ORDINARY_CHRONOLOGICAL_ACCOUNT_INPUT_INVALID/);
  const conflicting = scope();
  conflicting.proposals[1].revisions[0].occurrence_id
    = conflicting.proposals[0].revisions[0].occurrence_id;
  assert.throws(() => projectOrdinaryChronologicalAccount(conflicting),
    /ORDINARY_CHRONOLOGICAL_ACCOUNT_INPUT_INVALID/);
});

test('one occurrence accepts equivalent ISO and English dates but refuses a different day', () => {
  const compatible = scope();
  const first = compatible.proposals[1];
  const second = compatible.proposals[3];
  second.revisions[0].occurrence_id = first.revisions[0].occurrence_id;
  second.value.meeting_date = 'September 1, 2025';
  second.revisions[0].proposed_value.meeting_date = 'September 1, 2025';
  const account = projectOrdinaryChronologicalAccount(compatible);
  const grouped = account.dated_occurrences.find(row =>
    row.occurrence_id === first.revisions[0].occurrence_id);
  assert.equal(grouped.records.length, 2);
  assert.equal(grouped.timing.label, '2025-09-01');
  assert.equal(grouped.timing.sort_key, '2025-09-01');
  const conflicting = structuredClone(compatible);
  conflicting.proposals[3].value.meeting_date = 'September 2, 2025';
  conflicting.proposals[3].revisions[0].proposed_value.meeting_date = 'September 2, 2025';
  assert.throws(() => projectOrdinaryChronologicalAccount(conflicting),
    /ORDINARY_CHRONOLOGICAL_ACCOUNT_INPUT_INVALID/);
});

test('deal jump uses an exact jump date when an earlier date field is null or invalid', () => {
  for (const approachDate of [null, 'On or about September 9, 2025']) {
    const source = scope();
    const jump = proposal('c', 'process.deal_jump', { approach_date: approachDate,
      jump_date: 'September 10, 2025', relative_time: null, actor: 'Metsera',
      from_subject: 'Pfizer', to_subject: 'Party 1', disclosed_reason: 'Higher proposal.' }, '8');
    source.proposals = [jump];
    source.evidence_span_ids = jump.evidence_span_ids;
    source.diagnostics.items = [diagnostic(jump, jump.revisions[0])];
    source.diagnostics.automation.assessments = [{ candidate_id: jump.candidate_id,
      selected_revision_id: jump.revisions[0].revision_id,
      selected_value_id: id('ordinary-draft-value', 'c'), outcome: 'EXCLUDED',
      reason_codes: ['NO_QUALIFIED_POLICY'] }];
    const account = projectOrdinaryChronologicalAccount(source);
    assert.equal(account.dated_occurrences.length, 1);
    assert.deepEqual(account.dated_occurrences[0].timing, { state: 'EXACT_DATE',
      field: 'jump_date', label: 'September 10, 2025', sort_key: '2025-09-10' });
    assert.equal(account.uncertain_occurrences.length, 0);
  }
});

test('reviewed facts retain review state and never inherit draft qualification', () => {
  const draft = scope();
  const proposalRow = draft.proposals[0];
  const reviewed = { ...draft, scope_kind: 'STORYLINE_RELEASE',
    read_scope: { storyline_release_id: id('storyline-release', 'b') },
    release: { storyline_release_id: id('storyline-release', 'b') }, proposals: [],
    diagnostics: undefined, facts: [{ revision_id: proposalRow.revisions[0].revision_id,
      occurrence_id: proposalRow.revisions[0].occurrence_id, concept_id: proposalRow.concept_id,
      value: structuredClone(proposalRow.value), evidence_span_ids: proposalRow.evidence_span_ids }] };
  delete reviewed.diagnostics;
  const account = projectOrdinaryChronologicalAccount(reviewed);
  const record = account.dated_occurrences[0].records[0];
  assert.equal(record.record_kind, 'REVIEWED_FACT');
  assert.equal(record.review_state, 'ACCEPTED');
  assert.equal(record.qualification, null);
  assert.equal(record.automation_outcome, null);
  const legacy = structuredClone(reviewed);
  legacy.facts[0].evidence_span_id = legacy.facts[0].evidence_span_ids[0];
  delete legacy.facts[0].evidence_span_ids;
  assert.deepEqual(projectOrdinaryChronologicalAccount(legacy)
    .dated_occurrences[0].records[0].evidence_span_ids,
  proposalRow.evidence_span_ids);
});
