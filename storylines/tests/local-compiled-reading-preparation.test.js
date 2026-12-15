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
async function fixture(t, fresh = false) {
  const quote = 'On May 7, 2021, the Board met to discuss the process.';
  const extractionProfile = fresh
    ? require('../lib/storylines/phase2-dedicated-meeting-owner-profile').DEDICATED_MEETING_OWNER_PROCESS_PROFILE
    : require('../lib/storylines/phase2-disclosure-profile').DISCLOSURE_PROCESS_PROFILE;
  const sourceAuditProfile = fresh
    ? require('../lib/server/ordinary-analysis-profile-resolver').DEVELOPMENT_SIXTEEN_SOURCE_AUDIT_PROFILE
    : require('../lib/storylines/phase1c-candidate-source-audit').PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE;
  const f = await createOrdinaryAnalysisResultFixture(t, { sourceText: quote, extractionProfile, sourceAuditProfile,
    ...(fresh ? { extractionPromptVersion: '1.5.0', assessmentPartition: 'DEVELOPMENT',
      roleSourceSelection: true, roleSourceSelectionVersion: 'ordinary-role-source-selection/2',
      candidateProofProcessing: { version: 'reported-occurrence-candidate-disposition/1', mode: 'DEVELOPMENT' } } : {}),
    extractionCandidateFactory: request => request.source_unit.text.includes(quote) ? [{
      concept_id: 'meeting.occurrence', quotation: quote,
      value: { meeting_date: 'May 7, 2021', meeting_label: 'Board meeting' },
      field_evidence: { meeting_date: { origin: 'CURRENT_EVIDENCE', evidence_span_ids: [] },
        meeting_label: { origin: 'CURRENT_EVIDENCE', evidence_span_ids: [] } }
    }] : [],
    sourceAuditFindingFactory: finding => ({ ...finding, concept_fit: {
      ...finding.concept_fit, state: 'SUPPORTED', reason: 'Synthetic integration fixture, not a real source acceptance.'
    } }) });
  const work = fs.mkdtempSync(path.join(root, '.extract-runs/local-compiled-test-'));
  t.after(() => fs.rmSync(work, { recursive: true, force: true }));
  const directory = path.join(work, 'package');
  await require('../lib/server/ordinary-analysis-result-package').prepareOrdinaryAnalysisResultPackage({
    job: f.job, sourceDirectory: f.sourceDirectory, outputDirectory: directory, extractionProfile, sourceAuditProfile });
  const store = require('../lib/storylines/phase1a-store').createFilePhase1AStore({
    directory: path.join(directory, 'analysis'), readOnly: true });
  const snapshot = store.getSnapshot(f.job.outcome.analysis_snapshot_id);
  if (!fresh) save(path.join(directory, 'analysis/registered-snapshot.json'), snapshot);
  const scope = { analysis_run_id: f.job.outcome.analysis_run_id }, reviewStore = { readByStorylineReleaseId: async () => null };
  const reader = require('../lib/server/storyline-read-scope').createSavedStorylineReadScopeReader({ directory, reviewStore });
  const source_account = require('../lib/client/ordinary-chronological-account')
    .projectOrdinaryChronologicalAccount(await reader.read(scope));
  const fact_account = await require('../lib/server/saved-combined-fact-account')
    .readSavedCombinedFactAccount({ directory, read_scope: scope, reviewStore });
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
  const search = require('../lib/server/combined-search').createCombinedSearchIndex({
    ...finalBasis, background_source: { snapshot, canonical_bytes: loaded.readCanonicalBytes() } });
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
  return { f, config, work, files };
}

test('generic command compiles genuine synthetic prepared reading and cold reopens without provider calls', async t => {
  const { f, config, work, files } = await fixture(t), calls = f.provider.callCount;
  const pins = files.map(file => sha(fs.readFileSync(file)));
  const result = await prepareLocalCompiledReading(config);
  assert.equal(result.counts.events, 1); assert(result.counts.sources > 0);
  assert(result.counts.searchable_records > 0); assert.equal(result.provider_calls, 0);
  assert.notEqual(result.cold_reopen.process_id, process.pid);
  assert.equal(result.registration_changes, false); assert.equal(result.publication, false);
  assert.equal(f.provider.callCount, calls);
  assert.deepEqual(files.map(file => sha(fs.readFileSync(file))), pins);
  await assert.rejects(prepareLocalCompiledReading(config), /OUTPUT_EXISTS/);
  const cliConfig = path.join(work, 'command.json');
  save(cliConfig, { ...config, outputDirectory: relative(path.join(work, 'compiled-cli')) });
  const cli = spawnSync(process.execPath, ['scripts/experiments/prepare-local-compiled-reading.cjs', cliConfig], { cwd: root, encoding: 'utf8' });
  assert.equal(cli.status, 0, cli.stderr);
  assert.equal(JSON.parse(cli.stdout).counts.events, 1);
});

