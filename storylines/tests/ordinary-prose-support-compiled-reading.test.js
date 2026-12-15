'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), { createHash } = require('node:crypto');
const { spawnSync } = require('node:child_process');
const { createOrdinaryAnalysisResultFixture } = require('./helpers/ordinary-analysis-result-fixture');
const { prepareLocalCompiledReading } = require('../scripts/experiments/prepare-local-compiled-reading.cjs');
const { contentId } = require('../lib/storylines/phase0-analysis');
const root = path.resolve(__dirname, '..'), relative = file => path.relative(root, file);
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const save = (file, value) => fs.writeFileSync(file, JSON.stringify(value) + '\n', { flag: 'wx', mode: 0o600 });
async function fixture(t, fresh = true) {
  const quote = 'On May 7, 2021, the Board met to discuss the process.';
  const heldQuote = 'The parties discussed alternatives.';
  const extractionProfile = fresh
    ? require('../lib/storylines/phase2-dedicated-meeting-owner-profile').DEDICATED_MEETING_OWNER_PROCESS_PROFILE
    : require('../lib/storylines/phase2-disclosure-profile').DISCLOSURE_PROCESS_PROFILE;
  const sourceAuditProfile = fresh
    ? require('../lib/storylines/phase1c-candidate-source-audit').PHASE2_PROSE_SUPPORT_SOURCE_AUDIT_PROFILE
    : require('../lib/storylines/phase1c-candidate-source-audit').PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE;
  const f = await createOrdinaryAnalysisResultFixture(t, { sourceText: quote + ' ' + heldQuote, extractionProfile, sourceAuditProfile,
    ...(fresh ? { extractionPromptVersion: '1.5.0', assessmentPartition: 'DEVELOPMENT',
      roleSourceSelection: true, roleSourceSelectionVersion: 'ordinary-role-source-selection/2',
      candidateProofProcessing: { version: 'reported-occurrence-candidate-disposition/1', mode: 'DEVELOPMENT' } } : {}),
    extractionCandidateFactory: request => request.source_unit.text.includes(quote) ? [{
      concept_id: 'meeting.occurrence', quotation: quote,
      value: { meeting_date: 'May 7, 2021', meeting_label: 'Board meeting' },
      field_evidence: { meeting_date: { origin: 'CURRENT_EVIDENCE', evidence_span_ids: [] },
        meeting_label: { origin: 'CURRENT_EVIDENCE', evidence_span_ids: [] } }
    }, { concept_id: 'contact.event', quotation: heldQuote,
      value: { contact_date: null, relative_time: null, actors: ['The parties'], contact_form: null,
        subject: 'Alternatives', conditions: [], related_event_references: [] },
      field_evidence: Object.fromEntries(['contact_date','relative_time','actors','contact_form','subject','conditions','related_event_references']
        .map(key => [key, { origin: 'CURRENT_EVIDENCE', evidence_span_ids: [] }])) }] : [],
    sourceAuditFindingFactory: (finding, request) => ({ ...finding, concept_fit: {
      ...finding.concept_fit, state: request.candidates.find(row => row.candidate_id === finding.candidate_id).concept_id === 'contact.event' ? 'UNCERTAIN' : 'SUPPORTED', reason: 'Synthetic integration fixture, not a real source acceptance.'
    } }) });
  const work = fs.mkdtempSync(path.join(root, '.extract-runs/local-compiled-test-'));
  t.after(() => fs.rmSync(work, { recursive: true, force: true }));
  const directory = path.join(work, 'package');
  const receipt = await require('../lib/server/ordinary-analysis-result-package').prepareOrdinaryAnalysisResultPackage({
    job: f.job, sourceDirectory: f.sourceDirectory, outputDirectory: directory, extractionProfile, sourceAuditProfile });
  assert.equal(receipt.schema, 'storylines-ordinary-analysis-result-package/1.6.0');
  const store = require('../lib/storylines/phase1a-store').createFilePhase1AStore({
    directory: path.join(directory, 'analysis'), readOnly: true });
  const snapshot = store.getSnapshot(f.job.outcome.analysis_snapshot_id);
  if (!fresh) save(path.join(directory, 'analysis/registered-snapshot.json'), snapshot);
  const scope = { analysis_run_id: f.job.outcome.analysis_run_id }, reviewStore = { readByStorylineReleaseId: async () => null };
  const reader = require('../lib/server/storyline-read-scope').createSavedStorylineReadScopeReader({ directory, reviewStore });
  const source_account = require('../lib/client/ordinary-chronological-account')
    .projectOrdinaryChronologicalAccount(await reader.read(scope));
  const originalFacts = await require('../lib/server/saved-combined-fact-account')
    .readSavedCombinedFactAccount({ directory, read_scope: scope, reviewStore });
  const source_audit_holds = require('../lib/server/combined-source-audit-holds').prepareSavedSourceAuditHolds({
    snapshot, directory, sourceAuditProfile, source_account, fact_account: originalFacts });
  const fact_account = await require('../lib/server/saved-combined-fact-account').readSavedCombinedFactAccount({
    directory, read_scope: scope, reviewStore, model_assessments: source_audit_holds.model_assessments });
  const prepared = require('../lib/server/combined-event-preparation').prepareCombinedEvents({ fact_account, source_account });
  assert.equal(prepared.event_account.events.length, 1);
  const loaded = require('../lib/storylines/local-source-bundle').loadLocalSourceBundle({ directory });
  const generation = require('../lib/server/combined-reading-generation');
  const request = generation.buildCombinedReadingGenerationRequest({ source_account, fact_account,
    event_account: prepared.event_account, source_units: loaded.bundle.source_units,
    canonical_bytes: loaded.readCanonicalBytes(), event_ids: prepared.event_account.events.map(row => row.event_id) });
  const claim = text => ({ text, references: [request.events[0].anchor] });
  const output = { schema: generation.OUTPUT_SCHEMA, request_id: request.request_id,
    proposed_claims: [{ event_id: request.events[0].event_id, title: claim('Board meeting'),
      summary: [{ ...claim('The Board met.'), detail_section: 'discussion', card_role: 'BOARD_POINT', term_label: null }],
      detail: { discussion: [], advice: [], decisions: [], terms: [], follow_up: [] }, limitations: [] }] };
  const reading = require('../lib/server/combined-generated-reading-adapter').createCombinedGeneratedReading({
    source_account, fact_account, event_account: prepared.event_account, generations: [{ request, output }] });
  const basis = { source_account, fact_account, event_account: reading.event_account,
    source_index: reading.source_index, layout: reading.layout };
  const canonical = loaded.readCanonicalBytes();
  basis.reference_limitations = require('../lib/server/combined-reference-limitations').buildCombinedReferenceLimitations({
    snapshot, fact_account, canonical_bytes: canonical,
    source_units: snapshot.source_units.filter(unit => fact_account.source_binding.background_range.source_unit_ids.includes(unit.source_unit_id))
      .sort((a, b) => a.start_byte - b.start_byte)
      .map((unit, index) => ({ ...unit, index, text: canonical.subarray(unit.start_byte, unit.end_byte).toString('utf8') }))
  });
  const inputDir = path.join(work, 'reading'); fs.mkdirSync(inputDir);
  save(path.join(inputDir, 'basis.json'), basis); save(path.join(inputDir, 'reading.json'), reading);
  const previewDirectory = path.join(work, 'preview');
  const proof = fresh ? Object.fromEntries([['run', 'registered-full-run.json'],
    ['snapshot', 'registered-snapshot.json'], ['model_runs', 'phase1a-analysis.json']].map(([key, name]) => {
    const file = path.join(directory, 'analysis', name);
    return [key, { path: relative(file), sha256: sha(fs.readFileSync(file)) }];
  })) : null;
  const preview = await require('../scripts/experiments/prepare-existing-deal-preview.cjs').prepare({
    input_directory: relative(inputDir), source_directory: relative(directory), output_directory: relative(previewDirectory),
    deal_name: 'Synthetic compiler test', registration_key: 'synthetic-compiler-test',
    ...(fresh ? { reported_occurrence_analysis: proof } : {}) });
  const finalBasis = JSON.parse(fs.readFileSync(path.join(previewDirectory, 'basis.json')));
  const searchPrepared = require('../scripts/experiments/prepare-existing-deal-search.cjs').prepareExistingDealSearch({
    basis: finalBasis, snapshot, canonical_bytes: loaded.readCanonicalBytes() });
  const search = searchPrepared.index;
  const searchDir = path.join(work, 'search'); fs.mkdirSync(searchDir);
  const searchFile = path.join(searchDir, 'search-index.json'); save(searchFile, search);
  const revision = preview.registration.reading_revision;
  const files = [path.join(directory, 'local-source-bundle.json'),
    ...['phase1a-analysis.json', 'candidate-source-audit.json', 'registered-snapshot.json'].map(name => path.join(directory, 'analysis', name)),
    ...(fresh ? [path.join(directory, 'analysis/registered-full-run.json')] : []),
    path.join(previewDirectory, 'registration.json'), path.join(previewDirectory, revision + '.json'),
    path.join(previewDirectory, revision + '.basis.json'), searchFile];
  const config = { repositoryRoot: root, sourceDirectory: relative(directory), previewDirectory: relative(previewDirectory),
    outputDirectory: relative(path.join(work, 'compiled')), readingRevision: revision,
    registrationFile: relative(path.join(previewDirectory, 'registration.json')),
    snapshotFile: relative(path.join(directory, 'analysis/registered-snapshot.json')), searchFile: relative(searchFile),
    ...(fresh ? { reportedOccurrenceAnalysis: proof } : {}),
    inputFiles: files.map(file => ({ path: relative(file), sha256: sha(fs.readFileSync(file)) })) };
  return { f, config, work, files, fact_account, source_audit_holds, search, searchPrepared, snapshot, preview, finalBasis };
}

