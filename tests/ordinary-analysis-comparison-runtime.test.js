'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { createOrdinaryAnalysisCorpusScope, createOrdinaryAnalysisComparisonIndex,
  createOrdinaryAnalysisComparisonPackage }
  = require('../lib/storylines/ordinary-analysis-comparison');
const { createOrdinaryAnalysisComparisonRuntime, loadOrdinaryAnalysisComparisonPackage }
  = require('../lib/server/ordinary-analysis-comparison-runtime');
const { projectOrdinaryChronologicalAccount }
  = require('../lib/client/ordinary-chronological-account');
const { projectReadingRecord } = require('../lib/storylines/ordinary-reading-presentation');

const id = (kind, character) => `${kind}:${character.repeat(64)}`;

function fixture() {
  const members = ['1', '2'].map((character, index) => ({
    scope_key: `deal-${index + 1}`, label: `Deal ${index + 1} reviewed`,
    transaction_id: `transaction:deal-${index + 1}`,
    ordinary_analysis_job_id: id('ordinary-analysis-job', character),
    analysis_snapshot_id: id('analysis-snapshot', index ? 'f' : 'e'),
    storyline_release_id: id('storyline-release', character),
    eligible_positive_fact_ids: [id('revision', index ? '4' : '3')]
  }));
  const results = new Map(members.map((member, index) => {
    const candidateId = id('candidate', index ? '6' : '5');
    const recordId = member.eligible_positive_fact_ids[0];
    const occurrenceId = id('occurrence', index ? '8' : '7');
    const evidenceId = id('evidence-span', index ? 'b' : '9');
    return [member.storyline_release_id, { envelope: { state: 'READY',
      ordinary_analysis_job_id: member.ordinary_analysis_job_id,
      analysis_run_id: id('analysis-run', index ? 'd' : 'c'),
      analysis_snapshot_id: id('analysis-snapshot', index ? 'f' : 'e'), result: {
        schema: 'storylines-read-scope/1.0.0',
        read_scope: { storyline_release_id: member.storyline_release_id },
        scope_kind: 'STORYLINE_RELEASE', transaction_id: member.transaction_id,
        analysis_snapshot_id: id('analysis-snapshot', index ? 'f' : 'e'),
        status: 'ready', release: { storyline_release_id: member.storyline_release_id },
        proposals: [], facts: [{ candidate_id: candidateId, revision_id: recordId,
          occurrence_id: occurrenceId, concept_id: index ? 'bid.proposal' : 'governance.decision',
          value: index ? { bidder: 'Buyer', target: 'Target', proposal_date: '2025-01-01',
            description: 'Buyer submitted a proposal.' } : { decision_body: 'Board',
            decision_action: 'Approved the proposal.', subject: 'Buyer proposal',
            conditions: ['Only if price improves.'], decision_date: '2025-01-02' },
          evidence_span_ids: [evidenceId] }], execution_coverage: { status: 'COMPLETE',
          source_gaps: [] }, trust: { source_scope: { role: 'BACKGROUND' } },
        evidence_span_ids: [evidenceId] } }, background: { state: 'READY',
      ordinary_analysis_job_id: member.ordinary_analysis_job_id,
      analysis_run_id: id('analysis-run', index ? 'd' : 'c'),
      analysis_snapshot_id: id('analysis-snapshot', index ? 'f' : 'e'), result: {
        contract_version: 'storylines-ordinary-background-record-scope/1.0.0',
        analysis_run_id: id('analysis-run', index ? 'd' : 'c'),
        analysis_snapshot_id: id('analysis-snapshot', index ? 'f' : 'e'),
        transaction_id: member.transaction_id, document_id: id('document', index ? '2' : '1'),
        background_range: { range_id: id('range', index ? '2' : '1'),
          range_key: 'BACKGROUND', scope_role: 'BACKGROUND', start_byte: 0, end_byte: 100,
          text_sha256: (index ? '2' : '1').repeat(64), source_unit_ids: [id('source-unit', index ? '2' : '1')] },
        background_candidate_ids: [candidateId], outside_background_candidate_ids: [],
        unknown_scope_candidate_ids: [], candidate_counts: { all: 1, background: 1,
          outside_background: 0, unknown_scope: 0 } } } }];
  }));
  const releases = members.map(member => {
    const stored = results.get(member.storyline_release_id);
    const account = projectOrdinaryChronologicalAccount(stored.envelope.result);
    const facts = [...account.dated_occurrences, ...account.uncertain_occurrences]
      .flatMap(occurrence => occurrence.records.map(record => {
        const reading = projectReadingRecord(record);
        return { record_id: record.record_id, occurrence_id: occurrence.occurrence_id,
          concept_id: record.concept_id, date_state: occurrence.timing.state,
          date: occurrence.timing.label || null, heading: reading.heading, lead: reading.lead,
          details: reading.bullets,
          source_links: record.evidence_span_ids.map(evidenceSpanId => ({ evidence_span_id: evidenceSpanId,
            href: `/api/storylines/analysis-result?${new URLSearchParams({
              job_id: member.ordinary_analysis_job_id,
              storyline_release_id: member.storyline_release_id,
              evidence_span_id: evidenceSpanId, source_context: '1',
              analysis_snapshot_id: member.analysis_snapshot_id,
              occurrence_id: occurrence.occurrence_id, record_id: record.record_id }).toString()}` })),
          event_href: `/storylines/deals/${encodeURIComponent(member.transaction_id)}?${
            new URLSearchParams({ job_id: member.ordinary_analysis_job_id,
              storyline_release_id: member.storyline_release_id }).toString()}#${
            encodeURIComponent(occurrence.occurrence_id)}` };
      }));
    return { storyline_release_id: member.storyline_release_id, scope_key: member.scope_key,
      label: member.label, transaction_id: member.transaction_id,
      ordinary_analysis_job_id: member.ordinary_analysis_job_id,
      analysis_snapshot_id: member.analysis_snapshot_id,
      release_coverage: { status: account.coverage.status,
        source_gaps_present: account.coverage.source_gaps_present,
        qualification: account.coverage.qualification }, facts };
  });
  const searchIndex = createOrdinaryAnalysisComparisonIndex({ version: '1.0.0', releases });
  const corpusScope = createOrdinaryAnalysisCorpusScope({
    comparison_universe: { name: 'Two deal test corpus', version: '1.0.0' },
    search_index: { search_index_id: searchIndex.search_index_id,
      version: searchIndex.version }, eligible_releases: members });
  const comparisonPackage = createOrdinaryAnalysisComparisonPackage({
    corpus_scope: corpusScope, search_index: searchIndex });
  return { members, corpusScope, comparisonPackage, searchIndex, results };
}

