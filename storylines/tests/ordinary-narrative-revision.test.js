'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { contentId } = require('../lib/storylines/phase0-analysis');
const { modelRequestDigest } = require('../lib/storylines/phase1a-model-provider');
const { createGroundedNarrativeRequest }
  = require('../lib/storylines/grounded-narrative-generation');
const {
  appendAcceptedNarrativeRevision,
  appendEditedNarrativeRevision,
  appendGeneratedNarrativeRevision,
  assertOrdinaryNarrativeState
} = require('../lib/storylines/ordinary-narrative-revision');

const id = (kind, character) => `${kind}:${character.repeat(64)}`;
const requestId = '123e4567-e89b-42d3-a456-426614174000';
const releaseId = id('storyline-release', '1');
const snapshotId = id('analysis-snapshot', '2');
const reviewedSnapshotId = id('reviewed-snapshot', '3');
const transactionId = '4'.repeat(64);
const occurrenceId = id('occurrence', '5');
const revisionId = id('reviewed-revision', '6');
const evidenceId = id('evidence-span', '7');

function narrativeInput() {
  const body = {
    schema: 'storylines-grounded-narrative-input/1.0.0', storyline_release_id: releaseId,
    transaction_id: transactionId, analysis_snapshot_id: snapshotId,
    facts: [{ occurrence_id: occurrenceId, revision_id: revisionId,
      concept_id: 'bid.proposal', value: { bidder: 'Buyer', consideration: '$10 per share' },
      evidence_span_ids: [evidenceId] }],
    evidence: [{ evidence_span_id: evidenceId, document_id: id('document', '8'),
      source_unit_id: id('source-unit', '9'), start_byte: 10, end_byte: 28,
      quotation: 'Buyer offered $10.' }],
    limitations: { execution_coverage: { status: 'COMPLETE', failed_source_unit_ids: [],
      source_gaps: [] }, source_scope: { whole_filing_complete: false }, excluded_items: [] }
  };
  return { ...body, narrative_input_id: contentId('narrative-input', body) };
}

function rawAssertions(text = 'Buyer offered $10 per share.') {
  return [{ text, references: [{ occurrence_id: occurrenceId, revision_id: revisionId,
    evidence_span_ids: [evidenceId] }] }];
}

function generatedDraft(input = narrativeInput(), assertions = rawAssertions()) {
  const projected = assertions.map(row => {
    const references = [...row.references].sort((left, right) =>
      JSON.stringify(left).localeCompare(JSON.stringify(right)));
    const body = { narrative_input_id: input.narrative_input_id, text: row.text, references };
    return { assertion_id: contentId('narrative-assertion', body), ...body };
  });
  return { narrative_input_id: input.narrative_input_id,
    narrative_status: 'GENERATED_DRAFT', citation_check: 'ELIGIBLE_REFERENCES_VALIDATED',
    semantic_review: 'NOT_REVIEWED', assertions: projected };
}

function modelRun(input = narrativeInput(), assertions = rawAssertions()) {
  const request = createGroundedNarrativeRequest(input);
  const response = { provider: 'recorded-test', model: 'recorded', parameters: {},
    output: { assertions }, usage: { input_tokens: 10, output_tokens: 5, cost_usd: 0 } };
  const body = { schema: 'storylines-narrative-model-run/1.0.0',
    narrative_input_id: input.narrative_input_id, request, response,
    generated_at: '2026-09-12T12:00:00.000Z' };
  return { narrative_model_run_id: contentId('narrative-model-run', body), ...body };
}

function workspace() {
  const accepted = { occurrence_id: occurrenceId, revision_id: revisionId,
    candidate_id: id('candidate', 'a'), concept_id: 'bid.proposal',
    value: { bidder: 'Buyer', consideration: '$10 per share' },
    evidence_span_id: evidenceId, evidence_span_ids: [evidenceId] };
  const trustId = id('trust-envelope', 'b');
  return { schema: 'storylines-phase1b-review-store/1.0.0',
    analysis_snapshot: { analysis_snapshot_id: snapshotId, transaction_id: transactionId },
    reviewed_snapshots: { [reviewedSnapshotId]: { reviewed_snapshot_id: reviewedSnapshotId,
      analysis_snapshot_id: snapshotId, trust_envelope_id: trustId,
      accepted_revisions: [accepted] } },
    trust_envelopes: { [trustId]: { trust_envelope_id: trustId,
      analysis_snapshot_id: snapshotId,
      execution_coverage: { status: 'COMPLETE', failed_source_unit_ids: [], source_gaps: [] },
      source_scope: { whole_filing_complete: false }, excluded_items: [] } },
    releases: { [releaseId]: { storyline_release_id: releaseId, transaction_id: transactionId,
      analysis_snapshot_id: snapshotId, reviewed_snapshot_id: reviewedSnapshotId,
      parent_release_id: null, release_state: 'REVIEWED', published_by: 'lawyer-ben',
      published_at: '2026-09-12T11:00:00.000Z' } },
    release_pointer: { active_release_id: releaseId, former_release_id: null } };
}

