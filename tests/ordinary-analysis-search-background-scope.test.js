'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { searchOrdinaryAnalysis }
  = require('../lib/storylines/ordinary-analysis-search');
const { createOrdinaryAnalysisSearchRuntime }
  = require('../lib/server/ordinary-analysis-search-runtime');

const id = (kind, character) => `${kind}:${character.repeat(64)}`;

function record(character, text) {
  return {
    record_id: id('candidate', character), record_kind: 'DRAFT_PROPOSAL',
    concept_id: 'process.material_event', value: {
      event_date: '2025-09-10', description: text
    },
    evidence_span_ids: [id('evidence-span', character)],
    occurrence_id: id('occurrence', character),
    selected_revision_id: id('revision', character), later_revisions: [],
    review_state: 'PROPOSED', qualification: null, exception_state: null,
    automation_outcome: null
  };
}

function occurrence(selected) {
  return { occurrence_id: selected.occurrence_id,
    timing: { state: 'EXACT_DATE', field: 'event_date', label: '2025-09-10',
      sort_key: '2025-09-10' }, records: [selected] };
}

function searchScope(records, backgroundRecordIds) {
  return {
    scope_key: 'test-deal-draft', label: 'Test Deal, saved draft', lane: 'DRAFT',
    ordinary_analysis_job_id: id('ordinary-analysis-job', 'a'), storyline_release_id: null,
    background_record_ids: backgroundRecordIds,
    account: {
      schema: 'storylines-ordinary-chronological-account/1.0.0', scope_kind: 'ANALYSIS_RUN',
      read_scope: { analysis_run_id: id('analysis-run', 'b') },
      transaction_id: 'transaction:test', analysis_snapshot_id: id('analysis-snapshot', 'c'),
      record_count: records.length, occurrence_count: records.length,
      coverage: { status: 'COMPLETE', source_gaps_present: false,
        source_scope: null, qualification: 'UNQUALIFIED_DRAFT' },
      dated_occurrences: records.map(occurrence), uncertain_occurrences: []
    }
  };
}

function query(scopeKey = 'test-deal-draft') {
  return { schema: 'storylines-ordinary-analysis-search-query/1.0.0',
    scope_keys: [scopeKey], bidder: null, event: null, date_from: null,
    date_to: null, cursor: null, limit: 20 };
}

test('search includes only positively verified Background records and exposes only their evidence', () => {
  const background = record('1', 'Background negotiation.');
  const outside = record('2', 'Outside-section adviser disclosure.');
  const unknown = record('3', 'Unknown-scope disclosure.');
  const result = searchOrdinaryAnalysis({
    scopes: [searchScope([background, outside, unknown], [background.record_id])],
    query: query()
  });

  assert.equal(result.coverage.examined_occurrence_count, 1);
  assert.equal(result.coverage.matched_occurrence_count, 1);
  assert.deepEqual(result.lanes.draft.map(row => row.occurrence_id),
    [background.occurrence_id]);
  assert.deepEqual(result.lanes.draft[0].source_links.map(row => row.evidence_span_id),
    background.evidence_span_ids);
  assert.doesNotMatch(JSON.stringify(result), /Outside-section|Unknown-scope/);
});

test('a mixed occurrence cannot leak outside-section wording or source evidence', () => {
  const background = record('1', 'Background negotiation.');
  const outside = { ...record('2', 'Outside-section adviser disclosure.'),
    occurrence_id: background.occurrence_id };
  const selected = searchScope([background], [background.record_id]);
  selected.account.record_count = 2;
  selected.account.dated_occurrences[0].records.push(outside);
  const result = searchOrdinaryAnalysis({ scopes: [selected], query: query() });

  assert.equal(result.lanes.draft.length, 1);
  assert.deepEqual(result.lanes.draft[0].source_links.map(row => row.evidence_span_id),
    background.evidence_span_ids);
  assert.doesNotMatch(JSON.stringify(result), /Outside-section/);
});

test('current search source links bind context to an included record even in a mixed occurrence', () => {
  const background = record('1', 'Background negotiation.');
  const outside = { ...record('2', 'Outside advice.'), occurrence_id: background.occurrence_id };
  const selected = searchScope([background], [background.record_id]);
  selected.account.dated_occurrences[0].records.unshift(outside);
  selected.account.record_count = 2;
  const result = searchOrdinaryAnalysis({ scopes: [selected], query: {
    ...query(), schema: 'storylines-ordinary-analysis-search-query/1.1.0', text: null, topic: null
  } });
  const source = new URL(result.lanes.draft[0].source_links[0].href, 'http://search.local');
  assert.equal(source.searchParams.get('source_context'), '1');
  assert.equal(source.searchParams.get('analysis_snapshot_id'), selected.account.analysis_snapshot_id);
  assert.equal(source.searchParams.get('occurrence_id'), background.occurrence_id);
  assert.equal(source.searchParams.get('record_id'), background.record_id);
  assert.equal(source.searchParams.get('evidence_span_id'), background.evidence_span_ids[0]);
  assert.equal(result.lanes.draft[0].source_links.length, 1);
});

