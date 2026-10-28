'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { contentId } = require('../lib/storylines/phase0-analysis');
const { prepareGroundedNarrativeInput, assertGroundedNarrativeInput }
  = require('../lib/storylines/grounded-narrative-input');

const id = (kind, character) => `${kind}:${character.repeat(64)}`;
const releaseId = id('storyline-release', '1');
const snapshotId = id('analysis-snapshot', '2');
const transactionId = '3'.repeat(64);
const occurrenceId = id('occurrence', '4');
const revisionId = id('reviewed-revision', '5');
const candidateId = id('candidate', '6');
const evidenceId = id('evidence-span', '7');

function reviewedScope() {
  return {
    schema: 'storylines-read-scope/1.0.0', read_scope: { storyline_release_id: releaseId },
    scope_kind: 'STORYLINE_RELEASE', transaction_id: transactionId,
    analysis_snapshot_id: snapshotId, status: 'ready',
    release: { analysis_snapshot_id: snapshotId, parent_release_id: null,
      published_at: '2026-09-12T12:00:00.000Z', published_by: 'reviewer:one',
      release_state: 'REVIEWED', reviewed_snapshot_id: id('reviewed-snapshot', '8'),
      storyline_release_id: releaseId, transaction_id: transactionId },
    facts: [{ candidate_id: candidateId, concept_id: 'bid.proposal',
      evidence_span_id: evidenceId, evidence_span_ids: [evidenceId],
      occurrence_id: occurrenceId, revision_id: revisionId,
      value: { bidder: 'Buyer', consideration: '$10 per share' } }],
    proposals: [], execution_coverage: { status: 'COMPLETE', failed_source_unit_ids: [],
      source_gaps: [] }, trust: { source_scope: { whole_filing_complete: false },
      execution_coverage: { status: 'COMPLETE', failed_source_unit_ids: [], source_gaps: [] },
      excluded_items: [{ candidate_id: id('candidate', '9'), concept_id: 'meeting.attendance',
        disposition: 'unresolved', disposition_reason: null,
        occurrence_id: id('occurrence', 'a'), review_state: 'PROPOSED' }],
      human_review_scope: { schema: 'storylines-selected-human-review-scope/1.0.0',
        included_revision_ids: [revisionId], qualification_effect: 'NONE' } },
    evidence_span_ids: [evidenceId]
  };
}

function scopedEvidence() {
  return { schema: 'storylines-scoped-evidence/1.0.0',
    read_scope: { storyline_release_id: releaseId }, evidence_span_id: evidenceId,
    document_id: id('document', 'b'), source_unit_id: id('source-unit', 'c'),
    start_byte: 10, end_byte: 28, quotation: 'Buyer offered $10.',
    context_start_byte: 0, context_end_byte: 40,
    context_text: 'On the date, Buyer offered $10. The board met.' };
}

function readerFor(projection = reviewedScope(), evidence = [scopedEvidence()]) {
  const calls = [];
  return { calls, reader: {
    async read(scope) { calls.push(['read', scope]); return structuredClone(projection); },
    async readAllEvidence(scope) {
      calls.push(['readAllEvidence', scope]); return structuredClone(evidence);
    }
  } };
}

test('legacy single-span release facts adapt without changing acceptance or adding evidence',async()=>{
  const projection=reviewedScope();delete projection.facts[0].evidence_span_ids;
  const before=structuredClone(projection),source=readerFor(projection);
  const legacy=await prepareGroundedNarrativeInput({reader:source.reader,storyline_release_id:releaseId});
  const current=await prepareGroundedNarrativeInput({reader:readerFor().reader,storyline_release_id:releaseId});
  assert.deepEqual(legacy,current);assert.deepEqual(projection,before);
  for(const invalid of [null,[],[id('evidence-span','e')]]){
    const bad=reviewedScope();bad.facts[0].evidence_span_ids=invalid;
    await assert.rejects(()=>prepareGroundedNarrativeInput({reader:readerFor(bad).reader,storyline_release_id:releaseId}),/RELEASE_INVALID/);
  }
  await assert.rejects(()=>prepareGroundedNarrativeInput({reader:readerFor(projection,[]).reader,
    storyline_release_id:releaseId}),/CITATION_MEMBERSHIP_INVALID/);
});