function generatedCommand(change = {}) {
  const input = narrativeInput();
  return { request_id: requestId, expected_narrative_head_id: null,
    storyline_release_id: releaseId, narrative_input: input, model_run: modelRun(input),
    draft: generatedDraft(input), actor_id: 'reviewer:lawyer-ben',
    recorded_at: '2026-09-12T12:01:00.000Z', ...change };
}

test('generated narrative appends one immutable DRAFT with complete model provenance', () => {
  const before = workspace();
  const frozenBefore = structuredClone(before);
  const command = generatedCommand();
  const result = appendGeneratedNarrativeRevision(before, command);
  assert.deepEqual(before, frozenBefore);
  assert.equal(result.replayed, false);
  assert.equal(result.revision.revision_kind, 'GENERATED');
  assert.equal(result.revision.support_status, 'DRAFT');
  assert.equal(result.revision.parent_narrative_revision_id, null);
  assert.equal(result.revision.storyline_release_id, releaseId);
  assert.equal(result.revision.analysis_snapshot_id, snapshotId);
  assert.equal(result.revision.narrative_input_id, command.narrative_input.narrative_input_id);
  assert.deepEqual(result.revision.generation_provenance, command.model_run);
  assert.notEqual(result.revision.generation_provenance, command.model_run);
  assert.deepEqual(result.revision.assertions, command.draft.assertions);
  assert.equal(result.state.narrative_heads[releaseId], result.revision.narrative_revision_id);
  assert.deepEqual(result.state.narrative_revisions[result.revision.narrative_revision_id],
    result.revision);
  assert.equal(result.state.narrative_operations[requestId].narrative_revision_id,
    result.revision.narrative_revision_id);
  assertOrdinaryNarrativeState(result.state);
});

test('a large saved review workspace can read empty history and append without relaxing command limits', () => {
  const before = workspace();
  before.analysis_snapshot.source_context = Array.from({ length: 104200 }, () => 'saved');
  assert.equal(assertOrdinaryNarrativeState(before), before);
  const generated = appendGeneratedNarrativeRevision(before, generatedCommand());
  assert.equal(generated.state.analysis_snapshot.source_context.length, 104200);
  const replay = appendGeneratedNarrativeRevision(generated.state, generatedCommand());
  assert.equal(replay.replayed, true);
  const oversizedCommand = generatedCommand({ extra: Array.from({ length: 104200 }, () => 'input') });
  assert.throws(() => appendGeneratedNarrativeRevision(before, oversizedCommand), /NARRATIVE_PLAIN_DATA_INVALID/);
});

test('same request replays exactly and changed request content conflicts', () => {
  const first = appendGeneratedNarrativeRevision(workspace(), generatedCommand());
  const replay = appendGeneratedNarrativeRevision(first.state, generatedCommand({
    expected_narrative_head_id: first.revision.narrative_revision_id,
    recorded_at: '2026-09-12T12:02:00.000Z' }));
  assert.equal(replay.replayed, true);
  assert.deepEqual(replay.state, first.state);
  assert.deepEqual(replay.revision, first.revision);
  const changed = generatedCommand({ expected_narrative_head_id: first.revision.narrative_revision_id,
    actor_id: 'reviewer:other' });
  assert.throws(() => appendGeneratedNarrativeRevision(first.state, changed),
    /NARRATIVE_REQUEST_ID_CONFLICT/);
  assert.deepEqual(first.state.narrative_revisions[first.revision.narrative_revision_id],
    first.revision);
});