function proposal(character, text) {
  const candidateId = id('candidate', character);
  const revisionId = id('revision', character);
  const occurrenceId = id('occurrence', character);
  const value = { event_date: '2025-09-10', description: text };
  return { candidate_id: candidateId, concept_id: 'process.material_event', value,
    disposition: 'resolved', review_state: 'PROPOSED',
    evidence_span_ids: [id('evidence-span', character)],
    revisions: [{ candidate_id: candidateId, revision_id: revisionId,
      occurrence_id: occurrenceId, proposed_value: structuredClone(value),
      evidence_span_id: id('evidence-span', character), review_state: 'PROPOSED',
      disposition: 'resolved', disposition_reason: null,
      producer_model_run_id: id('model-run', character) }] };
}

function backgroundScope(entry, backgroundCandidateIds, outsideCandidateIds = []) {
  return {
    state: 'READY', ordinary_analysis_job_id: entry.ordinary_analysis_job_id,
    analysis_run_id: entry.analysis_run_id,
    analysis_snapshot_id: entry.analysis_snapshot_id,
    result: {
      contract_version: 'storylines-ordinary-background-record-scope/1.0.0',
      analysis_snapshot_id: entry.analysis_snapshot_id,
      analysis_run_id: entry.analysis_run_id,
      transaction_id: entry.transaction_id,
      document_id: 'document:test',
      background_range: { source_unit_ids: [id('source-unit', '1')], start_byte: 100, end_byte: 200 },
      background_candidate_ids: backgroundCandidateIds,
      outside_background_candidate_ids: outsideCandidateIds,
      unknown_scope_candidate_ids: [],
      candidate_counts: { all: backgroundCandidateIds.length + outsideCandidateIds.length,
        background: backgroundCandidateIds.length,
        outside_background: outsideCandidateIds.length, unknown_scope: 0 }
    }
  };
}

function entry(lane) {
  const reviewed = lane === 'REVIEWED';
  return { scope_key: reviewed ? 'test-reviewed' : 'test-draft',
    label: reviewed ? 'Test reviewed' : 'Test draft', lane,
    transaction_id: 'transaction:test',
    ordinary_analysis_job_id: id('ordinary-analysis-job', reviewed ? '9' : '8'),
    selection_key: 'test-selection', source_bundle_id: id('local-source-bundle', '7'),
    analysis_run_id: id('analysis-run', '6'), analysis_snapshot_id: id('analysis-snapshot', '5'),
    candidate_source_audit_id: id('candidate-source-audit', '4'),
    storyline_release_id: reviewed ? id('storyline-release', '3') : null };
}

function job(selected) {
  return { ordinary_analysis_job_id: selected.ordinary_analysis_job_id, status: 'READY',
    request: { public: { selection_key: selected.selection_key },
      binding: { source_bundle_id: selected.source_bundle_id } },
    outcome: { analysis_run_id: selected.analysis_run_id,
      analysis_snapshot_id: selected.analysis_snapshot_id,
      candidate_source_audit_id: selected.candidate_source_audit_id } };
}

function envelope(selected, result) {
  return { state: 'READY', ordinary_analysis_job_id: selected.ordinary_analysis_job_id,
    analysis_run_id: selected.analysis_run_id,
    analysis_snapshot_id: selected.analysis_snapshot_id, result };
}

test('runtime binds draft search to the verified Background candidate set', async () => {
  const selected = entry('DRAFT');
  const background = proposal('1', 'Background event.');
  const outside = proposal('2', 'Outside event.');
  const result = { schema: 'storylines-read-scope/1.0.0',
    read_scope: { analysis_run_id: selected.analysis_run_id }, scope_kind: 'ANALYSIS_RUN',
    transaction_id: selected.transaction_id, analysis_snapshot_id: selected.analysis_snapshot_id,
    status: 'ready', release: null, facts: [], proposals: [background, outside],
    execution_coverage: null, trust: null, evidence_span_ids: [] };
  const calls = [];
  const runtime = createOrdinaryAnalysisSearchRuntime({ catalogue: [selected],
    jobStore: { readJob: async () => job(selected) },
    draftReader: { readDraft: async () => envelope(selected, result) },
    reviewedReader: {
      read: async () => { throw new Error('unused'); },
      readBackgroundRecordScope: async input => {
        calls.push(input);
        return backgroundScope(selected, [background.candidate_id], [outside.candidate_id]);
      }
    } });

  const found = await runtime.search(query(selected.scope_key));
  assert.deepEqual(calls, [{ job_id: selected.ordinary_analysis_job_id }]);
  assert.deepEqual(found.lanes.draft.map(row => row.occurrence_id),
    [background.revisions[0].occurrence_id]);
  assert.doesNotMatch(JSON.stringify(found), /Outside event/);
});