test('prepares immutable identified narrative facts from one reviewed release and exact evidence', async () => {
  const source = readerFor();
  const result = await prepareGroundedNarrativeInput({ reader: source.reader,
    storyline_release_id: releaseId });
  assert.deepEqual(source.calls, [['read', { storyline_release_id: releaseId }],
    ['readAllEvidence', { storyline_release_id: releaseId }]]);
  assert.deepEqual(result.facts, [{ occurrence_id: occurrenceId, revision_id: revisionId,
    concept_id: 'bid.proposal', value: { bidder: 'Buyer', consideration: '$10 per share' },
    evidence_span_ids: [evidenceId] }]);
  assert.deepEqual(result.evidence, [{ evidence_span_id: evidenceId,
    document_id: id('document', 'b'), source_unit_id: id('source-unit', 'c'),
    start_byte: 10, end_byte: 28, quotation: 'Buyer offered $10.' }]);
  assert.deepEqual(result.limitations, { execution_coverage: reviewedScope().execution_coverage,
    source_scope: reviewedScope().trust.source_scope,
    excluded_items: reviewedScope().trust.excluded_items });
  const body = structuredClone(result); delete body.narrative_input_id;
  assert.equal(result.narrative_input_id, contentId('narrative-input', body));
  assert.equal(assertGroundedNarrativeInput(result), result);
  assert.ok(Object.isFrozen(result));
});

test('includes accepted lawyer-authored facts through the same exact evidence seam', async () => {
  const projection = reviewedScope();
  const lawyerEvidenceId = id('evidence-span', 'd');
  const lawyerFactId = id('lawyer-authored-fact', 'e');
  const authoredRevisionId = id('lawyer-authored-revision', 'f');
  projection.schema = 'storylines-read-scope/2.0.0';
  projection.lawyer_authored_facts = [{ lawyer_fact_id: lawyerFactId,
    effect: 'ADD_MISSING_FACT', prior_lawyer_fact_id: null, reclassified_source: null,
    concept_id: 'process.material_event', value: { description: 'The board met.' },
    occurrence_id: id('occurrence', 'd'), authored_revision_id: authoredRevisionId,
    prior_authored_revision_id: null, primary_evidence_span_id: lawyerEvidenceId,
    evidence_span_ids: [lawyerEvidenceId], reviewed_at: '2026-09-12T12:01:00.000Z',
    reason: 'The exact source supports this event.', review_state: 'ACCEPTED' }];
  projection.trust.human_review_scope.schema =
    'storylines-selected-human-review-scope/2.0.0';
  projection.trust.human_review_scope.included_lawyer_fact_ids = [lawyerFactId];
  projection.evidence_span_ids.push(lawyerEvidenceId);
  const lawyerEvidence = { ...scopedEvidence(), evidence_span_id: lawyerEvidenceId,
    start_byte: 34, end_byte: 48, quotation: 'The board met.' };
  const result = await prepareGroundedNarrativeInput({
    reader: readerFor(projection, [scopedEvidence(), lawyerEvidence]).reader,
    storyline_release_id: releaseId });
  assert.deepEqual(result.facts[1], { occurrence_id: id('occurrence', 'd'),
    revision_id: authoredRevisionId, concept_id: 'process.material_event',
    value: { description: 'The board met.' }, evidence_span_ids: [lawyerEvidenceId] });
});

test('a reviewed negative-disclosure-only scope yields no positive narrative facts', async () => {
  const projection = reviewedScope();
  projection.schema = 'storylines-read-scope/3.0.0';
  projection.facts = [];
  projection.evidence_span_ids = [];
  projection.trust.human_review_scope.included_revision_ids = [];
  projection.negative_disclosures = [{ fact_state: 'NO_DISCLOSURE_IDENTIFIED' }];
  const result = await prepareGroundedNarrativeInput({
    reader: readerFor(projection, []).reader, storyline_release_id: releaseId });
  assert.deepEqual(result.facts, []);
  assert.deepEqual(result.evidence, []);
  assert.equal(result.limitations.source_scope.whole_filing_complete, false);
});