test('edit appends a DRAFT successor and rejects a stale head', () => {
  const first = appendGeneratedNarrativeRevision(workspace(), generatedCommand());
  const command = { request_id: '223e4567-e89b-42d3-a456-426614174000',
    expected_narrative_head_id: first.revision.narrative_revision_id,
    parent_narrative_revision_id: first.revision.narrative_revision_id,
    assertions: rawAssertions('Buyer submitted a $10 per-share proposal.'),
    actor_id: 'reviewer:lawyer-ben', recorded_at: '2026-09-12T12:05:00.000Z' };
  const edited = appendEditedNarrativeRevision(first.state, command);
  assert.equal(edited.revision.revision_kind, 'EDITED');
  assert.equal(edited.revision.support_status, 'DRAFT');
  assert.equal(edited.revision.parent_narrative_revision_id,
    first.revision.narrative_revision_id);
  assert.equal(edited.revision.storyline_release_id, releaseId);
  assert.equal(edited.revision.assertions[0].text,
    'Buyer submitted a $10 per-share proposal.');
  assert.deepEqual(edited.state.narrative_revisions[first.revision.narrative_revision_id],
    first.revision);
  assert.throws(() => appendEditedNarrativeRevision(edited.state, { ...command,
    request_id: '323e4567-e89b-42d3-a456-426614174000' }), /NARRATIVE_HEAD_STALE/);
});

test('explicit acceptance appends HUMAN_REVIEWED with the exact parent text', () => {
  const first = appendGeneratedNarrativeRevision(workspace(), generatedCommand());
  const accepted = appendAcceptedNarrativeRevision(first.state, {
    request_id: '423e4567-e89b-42d3-a456-426614174000',
    expected_narrative_head_id: first.revision.narrative_revision_id,
    parent_narrative_revision_id: first.revision.narrative_revision_id,
    actor_id: 'reviewer:lawyer-ben', recorded_at: '2026-09-12T12:10:00.000Z' });
  assert.equal(accepted.revision.revision_kind, 'ACCEPTED');
  assert.equal(accepted.revision.support_status, 'HUMAN_REVIEWED');
  assert.deepEqual(accepted.revision.assertions, first.revision.assertions);
  assert.equal(accepted.revision.reviewed_by, 'reviewer:lawyer-ben');
  assert.equal(accepted.revision.reviewed_at, '2026-09-12T12:10:00.000Z');
  assert.equal(Object.hasOwn(accepted.revision, 'machine_assessment_id'), false);
  assert.deepEqual(accepted.state.narrative_revisions[first.revision.narrative_revision_id],
    first.revision);
});

test('commands cannot create MACHINE_CHECKED or smuggle changed accepted text', () => {
  const first = appendGeneratedNarrativeRevision(workspace(), generatedCommand());
  const accept = { request_id: '523e4567-e89b-42d3-a456-426614174000',
    expected_narrative_head_id: first.revision.narrative_revision_id,
    parent_narrative_revision_id: first.revision.narrative_revision_id,
    actor_id: 'reviewer:lawyer-ben', recorded_at: '2026-09-12T12:10:00.000Z' };
  assert.throws(() => appendAcceptedNarrativeRevision(first.state, {
    ...accept, support_status: 'MACHINE_CHECKED' }), /NARRATIVE_COMMAND_INVALID/);
  assert.throws(() => appendAcceptedNarrativeRevision(first.state, {
    ...accept, assertions: rawAssertions('Changed during acceptance.') }),
  /NARRATIVE_COMMAND_INVALID/);
  const tampered = structuredClone(first.state);
  tampered.narrative_revisions[first.revision.narrative_revision_id].support_status
    = 'MACHINE_CHECKED';
  assert.throws(() => assertOrdinaryNarrativeState(tampered), /NARRATIVE_STATE_INVALID/);
});

test('generated append refuses invalid release, input, model and draft bindings', () => {
  const valid = generatedCommand();
  const cases = [];
  cases.push({ ...valid, storyline_release_id: id('storyline-release', 'b') });
  const foreignInput = narrativeInput();
  foreignInput.storyline_release_id = id('storyline-release', 'b');
  cases.push({ ...valid, narrative_input: foreignInput });
  cases.push({ ...valid, model_run: { ...valid.model_run,
    narrative_input_id: id('narrative-input', 'c') } });
  cases.push({ ...valid, draft: { ...valid.draft,
    narrative_input_id: id('narrative-input', 'c') } });
  cases.push({ ...valid, draft: { ...valid.draft, assertions: [] } });
  for (const command of cases) {
    assert.throws(() => appendGeneratedNarrativeRevision(workspace(), command),
      /NARRATIVE_(?:COMMAND|RELEASE|INPUT|MODEL_RUN|DRAFT)_INVALID/);
  }
});