test('reads each exact reviewed release once and compares only its pinned Background facts', async () => {
  const f = fixture(); const calls = [];
  const runtime = createOrdinaryAnalysisComparisonRuntime({
    comparisonPackage: f.comparisonPackage,
    resultReader: { async read(input) { calls.push(['release', input]);
      return structuredClone(f.results.get(input.storyline_release_id).envelope); },
    async readBackgroundRecordScope(input) { calls.push(['background', input]);
      const found = [...f.results.values()].find(row =>
        row.background.ordinary_analysis_job_id === input.job_id);
      return structuredClone(found.background); } } });
  const availability = runtime.getAvailability();
  assert.equal(availability.state, 'READY');
  assert.equal(availability.eligible_releases[0].eligible_positive_fact_count, 1);
  assert.equal(availability.eligible_releases[0].analysis_snapshot_id,
    f.members[0].analysis_snapshot_id);
  await assert.rejects(runtime.compare({
    schema: 'storylines-ordinary-analysis-comparison-query/1.0.0',
    corpus_read_scope: { corpus_scope_id: f.corpusScope.corpus_scope_id },
    selected_storyline_release_ids: f.members.map(row => row.storyline_release_id),
    concept_id: 'invented.semantic' }), /QUERY_INVALID/);
  assert.deepEqual(calls, []);
  const result = await runtime.compare({
    schema: 'storylines-ordinary-analysis-comparison-query/1.0.0',
    corpus_read_scope: { corpus_scope_id: f.corpusScope.corpus_scope_id },
    selected_storyline_release_ids: f.members.map(row => row.storyline_release_id),
    concept_id: 'governance.decision' });
  assert.equal(result.coverage.matching_fact_count, 1);
  assert.deepEqual(calls, [
    ...f.members.map(member => ['release', { job_id: member.ordinary_analysis_job_id,
      storyline_release_id: member.storyline_release_id }]),
    ...f.members.map(member => ['background', { job_id: member.ordinary_analysis_job_id }])
  ]);
  assert.match(result.releases[0].facts[0].source_links[0].href, /source_context=1/);
  assert.match(result.releases[0].facts[0].event_href, /storyline_release_id=/);
  assert.deepEqual(result.releases[0].facts[0].details, ['Only if price improves.']);
});