test('synthetic audit2.7 job1.10 package1.6 compiles and serves eight views while retaining negative holds', async t => {
  const f = await fixture(t);
  const calls = f.f.provider.callCount;
  assert.equal(f.f.job.schema, 'storylines-ordinary-analysis-job/1.10.0');
  assert(f.source_audit_holds.model_assessments.length > 0);
  const held = f.fact_account.records.find(row => row.record_ref.concept_id === 'contact.event');
  assert(held);
  assert(!f.search.records.some(row => JSON.stringify(row).includes(held.record_ref.record_id)));
  const result = await prepareLocalCompiledReading(f.config);
  assert.equal(result.counts.events, 1);
  assert.equal(result.registration_changes, false);
  const runtimeApi = require('../lib/server/registered-combined-reading-runtime');
  const registration = f.preview.registration;
  const runtime = runtimeApi.createRegisteredCombinedReadingRuntime({ directory: root, registrations: [registration],
    artifacts: { [registration.registration_id]: { sourceDirectory: f.config.sourceDirectory,
      previewDirectory: f.config.previewDirectory, compiled: result.compiled,
      dealName: 'Synthetic integration only', searchAvailable: true } } });
  const selection = runtimeApi.selectionOf(registration), page = await runtime.readPage(selection);
  assert.equal(page.preview.draft.events.length, 1);
  const common = { revision: registration.reading_revision, preview_id: registration.preview_id };
  const views = require('../lib/storylines/lawyer-reading-views');
  for (const view of ['timeline','board','proposals'])
    assert(Array.isArray(views.selectEvents(page.preview.draft.events, { view, kind: 'all', query: '' })));
  for (const view of ['process','documents','advisers']) {
    const value = await runtime.demand(selection, { ...common, mode: 'view', view });
    assert.equal(value.view, view);
  }
  const background = await runtime.demand(selection, { ...common, mode: 'background', index: '0' });
  assert(background);
  const detail = await runtime.demand(selection, { ...common, mode: 'events', event_id: page.preview.draft.events[0].id });
  assert(!JSON.stringify(detail.events).includes(held.record_ref.record_id));
  const searchApi = require('../lib/server/combined-search');
  const hits = searchApi.searchCombinedBackgroundPassages({ index: f.search,
    expected_index_id: f.search.index_id, text: 'alternatives' });
  assert.equal(hits.matched_passage_count, 1);
  assert.equal(hits.results[0].semantic_check, 'NOT_RUN');
  const preparation = f.searchPrepared.preparation;
  const searchRuntime = require('../lib/server/registered-combined-reading-search').createRegisteredCombinedReadingSearchRuntime({
    readingRuntime: runtime, loadSearch: () => f.searchPrepared,
    searchBindings: [{ registration_id: registration.registration_id, reading_revision: registration.reading_revision,
      preparation_id: preparation.preparation_id, index_id: f.search.index_id,
      canonical_sha256: preparation.basis.canonical_sha256,
      source_count: f.search.background_passages.length,
      source_set_sha256: sha(JSON.stringify(f.search.background_passages.map(row => ({
        source_index: row.source_index, source_unit_id: row.source_unit_id, text_sha256: sha(row.text) })))) }] });
  const metadata = await searchRuntime.metadata(selection);
  assert.equal(metadata.indexId, f.search.index_id);
  const coded = await searchRuntime.search(selection, { mode: 'search', q: 'alternatives', index: f.search.index_id });
  assert.equal(coded.results.length, 0);
  const literal = await searchRuntime.search(selection, { mode: 'passages', q: 'alternatives', index: f.search.index_id });
  assert.equal(literal.results.length, 1);
  assert.equal(literal.results[0].semantic_check, 'NOT_RUN');
  const resolvePage = require('../lib/server/registered-combined-reading-page').resolveRegisteredCombinedReadingPage;
  for (const view of ['timeline','board','proposals','process','documents','advisers','background','search']) {
    const query = { dealId: registration.transaction_id, selection_kind: selection.selection_kind,
      registration_key: selection.registration_key, reading_revision: selection.reading_revision, view };
    const response = await resolvePage({ req: {}, res: { setHeader() {} },
      params: { dealId: registration.transaction_id }, query, env: { NODE_ENV: 'development' } },
    { runtimeProvider: () => runtime, searchRuntimeProvider: () => searchRuntime, authenticate: () => true });
    assert.equal(response.props.registeredCombinedUnavailable, null, view);
    assert(view === 'search' ? response.props.registeredCombinedSearch
      : response.props.registeredCombinedReading.view === view);
  }
  assert(f.search.background_passages.some(row => row.text.includes('The parties discussed alternatives.')));
  assert(!f.search.records.some(row => JSON.stringify(row).includes(held.record_ref.record_id)));
  assert.equal(f.f.provider.callCount, calls);
  assert.equal(result.provider_calls, 0);
});