test('generated append refuses a changed but internally rehashed prompt', () => {
  const command = generatedCommand();
  const requestBody = { ...command.model_run.request,
    prompt_template: `${command.model_run.request.prompt_template}\nChanged instruction.` };
  delete requestBody.request_digest;
  requestBody.prompt_template_digest = contentId('narrative-prompt', requestBody.prompt_template);
  const request = { ...requestBody, request_digest: modelRequestDigest(requestBody) };
  const runBody = { ...command.model_run, request };
  delete runBody.narrative_model_run_id;
  const changed = { ...command, model_run: { narrative_model_run_id:
    contentId('narrative-model-run', runBody), ...runBody } };
  assert.throws(() => appendGeneratedNarrativeRevision(workspace(), changed),
    /NARRATIVE_MODEL_RUN_INVALID/);
});

test('empty, uncited, foreign and mismatched edited assertions are refused', () => {
  const first = appendGeneratedNarrativeRevision(workspace(), generatedCommand());
  const base = { request_id: '623e4567-e89b-42d3-a456-426614174000',
    expected_narrative_head_id: first.revision.narrative_revision_id,
    parent_narrative_revision_id: first.revision.narrative_revision_id,
    actor_id: 'reviewer:lawyer-ben', recorded_at: '2026-09-12T12:15:00.000Z' };
  const invalid = [[], [{ text: '', references: rawAssertions()[0].references }],
    [{ text: 'No citation.', references: [] }],
    rawAssertions().map(row => ({ ...row, references: [{ ...row.references[0],
      occurrence_id: id('occurrence', 'd') }] })),
    rawAssertions().map(row => ({ ...row, references: [{ ...row.references[0],
      revision_id: id('revision', 'e') }] })),
    rawAssertions().map(row => ({ ...row, references: [{ ...row.references[0],
      evidence_span_ids: [id('evidence-span', 'f')] }] }))];
  const requestPrefixes = ['7', '8', '9', 'a', 'b', 'c'];
  invalid.forEach((assertions, index) => assert.throws(() =>
    appendEditedNarrativeRevision(first.state, { ...base,
      request_id: `${requestPrefixes[index]}23e4567-e89b-42d3-a456-426614174000`, assertions }),
  /NARRATIVE_ASSERTIONS_INVALID/));
});

test('sparse arrays and arrays supplied for scalar IDs are refused', () => {
  const first = appendGeneratedNarrativeRevision(workspace(), generatedCommand());
  const base = { request_id: 'f23e4567-e89b-42d3-a456-426614174000',
    expected_narrative_head_id: first.revision.narrative_revision_id,
    parent_narrative_revision_id: first.revision.narrative_revision_id,
    actor_id: 'reviewer:lawyer-ben', recorded_at: '2026-09-12T12:16:00.000Z' };
  const sparse = rawAssertions();
  sparse[0].references[0].evidence_span_ids = [evidenceId, ,];
  assert.throws(() => appendEditedNarrativeRevision(first.state, { ...base,
    assertions: sparse }), /NARRATIVE_(?:PLAIN_DATA|ASSERTIONS)_INVALID/);
  assert.throws(() => appendGeneratedNarrativeRevision(workspace(), generatedCommand({
    storyline_release_id: [releaseId] })), /NARRATIVE_COMMAND_INVALID/);
});

test('state validation rejects changed old records, broken lineage and reused request targets', () => {
  const first = appendGeneratedNarrativeRevision(workspace(), generatedCommand());
  const accepted = appendAcceptedNarrativeRevision(first.state, {
    request_id: 'a23e4567-e89b-42d3-a456-426614174000',
    expected_narrative_head_id: first.revision.narrative_revision_id,
    parent_narrative_revision_id: first.revision.narrative_revision_id,
    actor_id: 'reviewer:lawyer-ben', recorded_at: '2026-09-12T12:20:00.000Z' });
  const changed = structuredClone(accepted.state);
  changed.narrative_revisions[first.revision.narrative_revision_id].actor_id = 'changed';
  assert.throws(() => assertOrdinaryNarrativeState(changed), /NARRATIVE_STATE_INVALID/);
  const broken = structuredClone(accepted.state);
  broken.narrative_revisions[accepted.revision.narrative_revision_id]
    .parent_narrative_revision_id = id('narrative-revision', 'b');
  assert.throws(() => assertOrdinaryNarrativeState(broken), /NARRATIVE_STATE_INVALID/);
  const reused = structuredClone(accepted.state);
  reused.narrative_operations[requestId].narrative_revision_id
    = accepted.revision.narrative_revision_id;
  assert.throws(() => assertOrdinaryNarrativeState(reused), /NARRATIVE_STATE_INVALID/);
});