test('fresh 2.14 package proof compiles and cold reopens, missing or mismatched proof refuses', async t => {
  const { config } = await fixture(t, true);
  for (const change of [
    x => { x.reportedOccurrenceAnalysis.run.sha256 = '0'.repeat(64); },
    x => { x.inputFiles = x.inputFiles.filter(pin => pin.path !== x.reportedOccurrenceAnalysis.model_runs.path); },
    x => { delete x.reportedOccurrenceAnalysis.model_runs; },
    x => { delete x.reportedOccurrenceAnalysis; }
  ]) {
    const changed = structuredClone(config); change(changed);
    await assert.rejects(prepareLocalCompiledReading(changed));
    assert.equal(fs.existsSync(path.join(root, config.outputDirectory)), false);
  }
  const runPath = path.join(root, config.reportedOccurrenceAnalysis.run.path), originalRun = fs.readFileSync(runPath);
  const alteredRun = JSON.parse(originalRun); alteredRun.status = 'failed';
  fs.writeFileSync(runPath, JSON.stringify(alteredRun));
  const repinned = structuredClone(config), changedHash = sha(fs.readFileSync(runPath));
  repinned.reportedOccurrenceAnalysis.run.sha256 = changedHash;
  repinned.inputFiles.find(pin => pin.path === repinned.reportedOccurrenceAnalysis.run.path).sha256 = changedHash;
  await assert.rejects(prepareLocalCompiledReading(repinned));
  assert.equal(fs.existsSync(path.join(root, config.outputDirectory)), false);
  fs.writeFileSync(runPath, originalRun);
  const result = await prepareLocalCompiledReading(config);
  assert.equal(result.counts.events, 1);
  assert.equal(result.cold_reopen.event_count, 1);
  assert.equal(result.provider_calls, 0);
  for (const descriptor of Object.values(config.reportedOccurrenceAnalysis))
    assert(result.input_files.some(pin => pin.path === descriptor.path && pin.sha256 === descriptor.sha256));
});

test('compiler preparation refuses stale hashes, foreign search, unsafe paths and symlinks', async t => {
  const { config, work } = await fixture(t);
  for (const mutate of [
    x => { x.readingRevision = 'a'.repeat(64); },
    x => { x.inputFiles[0].sha256 = 'a'.repeat(64); },
    x => { x.outputDirectory = x.sourceDirectory; },
    x => { x.snapshotFile = '.extract-runs/../foreign.json'; },
    x => { x.inputFiles.push({ path: '.extract-runs/secret.json', sha256: 'a'.repeat(64) }); },
    x => { x.inputFiles.pop(); }
  ]) { const changed = structuredClone(config); mutate(changed); await assert.rejects(prepareLocalCompiledReading(changed)); }
  const searchPath = path.join(root, config.searchFile), original = fs.readFileSync(searchPath);
  const changed = JSON.parse(original); changed.fact_account_id = contentId('combined-fact-account', 'foreign');
  fs.writeFileSync(searchPath, JSON.stringify(changed));
  const repinned = structuredClone(config);
  repinned.inputFiles.find(row => row.path === config.searchFile).sha256 = sha(fs.readFileSync(searchPath));
  await assert.rejects(prepareLocalCompiledReading(repinned), /SEARCH_BINDING_MISMATCH/);
  fs.writeFileSync(searchPath, original);
  const linkedParent = path.join(work, 'linked-parent');
  fs.symlinkSync(work, linkedParent);
  const linked = structuredClone(config);
  linked.previewDirectory = relative(path.join(linkedParent, 'preview'));
  linked.registrationFile = linked.previewDirectory + '/registration.json';
  linked.outputDirectory = relative(path.join(linkedParent, 'compiled'));
  linked.inputFiles = linked.inputFiles.map(pin => pin.path.startsWith(config.previewDirectory + '/')
    ? { ...pin, path: pin.path.replace(config.previewDirectory, linked.previewDirectory) } : pin);
  await assert.rejects(prepareLocalCompiledReading(linked), /SYMLINK/);
  const preserved = path.join(work, 'retained-search.json'); fs.renameSync(searchPath, preserved); fs.symlinkSync(preserved, searchPath);
  await assert.rejects(prepareLocalCompiledReading(config), /SYMLINK_REFUSED/);
  assert.equal(fs.existsSync(path.join(root, config.outputDirectory)), false);
});

test('resealed held or foreign selected facts cannot compile against the bound reading', async t => {
  const { config } = await fixture(t);
  const basisFile = config.previewDirectory + '/' + config.readingRevision + '.basis.json';
  const full = path.join(root, basisFile), original = fs.readFileSync(full);
  for (const mutate of [
    basis => { basis.fact_account.records[0].checks.model.state = 'UNRESOLVED'; },
    basis => { basis.event_account.events[0].anchor.record_ref.record_id = contentId('candidate', 'foreign'); }
  ]) {
    const basis = JSON.parse(original); mutate(basis);
    const { account_id, ...factBody } = basis.fact_account;
    basis.fact_account.account_id = contentId('combined-fact-account', factBody);
    fs.writeFileSync(full, JSON.stringify(basis));
    const repinned = structuredClone(config);
    repinned.inputFiles.find(pin => pin.path === basisFile).sha256 = sha(fs.readFileSync(full));
    await assert.rejects(prepareLocalCompiledReading(repinned), /COMBINED_SEARCH_|COMBINED_REFERENCE_/);
    assert.equal(fs.existsSync(path.join(root, config.outputDirectory)), false);
  }
  fs.writeFileSync(full, original);
});