test('has an honest disabled state until a real corpus scope is configured', async () => {
  const runtime = createOrdinaryAnalysisComparisonRuntime({ comparisonPackage: null });
  assert.deepEqual(runtime.getAvailability(), {
    schema: 'storylines-ordinary-analysis-comparison-availability/1.0.0',
    state: 'CORPUS_READ_SCOPE_REQUIRED', comparison_enabled: false,
    corpus_read_scope: null, comparison_universe: null, search_index: null,
    eligible_releases: [], missing_inputs: ['CORPUS_READ_SCOPE',
      'EXACT_ELIGIBLE_RELEASE_IDS', 'ELIGIBLE_POSITIVE_FACTS', 'SEARCH_INDEX_VERSION',
      'COMPARISON_UNIVERSE_VERSION']
  });
  await assert.rejects(runtime.compare({}), /ORDINARY_ANALYSIS_COMPARISON_RUNTIME_NOT_AVAILABLE/);
});

test('fails closed if a release fact or Background membership differs from the corpus scope', async () => {
  const f = fixture();
  const first = f.results.get(f.members[0].storyline_release_id);
  first.background.result.background_candidate_ids = [];
  first.background.result.outside_background_candidate_ids = [
    first.envelope.result.facts[0].candidate_id];
  first.background.result.candidate_counts = { all: 1, background: 0,
    outside_background: 1, unknown_scope: 0 };
  const runtime = createOrdinaryAnalysisComparisonRuntime({
    comparisonPackage: f.comparisonPackage,
    resultReader: { async read(input) {
      return structuredClone(f.results.get(input.storyline_release_id).envelope); },
    async readBackgroundRecordScope(input) { return structuredClone([...f.results.values()]
      .find(row => row.background.ordinary_analysis_job_id === input.job_id).background); } } });
  await assert.rejects(runtime.compare({
    schema: 'storylines-ordinary-analysis-comparison-query/1.0.0',
    corpus_read_scope: { corpus_scope_id: f.corpusScope.corpus_scope_id },
    selected_storyline_release_ids: f.members.map(row => row.storyline_release_id),
    concept_id: 'governance.decision' }),
  /ORDINARY_ANALYSIS_COMPARISON_RUNTIME_BINDING_INVALID/);
});

test('rejects changed indexed content and a snapshot rebound before returning a result', async () => {
  for (const change of ['content', 'snapshot']) {
    const f = fixture();
    const first = f.results.get(f.members[0].storyline_release_id);
    if (change === 'content') {
      first.envelope.result.facts[0].value.decision_action = 'Changed after indexing.';
    } else {
      const snapshotId = id('analysis-snapshot', '9');
      first.envelope.analysis_snapshot_id = snapshotId;
      first.envelope.result.analysis_snapshot_id = snapshotId;
      first.background.analysis_snapshot_id = snapshotId;
      first.background.result.analysis_snapshot_id = snapshotId;
    }
    const runtime = createOrdinaryAnalysisComparisonRuntime({
      comparisonPackage: f.comparisonPackage,
      resultReader: { async read(input) {
        return structuredClone(f.results.get(input.storyline_release_id).envelope); },
      async readBackgroundRecordScope(input) { return structuredClone([...f.results.values()]
        .find(row => row.background.ordinary_analysis_job_id === input.job_id).background); } } });
    await assert.rejects(runtime.compare({
      schema: 'storylines-ordinary-analysis-comparison-query/1.0.0',
      corpus_read_scope: { corpus_scope_id: f.corpusScope.corpus_scope_id },
      selected_storyline_release_ids: f.members.map(row => row.storyline_release_id),
      concept_id: 'governance.decision' }),
    /ORDINARY_ANALYSIS_COMPARISON_RUNTIME_BINDING_INVALID/);
  }
});

test('loads one hash-pinned package from the fixed traced server path', t => {
  const f = fixture();
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'storylines-comparison-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const file = path.join(directory, 'server-data', 'ordinary-analysis-comparison',
    'comparison-package.json');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const bytes = Buffer.from(JSON.stringify(f.comparisonPackage), 'utf8');
  fs.writeFileSync(file, bytes);
  const digest = crypto.createHash('sha256').update(bytes).digest('hex');
  assert.deepEqual(loadOrdinaryAnalysisComparisonPackage({
    STORYLINES_COMPARISON_PACKAGE_SHA256: digest }, { rootDirectory: directory }),
  f.comparisonPackage);
  assert.throws(() => loadOrdinaryAnalysisComparisonPackage({
    STORYLINES_COMPARISON_PACKAGE_SHA256: 'f'.repeat(64) }, { rootDirectory: directory }),
  /ORDINARY_ANALYSIS_COMPARISON_RUNTIME_CONFIG_INVALID/);
  assert.equal(loadOrdinaryAnalysisComparisonPackage({}), null);
});