test('each reviewed release has an independent narrative head and lineage', () => {
  const state = workspace();
  const releaseTwo = id('storyline-release', 'c');
  const reviewedTwo = id('reviewed-snapshot', 'd');
  const trustTwo = id('trust-envelope', 'e');
  const occurrenceTwo = id('occurrence', 'f');
  const revisionTwo = id('reviewed-revision', '0');
  const evidenceTwo = id('evidence-span', '1');
  const factTwo = { occurrence_id: occurrenceTwo, revision_id: revisionTwo,
    concept_id: 'process.signing', value: { parties: ['Buyer', 'Target'] },
    evidence_span_ids: [evidenceTwo] };
  state.reviewed_snapshots[reviewedTwo] = { reviewed_snapshot_id: reviewedTwo,
    analysis_snapshot_id: snapshotId, trust_envelope_id: trustTwo,
    accepted_revisions: [{ ...factTwo, candidate_id: id('candidate', '2'),
      evidence_span_id: evidenceTwo }] };
  state.trust_envelopes[trustTwo] = { trust_envelope_id: trustTwo,
    analysis_snapshot_id: snapshotId,
    execution_coverage: { status: 'COMPLETE', failed_source_unit_ids: [], source_gaps: [] },
    source_scope: { whole_filing_complete: false }, excluded_items: [] };
  state.releases[releaseTwo] = { storyline_release_id: releaseTwo,
    transaction_id: transactionId, analysis_snapshot_id: snapshotId,
    reviewed_snapshot_id: reviewedTwo, parent_release_id: releaseId,
    release_state: 'REVIEWED', published_by: 'lawyer-ben',
    published_at: '2026-09-12T13:00:00.000Z' };
  const first = appendGeneratedNarrativeRevision(state, generatedCommand());
  const inputBody = { schema: 'storylines-grounded-narrative-input/1.0.0',
    storyline_release_id: releaseTwo, transaction_id: transactionId,
    analysis_snapshot_id: snapshotId, facts: [factTwo],
    evidence: [{ evidence_span_id: evidenceTwo, document_id: id('document', '3'),
      source_unit_id: id('source-unit', '4'), start_byte: 1, end_byte: 13,
      quotation: 'They signed.' }],
    limitations: { execution_coverage: state.trust_envelopes[trustTwo].execution_coverage,
      source_scope: state.trust_envelopes[trustTwo].source_scope, excluded_items: [] } };
  const inputTwo = { ...inputBody, narrative_input_id: contentId('narrative-input', inputBody) };
  const assertionsTwo = [{ text: 'Buyer and Target signed.', references: [{
    occurrence_id: occurrenceTwo, revision_id: revisionTwo,
    evidence_span_ids: [evidenceTwo] }] }];
  const secondCommand = { request_id: 'd23e4567-e89b-42d3-a456-426614174000',
    expected_narrative_head_id: null, storyline_release_id: releaseTwo,
    narrative_input: inputTwo, model_run: modelRun(inputTwo, assertionsTwo),
    draft: generatedDraft(inputTwo, assertionsTwo), actor_id: 'reviewer:lawyer-ben',
    recorded_at: '2026-09-12T13:01:00.000Z' };
  const second = appendGeneratedNarrativeRevision(first.state, secondCommand);
  assert.equal(second.revision.parent_narrative_revision_id, null);
  assert.equal(second.state.narrative_heads[releaseId], first.revision.narrative_revision_id);
  assert.equal(second.state.narrative_heads[releaseTwo], second.revision.narrative_revision_id);
  assert.throws(() => appendGeneratedNarrativeRevision(first.state, {
    ...secondCommand, request_id: 'e23e4567-e89b-42d3-a456-426614174000',
    expected_narrative_head_id: first.revision.narrative_revision_id }),
  /NARRATIVE_HEAD_STALE/);
  assertOrdinaryNarrativeState(second.state);
});