function accepted(character, candidateCharacter, text) {
  return { candidate_id: id('candidate', candidateCharacter),
    revision_id: id('reviewed-revision', character), concept_id: 'process.material_event',
    value: { event_date: '2025-09-10', description: text },
    evidence_span_id: id('evidence-span', character),
    evidence_span_ids: [id('evidence-span', character)],
    occurrence_id: id('occurrence', character) };
}

function lawyerFact(character, sourceCandidateId, text) {
  return { lawyer_fact_id: id('lawyer-authored-fact', character),
    authored_revision_id: id('lawyer-authored-revision', character),
    concept_id: 'process.material_event',
    value: { event_date: '2025-09-10', description: text },
    evidence_span_ids: [id('evidence-span', character)],
    occurrence_id: id('occurrence', character),
    reclassified_source: sourceCandidateId === null ? null : {
      candidate_id: sourceCandidateId, revision_id: id('revision', character),
      value_id: id('ordinary-draft-value', character), concept_id: 'process.other_event'
    } };
}

test('runtime maps reviewed revisions and reclassified facts through original Background candidates', async () => {
  const selected = entry('REVIEWED');
  const backgroundCandidateId = id('candidate', '1');
  const outsideCandidateId = id('candidate', '2');
  const background = accepted('a', '1', 'Reviewed Background event.');
  const outside = accepted('b', '2', 'Reviewed outside event.');
  const reclassified = lawyerFact('c', backgroundCandidateId, 'Reclassified Background event.');
  const added = lawyerFact('d', null, 'Added fact without candidate membership.');
  const result = { schema: 'storylines-read-scope/2.0.0',
    read_scope: { storyline_release_id: selected.storyline_release_id },
    scope_kind: 'STORYLINE_RELEASE', transaction_id: selected.transaction_id,
    analysis_snapshot_id: selected.analysis_snapshot_id, status: 'ready', release: {},
    facts: [background, outside], lawyer_authored_facts: [reclassified, added], proposals: [],
    execution_coverage: null, trust: null, evidence_span_ids: [] };
  const runtime = createOrdinaryAnalysisSearchRuntime({ catalogue: [selected],
    jobStore: { readJob: async () => job(selected) },
    draftReader: { readDraft: async () => { throw new Error('unused'); } },
    reviewedReader: {
      read: async input => envelope(selected, input.evidence_span_id ? {
        read_scope: result.read_scope, evidence_span_id: input.evidence_span_id,
        document_id: 'document:test', source_unit_id: id('source-unit', '2'), start_byte: 210, end_byte: 250
      } : result),
      readBackgroundRecordScope: async () => backgroundScope(selected,
        [backgroundCandidateId], [outsideCandidateId])
    } });

  const found = await runtime.search(query(selected.scope_key));
  assert.deepEqual(new Set(found.lanes.reviewed.map(row => row.occurrence_id)),
    new Set([background.occurrence_id, reclassified.occurrence_id]));
  assert.doesNotMatch(JSON.stringify(found), /Reviewed outside|Added fact without/);
});

test('runtime fails closed when verified Background scope is unavailable or rebound', async () => {
  const selected = entry('DRAFT');
  const unclassified = proposal('1', 'Unclassified event.');
  const result = { schema: 'storylines-read-scope/1.0.0',
    read_scope: { analysis_run_id: selected.analysis_run_id }, scope_kind: 'ANALYSIS_RUN',
    transaction_id: selected.transaction_id, analysis_snapshot_id: selected.analysis_snapshot_id,
    status: 'ready', release: null, facts: [], proposals: [unclassified], execution_coverage: null,
    trust: null, evidence_span_ids: [] };
  for (const scoped of [
    { state: 'HISTORICAL_NO_ATTACHMENT', ordinary_analysis_job_id: selected.ordinary_analysis_job_id },
    { ...backgroundScope(selected, [], []), analysis_snapshot_id: id('analysis-snapshot', 'f') },
    { ...backgroundScope(selected, [], []), result: {
      ...backgroundScope(selected, [], []).result, transaction_id: 'transaction:other' } },
    backgroundScope(selected, [], [])
  ]) {
    const runtime = createOrdinaryAnalysisSearchRuntime({ catalogue: [selected],
      jobStore: { readJob: async () => job(selected) },
      draftReader: { readDraft: async () => envelope(selected, result) },
      reviewedReader: { read: async () => { throw new Error('unused'); },
        readBackgroundRecordScope: async () => scoped } });
    await assert.rejects(runtime.search(query(selected.scope_key)),
      /ORDINARY_ANALYSIS_SEARCH_RUNTIME_BACKGROUND_SCOPE_INVALID/);
  }
});