test('legacy reviewed trust remains eligible without inventing selected-review limitations', async () => {
  const projection = reviewedScope();
  delete projection.trust.human_review_scope;
  delete projection.trust.source_scope;
  const rawDocumentEvidence = { ...scopedEvidence(), document_id: 'b'.repeat(64) };
  const result = await prepareGroundedNarrativeInput({
    reader: readerFor(projection, [rawDocumentEvidence]).reader,
    storyline_release_id: releaseId });
  assert.equal(result.facts.length, 1);
  assert.equal(result.evidence[0].document_id, rawDocumentEvidence.document_id);
  assert.equal(result.limitations.source_scope, null);
  assert.deepEqual(result.limitations.execution_coverage, projection.execution_coverage);
});

test('draft, rebound, duplicate and incomplete reviewed inputs fail closed', async () => {
  const draft = reviewedScope();
  draft.scope_kind = 'ANALYSIS_RUN';
  draft.read_scope = { analysis_run_id: id('analysis-run', '1') };
  draft.release = null;
  let evidenceReads = 0;
  await assert.rejects(prepareGroundedNarrativeInput({ reader: {
    read: async () => draft, readAllEvidence: async () => { evidenceReads += 1; return []; }
  }, storyline_release_id: releaseId }), /RELEASE_INVALID/);
  assert.equal(evidenceReads, 0);

  const duplicate = reviewedScope();
  duplicate.facts.push(structuredClone(duplicate.facts[0]));
  duplicate.trust.human_review_scope.included_revision_ids.push(revisionId);
  for (const [projection, evidence] of [
    [duplicate, [scopedEvidence()]],
    [reviewedScope(), []],
    [reviewedScope(), [{ ...scopedEvidence(), evidence_span_id: id('evidence-span', 'e') }]],
    [reviewedScope(), [{ ...scopedEvidence(), read_scope: {
      storyline_release_id: id('storyline-release', 'f') } }]]
  ]) {
    await assert.rejects(prepareGroundedNarrativeInput({
      reader: readerFor(projection, evidence).reader,
      storyline_release_id: releaseId }), /GROUNDED_NARRATIVE_INPUT_/);
  }
});

test('downstream validation rejects altered identity, foreign citations and non-plain values', async () => {
  const valid = await prepareGroundedNarrativeInput({ reader: readerFor().reader,
    storyline_release_id: releaseId });
  const wrongIdentity = structuredClone(valid);
  wrongIdentity.facts[0].value.consideration = '$11 per share';
  assert.throws(() => assertGroundedNarrativeInput(wrongIdentity), /IDENTITY_INVALID/);
  const foreignCitation = structuredClone(valid);
  foreignCitation.facts[0].evidence_span_ids = [id('evidence-span', 'f')];
  assert.throws(() => assertGroundedNarrativeInput(foreignCitation), /CITATION_MEMBERSHIP_INVALID/);
  const getter = structuredClone(valid);
  let reads = 0;
  Object.defineProperty(getter.facts[0].value, 'bidder', { enumerable: true,
    get() { reads += 1; return 'Buyer'; } });
  assert.throws(() => assertGroundedNarrativeInput(getter), /PLAIN_DATA_INVALID/);
  assert.equal(reads, 0);

  const coerced = structuredClone(valid);
  coerced.facts[0].occurrence_id = [occurrenceId];
  assert.throws(() => assertGroundedNarrativeInput(coerced), /FACT_INVALID/);
  const sparse = structuredClone(valid);
  sparse.facts[0].value.list = new Array(2); sparse.facts[0].value.list[0] = 'one';
  assert.throws(() => assertGroundedNarrativeInput(sparse), /PLAIN_DATA_INVALID/);
  const deep = structuredClone(valid);
  let cursor = deep.facts[0].value;
  for (let index = 0; index < 70; index += 1) cursor = cursor.next = {};
  assert.throws(() => assertGroundedNarrativeInput(deep), /PLAIN_DATA_INVALID/);
  const wrongLength = structuredClone(valid);
  wrongLength.evidence[0].end_byte += 1;
  assert.throws(() => assertGroundedNarrativeInput(wrongLength), /EVIDENCE_INVALID/);
});
