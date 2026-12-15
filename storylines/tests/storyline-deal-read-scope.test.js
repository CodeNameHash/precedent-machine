'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
require.extensions['.css'] = module => { module.exports = new Proxy({}, {
  get: (_target, key) => String(key)
}); };
const { resolveSaleProcessReadScopePage }
  = require('../lib/server/sale-process-read-scope-page');
const { ScopedSaleProcessView, appendVerifiedDraftPage, scopedSaleProcessViewKey, scopedViewHref,
  scopedOccurrenceHref, preserveDocumentReturnAnchor, preserveSubviewReturnAnchor,
  pushScopedOccurrence }
  = require('../components/storylines/ScopedSaleProcessView');
const { startOrdinaryAnalysisDraftAssembly }
  = require('../lib/client/ordinary-analysis-draft-pages');
const { saleProcessHref } = require('../components/storylines/OrdinaryDraftView');
const { selectOrdinaryAnalysisDraftPage }
  = require('../lib/server/ordinary-analysis-draft-pages');
const { projectOrdinaryChronologicalAccount }
  = require('../lib/client/ordinary-chronological-account');
const { selectOrdinaryChronologicalAccountPage }
  = require('../lib/server/ordinary-chronological-account-pages');
const { createOrdinaryAnalysisJob } = require('../lib/storylines/ordinary-analysis-job');

const releaseId = `storyline-release:${'b'.repeat(64)}`;
const runId = `analysis-run:${'c'.repeat(64)}`;
const snapshotId = `analysis-snapshot:${'d'.repeat(64)}`;
const evidenceId = `evidence-span:${'e'.repeat(64)}`;
const occurrenceId = `occurrence:${'6'.repeat(64)}`;
const transactionId = 'transaction:metsera';
const selectionKey = 'metsera-saved-background';
const selectionLabel = 'Metsera saved complete Background run';
const binding = { host_id: 'ben-mac-studio',
  source_bundle_id: `local-source-bundle:${'8'.repeat(64)}`,
  extraction_profile_identity: { profile_id: 'storylines-process-extraction', version: '2.1.0',
    contract_version: 'storylines-process-extraction/2.1.0', digest: '9'.repeat(64) },
  source_audit_profile_identity: { profile_id: 'storylines-candidate-source-audit', version: '2.1.0',
    contract_version: 'storylines-candidate-source-audit/2.1.0', digest: 'a'.repeat(64) },
  runner_version: 'storylines-local-analysis-runner/1.0.0',
  provider_settings_digest: 'b'.repeat(64), assessment_partition: 'DEVELOPMENT' };
const queuedJob = createOrdinaryAnalysisJob({ request: { selection_key: selectionKey,
  request_nonce: '11111111-1111-4111-8111-111111111111' },
catalogue: { resolve: () => binding }, clock: () => '2026-09-10T20:25:06.153Z' });
const jobId = queuedJob.ordinary_analysis_job_id;
const env = { VERCEL_ENV: 'preview', STORYLINES_REVIEWER_CREDENTIALS_JSON: JSON.stringify([{
  login: 'reviewer', reviewer_id: 'reviewer:one', secret: 'a-secure-reviewer-secret-1234' }]),
STORYLINES_ANALYSIS_SELECTIONS_JSON: JSON.stringify([
  { selection_key: selectionKey, label: selectionLabel, binding }]) };

function request(authorised = true) {
  return { headers: authorised ? { authorization: `Basic ${Buffer.from(
    'reviewer:a-secure-reviewer-secret-1234').toString('base64')}` } : {}, socket: {} };
}

function response() {
  return { statusCode: 200, headers: {}, setHeader(key, value) { this.headers[key] = value; } };
}

function view(release = false) {
  return { schema: 'storylines-read-scope/1.0.0',
    read_scope: release ? { storyline_release_id: releaseId } : { analysis_run_id: runId },
    scope_kind: release ? 'STORYLINE_RELEASE' : 'ANALYSIS_RUN', transaction_id: transactionId,
    analysis_snapshot_id: snapshotId, status: 'ready',
    release: release ? { analysis_snapshot_id: snapshotId, parent_release_id: null,
      published_at: '2026-09-08T12:00:00.000Z', published_by: 'reviewer:one',
      release_state: 'REVIEWED', reviewed_snapshot_id: `reviewed-snapshot:${'f'.repeat(64)}`,
      storyline_release_id: releaseId, transaction_id: transactionId } : null,
    facts: release ? [{ candidate_id: `candidate:${'2'.repeat(64)}`,
      revision_id: `revision:${'1'.repeat(64)}`, concept_id: 'bid.proposal',
      occurrence_id: occurrenceId,
      value: { bidder: 'Pfizer', target: 'Metsera', proposal_date: '2025-09-21',
        consideration: '$47.50 cash' }, evidence_span_ids: [evidenceId] }] : [],
    proposals: release ? [] : [{ candidate_id: `candidate:${'2'.repeat(64)}`, concept_id: 'bid.proposal',
      value: { bidder: 'Pfizer', target: 'Metsera', proposal_date: '2025-09-21',
        consideration: '$47.50 cash' }, review_state: 'PROPOSED', disposition: 'review_queue',
      evidence_span_ids: [evidenceId], revisions: [{ revision_id: `revision:${'7'.repeat(64)}`,
        candidate_id: `candidate:${'2'.repeat(64)}`,
        occurrence_id: occurrenceId,
        proposed_value: { bidder: 'Pfizer', target: 'Metsera', proposal_date: '2025-09-21',
          consideration: '$47.50 cash' }, review_state: 'PROPOSED', disposition: 'review_queue',
        evidence_span_id: evidenceId }] }],
    execution_coverage: { status: release ? 'PARTIAL' : 'COMPLETE',
      processed_source_unit_ids: [`source-unit:${'3'.repeat(64)}`],
      failed_source_unit_ids: [], source_gaps: [] },
    trust: release ? { confirmed_coverage: [{ coverage_state: 'PARTIAL' }], excluded_items: [] }
      : { legal_meaning_state: 'PROPOSED' }, evidence_span_ids: [evidenceId] };
}

function loaded(scopeView) {
  return { state: 'READY', ordinary_analysis_job_id: jobId,
    analysis_run_id: runId, analysis_snapshot_id: snapshotId, result: scopeView };
}
function readyJob() {
  return { ...structuredClone(queuedJob),
    status: 'READY', version: 3, updated_at: '2026-09-10T20:48:00.000Z',
    outcome: { analysis_run_id: runId, analysis_snapshot_id: snapshotId,
      candidate_source_audit_id: `candidate-source-audit:${'4'.repeat(64)}`,
      completed_source_units: 229, total_source_units: 229 } };
}
function draftPage(scopeView = view()) {
  return selectOrdinaryAnalysisDraftPage({ status: 'ready', ordinary_analysis_job_id: jobId,
    analysis_run_id: runId, analysis_snapshot_id: snapshotId, result: scopeView });
}
function accountPage(scopeView = view()) {
  return selectOrdinaryChronologicalAccountPage(projectOrdinaryChronologicalAccount(scopeView));
}

test('Background timeline starts with an honest loading shell and retains the original comment account', async () => {
  const pageSource = fs.readFileSync(path.join(__dirname, '../../pages/storylines/deals/[dealId].js'), 'utf8');
  assert.match(pageSource, /initialReadingPage=\{scopedSaleProcess\.initialReadingPage \|\| null\}/);
  const initialAccountPage = accountPage();
  const providers = { jobStoreProvider: async () => ({ readJob: async () => readyJob() }),
    servingRuntimeProvider: async () => ({
      readReadingView: async () => { throw new Error('UNUSED_FULL_READING_MUST_NOT_BE_LOADED'); },
      readChronologicalAccountPage: async () => loaded(initialAccountPage) }) };
  const result = await resolveSaleProcessReadScopePage({ req: request(), res: response(),
    params: { dealId: transactionId }, query: { dealId: transactionId, job_id: jobId }, env }, providers);
  assert.equal(result.props.scopedSaleProcess.initialAccountPage.ordinary_chronological_account_id,
    initialAccountPage.ordinary_chronological_account_id);
  assert.equal(result.props.scopedSaleProcess.initialReadingPage, undefined);
  const html = renderToStaticMarkup(React.createElement(ScopedSaleProcessView,
    result.props.scopedSaleProcess));
  assert.match(html, /data-testid="grouped-deal-account"/);
  assert.match(html, /Filter all events/);
  assert.match(html, /Loading Background events/);
  assert.match(html, /Checking which saved events belong to the Background section/);
  assert.doesNotMatch(html, /Consideration: \$47\.50 cash/);
  assert.doesNotMatch(html, /All saved sections/);
  initialAccountPage.analysis_snapshot_id = `analysis-snapshot:${'f'.repeat(64)}`;
  const denied = response();
  await resolveSaleProcessReadScopePage({ req: request(), res: denied,
    params: { dealId: transactionId }, query: { dealId: transactionId, job_id: jobId }, env }, providers);
  assert.equal(denied.statusCode, 503);
});

test('Preview resolves one exact saved scope before any legacy deal read', async () => {
  const pageSource = fs.readFileSync(path.join(__dirname, '../../pages/storylines/deals/[dealId].js'), 'utf8');
  assert.ok(pageSource.indexOf('resolveSaleProcessReadScopePage(context)')
    < pageSource.indexOf('loadMergerBrief(params.dealId)'));
  const calls = [];
  const page = accountPage();
  const result = await resolveSaleProcessReadScopePage({ req: request(), res: response(),
    params: { dealId: transactionId }, query: { dealId: transactionId, job_id: jobId }, env }, {
    jobStoreProvider: async () => ({ async readJob(id) {
      calls.push(['job', id]); return readyJob();
    } }),
    servingRuntimeProvider: async () => ({ async readChronologicalAccountPage(input) {
      calls.push(['account', input]); return { state: 'READY', ordinary_analysis_job_id: jobId,
        analysis_run_id: runId, analysis_snapshot_id: snapshotId, result: page };
    } }) });
  assert.deepEqual(calls.sort((left, right) => left[0].localeCompare(right[0])),
    [['account', { job_id: jobId }], ['job', jobId]]);
  assert.deepEqual(result.props.scopedSaleProcess, { jobId,
    displayMetadata: { sourceSelectionKey: selectionKey, title: selectionLabel },
    storylineReleaseId: null, initialView: 'account',
    initialAccountPage: page });
  assert.deepEqual(result.props.scopedRecovery,
    { jobId, storylineReleaseId: null, view: null });
  assert.equal(result.props.scopedUnavailable, null);
});

test('a dynamically admitted selection without a configured label keeps the verified account usable', async () => {
  let accountReads = 0;
  let jobReads = 0;
  const dynamicEnv = { ...env, STORYLINES_ANALYSIS_SELECTIONS_JSON: JSON.stringify([{
    selection_key: 'other-configured-source', label: 'Other configured source', binding }]) };
  const page = accountPage();
  const result = await resolveSaleProcessReadScopePage({ req: request(), res: response(),
    params: { dealId: transactionId }, query: { dealId: transactionId, job_id: jobId },
    env: dynamicEnv }, {
    jobStoreProvider: async () => ({ async readJob(id) {
      jobReads += 1; assert.equal(id, jobId); return readyJob();
    } }),
    servingRuntimeProvider: async () => ({ async readChronologicalAccountPage(input) {
      accountReads += 1; assert.deepEqual(input, { job_id: jobId });
      return { state: 'READY', ordinary_analysis_job_id: jobId,
        analysis_run_id: runId, analysis_snapshot_id: snapshotId, result: page };
    } }) });
  assert.equal(accountReads, 1);
  assert.equal(jobReads, 1);
  assert.deepEqual(result.props.scopedSaleProcess,
    { jobId, displayMetadata: null, storylineReleaseId: null,
      initialView: 'account', initialAccountPage: page });
});

test('a reviewed saved scope uses its exact trusted catalogue title without inferring metadata', async () => {
  const dynamicEnv = { ...env, STORYLINES_ANALYSIS_SELECTIONS_JSON: JSON.stringify([{
    selection_key: 'other-configured-source', label: 'Other configured source', binding }]) };
  const trustedScope = { scope_key: 'secureworks-sophos-reviewed',
    label: 'SecureWorks / Sophos, reviewed', lane: 'REVIEWED',
    transaction_id: transactionId, ordinary_analysis_job_id: jobId,
    selection_key: selectionKey, source_bundle_id: binding.source_bundle_id,
    analysis_run_id: runId, analysis_snapshot_id: snapshotId,
    candidate_source_audit_id: `candidate-source-audit:${'4'.repeat(64)}`,
    storyline_release_id: releaseId };
  const result = await resolveSaleProcessReadScopePage({ req: request(), res: response(),
    params: { dealId: transactionId }, query: { dealId: transactionId, job_id: jobId,
      storyline_release_id: releaseId }, env: dynamicEnv }, {
    displayCatalogue: [trustedScope],
    jobStoreProvider: async () => ({ async readJob() { return readyJob(); } }),
    runtimeProvider: async () => ({ async read() { return loaded(view(true)); } }) });
  assert.deepEqual(result.props.scopedSaleProcess.displayMetadata,
    { sourceSelectionKey: selectionKey, title: trustedScope.label });

  const rebound = { ...trustedScope, source_bundle_id: `local-source-bundle:${'f'.repeat(64)}` };
  const deniedResponse = response();
  const denied = await resolveSaleProcessReadScopePage({ req: request(), res: deniedResponse,
    params: { dealId: transactionId }, query: { dealId: transactionId, job_id: jobId,
      storyline_release_id: releaseId }, env: dynamicEnv }, {
    displayCatalogue: [rebound],
    jobStoreProvider: async () => ({ async readJob() { return readyJob(); } }),
    runtimeProvider: async () => ({ async read() { return loaded(view(true)); } }) });
  assert.equal(deniedResponse.statusCode, 503);
  assert.equal(denied.props.scopedSaleProcess, null);
});

test('the exact saved deal title takes priority over a technical selection label', async () => {
  const trusted = { scope_key: 'metsera-pfizer-draft', label: 'Metsera / Pfizer, saved draft',
    lane: 'DRAFT', transaction_id: transactionId, ordinary_analysis_job_id: jobId,
    selection_key: selectionKey, source_bundle_id: binding.source_bundle_id,
    analysis_run_id: runId, analysis_snapshot_id: snapshotId,
    candidate_source_audit_id: readyJob().outcome.candidate_source_audit_id,
    storyline_release_id: null };
  const result = await resolveSaleProcessReadScopePage({ req: request(), res: response(),
    params: { dealId: transactionId }, query: { dealId: transactionId, job_id: jobId }, env }, {
    displayCatalogue: [trusted], jobStoreProvider: async () => ({ readJob: async () => readyJob() }),
    servingRuntimeProvider: async () => ({ readChronologicalAccountPage: async () => loaded(accountPage()) }) });
  assert.equal(result.props.scopedSaleProcess.displayMetadata.title, 'Metsera / Pfizer');
  assert.equal(result.props.scopedSaleProcess.initialAccountPage.ordinary_chronological_account_id,
    accountPage().ordinary_chronological_account_id);
  const html = renderToStaticMarkup(React.createElement(ScopedSaleProcessView,
    result.props.scopedSaleProcess));
  assert.match(html, /<p class="product">Metsera \/ Pfizer<\/p>/);
  assert.doesNotMatch(html, />Corpus</);
  const reviewed = await resolveSaleProcessReadScopePage({ req: request(), res: response(),
    params: { dealId: transactionId }, query: { dealId: transactionId, job_id: jobId,
      storyline_release_id: releaseId }, env }, {
    displayCatalogue: [trusted], jobStoreProvider: async () => ({ readJob: async () => readyJob() }),
    runtimeProvider: async () => ({ read: async () => loaded(view(true)) }) });
  assert.equal(reviewed.props.scopedSaleProcess.storylineReleaseId, releaseId);
});

test('display metadata refuses a wrong job, run, snapshot or rebound configured source', async () => {
  const otherQueued = createOrdinaryAnalysisJob({ request: { selection_key: selectionKey,
    request_nonce: '22222222-2222-4222-8222-222222222222' },
  catalogue: { resolve: () => binding }, clock: () => '2026-09-10T20:25:06.153Z' });
  const otherJob = { ...structuredClone(readyJob()),
    ordinary_analysis_job_id: otherQueued.ordinary_analysis_job_id,
    request: structuredClone(otherQueued.request) };
  const wrongRun = structuredClone(readyJob());
  wrongRun.outcome.analysis_run_id = `analysis-run:${'8'.repeat(64)}`;
  const wrongSnapshot = structuredClone(readyJob());
  wrongSnapshot.outcome.analysis_snapshot_id = `analysis-snapshot:${'9'.repeat(64)}`;
  const reboundBinding = { ...binding, provider_settings_digest: 'c'.repeat(64) };
  const reboundEnv = { ...env, STORYLINES_ANALYSIS_SELECTIONS_JSON: JSON.stringify([
    { selection_key: selectionKey, label: selectionLabel, binding: reboundBinding }]) };
  for (const [storedJob, selectedEnv] of [[otherJob, env], [wrongRun, env],
    [wrongSnapshot, env], [readyJob(), reboundEnv]]) {
    const res = response();
    const result = await resolveSaleProcessReadScopePage({ req: request(), res,
      params: { dealId: transactionId }, query: { dealId: transactionId, job_id: jobId },
      env: selectedEnv }, {
      jobStoreProvider: async () => ({ async readJob() { return storedJob; } }),
      servingRuntimeProvider: async () => ({ async readChronologicalAccountPage() {
        return { state: 'READY', ordinary_analysis_job_id: jobId,
          analysis_run_id: runId, analysis_snapshot_id: snapshotId, result: accountPage() };
      } }) });
    assert.equal(res.statusCode, 503);
    assert.deepEqual(result.props, { scopedSaleProcess: null,
      scopedUnavailable: 'The saved Sale Process view could not be verified.',
      scopedRecovery: { jobId, storylineReleaseId: null, view: null } });
  }
});

test('reviewed scope stays bound to the same saved job and transaction', async () => {
  const calls = [];
  const result = await resolveSaleProcessReadScopePage({ req: request(), res: response(),
    params: { dealId: transactionId },
    query: { dealId: transactionId, job_id: jobId, storyline_release_id: releaseId }, env }, {
    jobStoreProvider: async () => ({ async readJob() { return readyJob(); } }),
    runtimeProvider: async () => ({ async read(input) { calls.push(input); return loaded(view(true)); } }) });
  assert.deepEqual(calls, [{ job_id: jobId, storyline_release_id: releaseId }]);
  assert.equal(result.props.scopedSaleProcess.scopeView.scope_kind, 'STORYLINE_RELEASE');
  assert.equal(result.props.scopedSaleProcess.storylineReleaseId, releaseId);
  assert.equal(result.props.scopedSaleProcess.initialView, 'account');
  assert.equal(result.props.scopedSaleProcess.scopeView.proposals.length, 0);
  assert.equal(result.props.scopedSaleProcess.initialReadingPage.groups.length, 1);
  assert.equal(result.props.scopedSaleProcess.initialReadingPage.ordinary_chronological_account_id,
    result.props.scopedSaleProcess.initialAccountPage.ordinary_chronological_account_id);
  assert.equal(result.props.scopedSaleProcess.scopeView.facts.length, 1);
  assert.equal(result.props.scopedSaleProcess.initialAccountPage.scope_kind, 'STORYLINE_RELEASE');
  assert.deepEqual(result.props.scopedSaleProcess.initialAccountPage.read_scope,
    { storyline_release_id: releaseId });
});

test('a reviewed release without event occurrences keeps its existing Overview primary', async () => {
  const negativeOnly = view(true);
  negativeOnly.facts = [];
  negativeOnly.evidence_span_ids = [];
  const result = await resolveSaleProcessReadScopePage({ req: request(), res: response(),
    params: { dealId: transactionId },
    query: { dealId: transactionId, job_id: jobId, storyline_release_id: releaseId }, env }, {
    jobStoreProvider: async () => ({ async readJob() { return readyJob(); } }),
    runtimeProvider: async () => ({ async read() { return loaded(negativeOnly); } }) });
  assert.equal(result.props.scopedSaleProcess.scopeView.scope_kind, 'STORYLINE_RELEASE');
  assert.equal(result.props.scopedSaleProcess.initialAccountPage, null);
});

test('historical saved job uses the existing verified fallback and still returns one bounded page', async () => {
  const calls = [];
  const result = await resolveSaleProcessReadScopePage({ req: request(), res: response(),
    params: { dealId: transactionId }, query: { dealId: transactionId, job_id: jobId }, env }, {
    jobStoreProvider: async () => ({ async readJob() { return readyJob(); } }),
    servingRuntimeProvider: async () => ({ async readChronologicalAccountPage(input) {
      calls.push(['serving', input]);
      return { state: 'HISTORICAL_NO_ATTACHMENT', ordinary_analysis_job_id: jobId };
    } }),
    runtimeProvider: async () => ({ async read(input) {
      calls.push(['historical', input]); return loaded(view());
    } })
  });
  assert.deepEqual(calls, [['serving', { job_id: jobId }], ['historical', { job_id: jobId }]]);
  assert.equal(result.props.scopedSaleProcess.initialAccountPage.occurrences.length, 1);
  assert.equal(result.props.scopedSaleProcess.initialAccountPage.start_ordinal, 0);
  assert.ok(Buffer.byteLength(JSON.stringify(
    result.props.scopedSaleProcess.initialAccountPage), 'utf8') <= 250000);
});

test('production, wrong deal, unknown query and unauthorised requests do not expose a saved scope', async () => {
  let calls = 0;
  const runtimeProvider = async () => ({ async read() { calls += 1; return loaded(view(true)); } });
  const servingRuntimeProvider = async () => ({ async readChronologicalAccountPage() {
    calls += 1; const page = accountPage(); return { state: 'READY', ordinary_analysis_job_id: jobId,
      analysis_run_id: runId, analysis_snapshot_id: snapshotId, result: page };
  } });
  assert.deepEqual(await resolveSaleProcessReadScopePage({ req: request(), res: response(),
    params: { dealId: transactionId }, query: { dealId: transactionId, job_id: jobId },
    env: { ...env, VERCEL_ENV: 'production', NODE_ENV: 'development' } },
  { runtimeProvider, servingRuntimeProvider }), { notFound: true });
  assert.deepEqual(await resolveSaleProcessReadScopePage({ req: request(), res: response(),
    params: { dealId: 'transaction:other' }, query: { dealId: 'transaction:other', job_id: jobId }, env },
  { runtimeProvider, servingRuntimeProvider }), { notFound: true });
  assert.deepEqual(await resolveSaleProcessReadScopePage({ req: request(), res: response(),
    params: { dealId: transactionId }, query: { dealId: transactionId, job_id: jobId, extra: 'x' }, env },
  { runtimeProvider, servingRuntimeProvider }), { notFound: true });
  const deniedResponse = response();
  const denied = await resolveSaleProcessReadScopePage({ req: request(false), res: deniedResponse,
    params: { dealId: transactionId }, query: { dealId: transactionId, job_id: jobId }, env },
  { runtimeProvider, servingRuntimeProvider });
  assert.equal(deniedResponse.statusCode, 401);
  assert.match(denied.props.scopedUnavailable, /Sign in/);
  assert.equal(calls, 1);
  assert.deepEqual(await resolveSaleProcessReadScopePage({ req: request(), res: response(),
    params: { dealId: transactionId }, query: { dealId: transactionId,
      storyline_release_id: releaseId }, env }, { runtimeProvider, servingRuntimeProvider }),
  { notFound: true });
});

test('bookmarked Board filters are bounded and available only to the meetings view', async () => {
  let reads = 0;
  const providers = {
    jobStoreProvider: async () => ({ async readJob() { return readyJob(); } }),
    servingRuntimeProvider: async () => ({ async readChronologicalAccountPage() {
      reads += 1; return { state: 'READY', ordinary_analysis_job_id: jobId,
        analysis_run_id: runId, analysis_snapshot_id: snapshotId, result: accountPage() };
    } })
  };
  const filtered = await resolveSaleProcessReadScopePage({ req: request(), res: response(),
    params: { dealId: transactionId }, query: { dealId: transactionId, job_id: jobId,
      view: 'meetings', meeting_query: 'clinical risk',
      meeting_topic: 'Clinical trial-related risk' }, env }, providers);
  assert.deepEqual(filtered.props.scopedSaleProcess.initialBoardMeetingFilters,
    { query: 'clinical risk', topic: 'Clinical trial-related risk' });
  assert.equal(reads, 1);
  for (const query of [
    { dealId: transactionId, job_id: jobId, view: 'documents', meeting_query: 'clinical' },
    { dealId: transactionId, job_id: jobId, view: 'meetings', meeting_query: ['a', 'b'] },
    { dealId: transactionId, job_id: jobId, view: 'meetings', meeting_query: 'x'.repeat(201) },
    { dealId: transactionId, job_id: jobId, view: 'meetings', meeting_topic: 'x'.repeat(513) }
  ]) assert.deepEqual(await resolveSaleProcessReadScopePage({ req: request(), res: response(),
    params: { dealId: transactionId }, query, env }, providers), { notFound: true });
  assert.equal(reads, 1);
});

test('saved draft account is primary while release and draft inspection remain available', () => {
  const draftHtml = renderToStaticMarkup(React.createElement(ScopedSaleProcessView,
    { jobId, initialAccountPage: accountPage() }));
  assert.match(draftHtml, /data-testid="sale-process-shell"/);
  assert.match(draftHtml, /aria-label="Storyline deal record"/);
  assert.match(draftHtml, /aria-label="Deal navigation"/);
  assert.match(draftHtml, />Saved deal</);
  assert.match(draftHtml, /href="\/storylines\/deals">All deals</);
  assert.match(draftHtml, /href="\/storylines\/search">Search</);
  assert.match(draftHtml, /aria-current="page">Timeline</);
  for (const [label, viewName] of [['Proposal history', 'proposals'], ['Board meetings', 'meetings'], ['Documents', 'documents'],
    ['Advisers', 'advisers']]) {
    assert.match(draftHtml, new RegExp(`view=${viewName}[^>]*>${label}<`));
  }
  assert.match(draftHtml, />Inspection</);
  assert.equal((draftHtml.match(/<main\b/g) || []).length, 1);
  assert.doesNotMatch(draftHtml, />Overview</);
  assert.doesNotMatch(draftHtml, />Deal terms</);
  assert.doesNotMatch(draftHtml, /Metsera, Inc\. \/ Pfizer Inc\./);
  assert.match(draftHtml, /Deal account/);
  assert.match(draftHtml, /Loading Background events/);
  assert.doesNotMatch(draftHtml, /Pfizer made a proposal/);
  assert.match(draftHtml, /Open saved analysis/);
  assert.match(draftHtml, new RegExp(`/storylines/admin/storyline-analysis\\?job_id=${encodeURIComponent(jobId)}`));
  assert.match(draftHtml, /Source and review status/);
  assert.match(draftHtml, /This draft has not been verified\. Flagged items need review\./);
  assert.doesNotMatch(draftHtml, /This saved account contains accepted facts/);
  assert.doesNotMatch(draftHtml, /Immutable reviewed release/);
  const releaseHtml = renderToStaticMarkup(React.createElement(ScopedSaleProcessView,
    { jobId, scopeView: view(true), storylineReleaseId: releaseId,
      initialAccountPage: accountPage(view(true)) }));
  assert.match(releaseHtml, />Overview</);
  assert.match(releaseHtml, />Inspection</);
  assert.match(releaseHtml, /aria-current="page">Timeline</);
  assert.match(releaseHtml, /This saved account contains accepted facts\./);
  assert.doesNotMatch(releaseHtml, /This draft has not been verified/);
  assert.match(releaseHtml, /Loading Background events/);
  assert.match(releaseHtml, new RegExp(`/storylines/admin/storyline-analysis\\?job_id=${
    encodeURIComponent(jobId)}&amp;storyline_release_id=${encodeURIComponent(releaseId)}`));
  assert.match(releaseHtml, /Open reviewed analysis/);
  assert.doesNotMatch(releaseHtml, /Pfizer made a proposal/);
  assert.doesNotMatch(releaseHtml, /These are not reviewed facts/);
});

test('Sale Process Inspection does not let a linked record bypass the Background boundary', () => {
  const draft = view();
  const bidId = `candidate:${'4'.repeat(64)}`;
  const jumpId = `candidate:${'5'.repeat(64)}`;
  const bidRevisionId = `revision:${'6'.repeat(64)}`;
  const jumpRevisionId = `revision:${'7'.repeat(64)}`;
  draft.proposals = [{ candidate_id: bidId, concept_id: 'bid.proposal',
    value: { bidder: 'Novo Nordisk', consideration: '$86.20 per share' },
    review_state: 'PROPOSED', disposition: 'resolved', evidence_span_ids: [evidenceId],
    revisions: [{ revision_id: bidRevisionId, candidate_id: bidId,
      proposed_value: { bidder: 'Novo Nordisk', consideration: '$86.20 per share' },
      evidence_span_id: evidenceId, review_state: 'PROPOSED', disposition: 'resolved' }] },
  { candidate_id: jumpId, concept_id: 'process.deal_jump',
    value: { approach_description: 'Novo Nordisk made a revised proposal.', conditions: [],
      related_event_references: [{ kind: 'CANDIDATE', candidate_id: bidId,
        concept_id: 'bid.proposal', evidence_span_id: evidenceId }] },
    review_state: 'PROPOSED', disposition: 'review_queue', evidence_span_ids: [evidenceId],
    revisions: [{ revision_id: jumpRevisionId, candidate_id: jumpId,
      proposed_value: { approach_description: 'Novo Nordisk made a revised proposal.',
        conditions: [], related_event_references: [{ kind: 'CANDIDATE', candidate_id: bidId,
          concept_id: 'bid.proposal', evidence_span_id: evidenceId }] },
      evidence_span_id: evidenceId, review_state: 'PROPOSED', disposition: 'review_queue' }] }];
  const draftHtml = renderToStaticMarkup(React.createElement(ScopedSaleProcessView,
    { jobId, initialDraftPage: draftPage(draft), initialReadingPage: {
      schema: 'storylines-reading-page/1.3.0', timeline_scope: {
        basis: 'VERIFIED_BACKGROUND_RANGE', included_record_ids: [jumpId] }
    } }));
  assert.match(draftHtml, /Novo Nordisk made a revised proposal/);
  assert.match(draftHtml, /Loaded 1 of 1 Background proposals/);
  assert.doesNotMatch(draftHtml, /Loaded 2 of 2 proposals/);
  assert.doesNotMatch(draftHtml, />Show linked proposals|\$86\.20 per share/);
  const releaseHtml = renderToStaticMarkup(React.createElement(ScopedSaleProcessView,
    { jobId, scopeView: view(true), initialAccountPage: accountPage(view(true)) }));
  assert.doesNotMatch(releaseHtml, /Show linked proposals/);
});

test('Sale Process shell keeps the locked black-and-white responsive frame', () => {
  const css = fs.readFileSync(path.join(__dirname,
    '../components/storylines/ScopedSaleProcessView.module.css'), 'utf8');
  assert.match(css, /grid-template-columns:\s*var\(--storylines-sidebar-width, 224px\) minmax\(0, 1fr\)/);
  assert.match(css, /@media \(max-width: 760px\)\s*\{\s*\.shell\s*\{\s*grid-template-columns:\s*minmax\(0, 1fr\)/);
  assert.match(css, /\.nav\s*\{[^}]*background:\s*#000/s);
  assert.match(css, /\.content\s*\{[^}]*background:\s*#fff/s);
  assert.match(css, /border:\s*1px solid #000/);
  assert.match(css, /@media \(max-width:\s*760px\)/);
  assert.match(css, /@media \(max-width:\s*520px\)/);
});

test('saved job and scope identity changes force a fresh paged view', () => {
  const first = draftPage();
  const changedPageSet = structuredClone(first);
  changedPageSet.result.page_set_id = `ordinary-analysis-draft-page-set:${'6'.repeat(64)}`;
  assert.notEqual(scopedSaleProcessViewKey({ jobId, initialDraftPage: first }),
    scopedSaleProcessViewKey({ jobId, initialDraftPage: changedPageSet }));
  assert.notEqual(scopedSaleProcessViewKey({ jobId, scopeView: view(true) }),
    scopedSaleProcessViewKey({ jobId, scopeView: { ...view(true), read_scope: {
      storyline_release_id: `storyline-release:${'5'.repeat(64)}` } } }));
  assert.notEqual(scopedSaleProcessViewKey({ jobId, initialDraftPage: first }),
    scopedSaleProcessViewKey({ jobId: `ordinary-analysis-job:${'4'.repeat(64)}`,
      initialDraftPage: first }));
  const firstAccount = accountPage();
  assert.notEqual(scopedSaleProcessViewKey({ jobId, initialAccountPage: firstAccount }),
    scopedSaleProcessViewKey({ jobId, initialAccountPage: { ...firstAccount,
      ordinary_chronological_account_id:
        `ordinary-chronological-account:${'8'.repeat(64)}` } }));
  assert.notEqual(scopedSaleProcessViewKey({ jobId, initialAccountPage: firstAccount,
    initialView: 'account' }), scopedSaleProcessViewKey({ jobId,
    initialAccountPage: firstAccount, initialView: 'inspection' }));
  assert.notEqual(scopedSaleProcessViewKey({ jobId, initialAccountPage: firstAccount,
    initialView: 'meetings', initialBoardMeetingFilters: { query: '', topic: '' } }),
  scopedSaleProcessViewKey({ jobId, initialAccountPage: firstAccount,
    initialView: 'meetings', initialBoardMeetingFilters: { query: 'risk', topic: '' } }));
  const pageSource = fs.readFileSync(path.join(__dirname,
    '../../pages/storylines/deals/[dealId].js'), 'utf8');
  assert.match(pageSource, /key=\{scopedSaleProcessViewKey\(scopedSaleProcess\)\}/);
  assert.match(pageSource,
    /initialBoardMeetingFilters=\{scopedSaleProcess\.initialBoardMeetingFilters \|\| null\}/);
});

test('a final loaded page must verify the complete saved page-set digest', async () => {
  const large = view();
  large.proposals = [0, 1].map(index => ({ ...structuredClone(large.proposals[0]),
    candidate_id: `candidate:${String(index + 4).repeat(64)}`,
    value: { ...large.proposals[0].value, consideration: `${index}:$${'x'.repeat(130000)}` } }));
  const pages = [];
  let cursor = null;
  do {
    const page = selectOrdinaryAnalysisDraftPage({ status: 'ready',
      ordinary_analysis_job_id: jobId, analysis_run_id: runId,
      analysis_snapshot_id: snapshotId, result: large }, cursor);
    pages.push(page); cursor = page.result.next_cursor;
  } while (cursor);
  assert.equal(pages.length, 2);
  const initial = startOrdinaryAnalysisDraftAssembly(pages[0]);
  const complete = await appendVerifiedDraftPage(initial, pages[1]);
  assert.equal(complete.complete, true);
  const tampered = structuredClone(pages[1]);
  tampered.result.proposals[0].value.consideration += 'changed';
  await assert.rejects(() => appendVerifiedDraftPage(initial, tampered),
    /ORDINARY_ANALYSIS_DRAFT_PAGE_INVALID/);
});

test('runtime faults and corrupt reviewed projections are unavailable, not false 404s', async () => {
  const failedResponse = response();
  const failed = await resolveSaleProcessReadScopePage({ req: request(), res: failedResponse,
    params: { dealId: transactionId }, query: { dealId: transactionId, job_id: jobId }, env }, {
    servingRuntimeProvider: async () => ({ async readDraftPage() { throw new Error('storage failed'); } })
  });
  assert.equal(failedResponse.statusCode, 503);
  assert.match(failed.props.scopedUnavailable, /could not be verified/);
  const corruptResponse = response();
  const corrupt = await resolveSaleProcessReadScopePage({ req: request(), res: corruptResponse,
    params: { dealId: transactionId }, query: { dealId: transactionId, job_id: jobId,
      storyline_release_id: releaseId }, env }, {
    runtimeProvider: async () => ({ async read() {
      return loaded({ ...view(true), private_key: 'must fail' });
    } })
  });
  assert.equal(corruptResponse.statusCode, 503);
  assert.match(corrupt.props.scopedUnavailable, /could not be verified/);

  for (const altered of [
    { ...loaded(view(true)), ordinary_analysis_job_id: `ordinary-analysis-job:${'9'.repeat(64)}` },
    { ...loaded(view(true)), analysis_snapshot_id: `analysis-snapshot:${'8'.repeat(64)}` },
    loaded({ ...view(true), read_scope: { storyline_release_id:
      `storyline-release:${'7'.repeat(64)}` } })
  ]) {
    const refusalResponse = response();
    const refusal = await resolveSaleProcessReadScopePage({ req: request(), res: refusalResponse,
      params: { dealId: transactionId }, query: { dealId: transactionId, job_id: jobId,
        storyline_release_id: releaseId }, env }, {
      runtimeProvider: async () => ({ async read() { return altered; } })
    });
    assert.equal(refusalResponse.statusCode, 503);
    assert.match(refusal.props.scopedUnavailable, /could not be verified/);
  }
});

test('ready analysis exposes the exact scoped Sale Process destination', () => {
  assert.equal(saleProcessHref(jobId, view()),
    `/storylines/deals/${encodeURIComponent(transactionId)}?job_id=${encodeURIComponent(jobId)}`);
  assert.equal(saleProcessHref('wrong', view()), null);
  assert.equal(saleProcessHref(jobId, view(true)),
    `/storylines/deals/${encodeURIComponent(transactionId)}?job_id=${encodeURIComponent(jobId)
    }&storyline_release_id=${encodeURIComponent(releaseId)}`);
  assert.equal(saleProcessHref(jobId, { ...view(true), read_scope: {} }), null);
});

test('Preview bare routes require an exact saved scope while public bare routes stay legacy', async () => {
  const preview = await resolveSaleProcessReadScopePage({ req: request(), res: response(),
    params: { dealId: transactionId }, query: { dealId: transactionId }, env });
  assert.match(preview.props.scopedUnavailable, /verified saved analysis/);
  assert.equal(await resolveSaleProcessReadScopePage({ req: request(), res: response(),
    params: { dealId: transactionId }, query: { dealId: transactionId },
    env: { ...env, VERCEL_ENV: 'staging', NODE_ENV: 'test' } }), null);
  assert.equal(await resolveSaleProcessReadScopePage({ req: request(), res: response(),
    params: { dealId: transactionId }, query: { dealId: transactionId, page: '2' },
    env: { ...env, VERCEL_ENV: 'staging', NODE_ENV: 'test' } }), null);
  assert.deepEqual(await resolveSaleProcessReadScopePage({ req: request(), res: response(),
    params: { dealId: transactionId }, query: { dealId: transactionId, page: '2' }, env }),
  { notFound: true });
  assert.deepEqual(await resolveSaleProcessReadScopePage({ req: request(), res: response(),
    params: { dealId: transactionId }, query: { dealId: transactionId, extra: 'x' },
    env: { ...env, VERCEL_ENV: 'staging', NODE_ENV: 'test' } }), { notFound: true });
});

test('validated view locators are bookmarkable and preserve the exact saved scope', async () => {
  const draft = await resolveSaleProcessReadScopePage({ req: request(), res: response(),
    params: { dealId: transactionId },
    query: { dealId: transactionId, job_id: jobId, view: 'inspection' }, env }, {
    jobStoreProvider: async () => ({ async readJob() { return readyJob(); } }),
    servingRuntimeProvider: async () => ({ async readChronologicalAccountPage() {
      return { ...loaded(accountPage()) };
    } }) });
  assert.equal(draft.props.scopedSaleProcess.initialView, 'inspection');
  assert.deepEqual(draft.props.scopedRecovery,
    { jobId, storylineReleaseId: null, view: 'inspection' });

  const release = await resolveSaleProcessReadScopePage({ req: request(), res: response(),
    params: { dealId: transactionId }, query: { dealId: transactionId, job_id: jobId,
      storyline_release_id: releaseId, view: 'overview' }, env }, {
    jobStoreProvider: async () => ({ async readJob() { return readyJob(); } }),
    runtimeProvider: async () => ({ async read() { return loaded(view(true)); } }) });
  assert.equal(release.props.scopedSaleProcess.initialView, 'overview');
  assert.deepEqual(release.props.scopedRecovery,
    { jobId, storylineReleaseId: releaseId, view: 'overview' });
  assert.equal(scopedViewHref({ jobId, transactionId, storylineReleaseId: releaseId,
    view: 'inspection' }), `/storylines/deals/${encodeURIComponent(transactionId)
    }?job_id=${encodeURIComponent(jobId)}&storyline_release_id=${encodeURIComponent(releaseId)
    }&view=inspection`);
  assert.equal(scopedOccurrenceHref({ jobId, transactionId, storylineReleaseId: releaseId,
    occurrenceId }), `/storylines/deals/${encodeURIComponent(transactionId)
    }?job_id=${encodeURIComponent(jobId)}&storyline_release_id=${encodeURIComponent(releaseId)
    }&view=account#${encodeURIComponent(occurrenceId)}`);
  assert.equal(scopedOccurrenceHref({ jobId, transactionId,
    occurrenceId: 'occurrence:bad' }), null);
  const replaced = [];
  const windowObject = { location: { href: 'https://example.test/storylines/deals/deal?view=documents' },
    history: { state: { marker: 1 }, replaceState(state, title, href) {
      replaced.push({ state, title, href: href.toString() });
      this.state = state;
    }, pushState(state, title, href) {
      replaced.push({ state, title, href });
      this.state = state;
    } } };
  const returnAnchor = `document-row-occurrence:${'b'.repeat(64)}`;
  assert.equal(preserveDocumentReturnAnchor(windowObject, returnAnchor), true);
  assert.equal(replaced[0].href,
    `/storylines/deals/deal?view=documents#document-row-occurrence%3A${'b'.repeat(64)}`);
  assert.equal(replaced[0].state.url, replaced[0].href);
  assert.equal(replaced[0].state.as, replaced[0].href);
  assert.equal(preserveDocumentReturnAnchor(windowObject, 'document-row-other'), false);
  assert.equal(replaced.length, 1);
  windowObject.location.href = 'https://example.test/storylines/deals/deal?view=meetings&meeting_query=clinical+risk&meeting_topic=CVR+efforts';
  const boardAnchor = `board-record-occurrence:${'c'.repeat(64)}`;
  assert.equal(preserveSubviewReturnAnchor(windowObject, boardAnchor), true);
  assert.equal(replaced[1].href,
    `/storylines/deals/deal?view=meetings&meeting_query=clinical+risk&meeting_topic=CVR+efforts#board-record-occurrence%3A${'c'.repeat(64)}`);
  windowObject.location.href = 'https://example.test/storylines/deals/deal?view=proposals';
  const proposalAnchor = `proposal-row-occurrence:${'d'.repeat(64)}`;
  assert.equal(preserveSubviewReturnAnchor(windowObject, proposalAnchor), true);
  assert.equal(preserveSubviewReturnAnchor(windowObject, boardAnchor), false);
  windowObject.location.href = 'https://example.test/storylines/deals/deal?view=advisers';
  const adviserAnchor = `adviser-row-occurrence:${'e'.repeat(64)}`;
  assert.equal(preserveSubviewReturnAnchor(windowObject, adviserAnchor), true);
  assert.equal(preserveSubviewReturnAnchor(windowObject, `${adviserAnchor}-modified`), false);
  assert.equal(preserveSubviewReturnAnchor(windowObject, proposalAnchor), false);
  const accountHref = `/storylines/deals/deal?job_id=${jobId}&view=account#${encodeURIComponent(
    occurrenceId)}`;
  assert.equal(pushScopedOccurrence(windowObject, accountHref), true);
  assert.equal(replaced[4].href, accountHref);
  assert.equal(replaced[4].state.url, accountHref);
  assert.equal(replaced[4].state.as, accountHref);

  const html = renderToStaticMarkup(React.createElement(ScopedSaleProcessView,
    { ...release.props.scopedSaleProcess, initialView: 'inspection' }));
  assert.match(html, /aria-current="page"[^>]*>Inspection</);
  assert.match(html, new RegExp(`storyline_release_id=${encodeURIComponent(releaseId)
    }&amp;view=account`));
  const proposalsHtml = renderToStaticMarkup(React.createElement(ScopedSaleProcessView,
    { ...release.props.scopedSaleProcess, initialView: 'proposals' }));
  assert.match(proposalsHtml, /aria-current="page">Proposal history</);
  assert.match(proposalsHtml, /Loading the saved deal view/);

  for (const query of [
    { dealId: transactionId, job_id: jobId, view: 'unknown' },
    { dealId: transactionId, job_id: jobId, view: ['account'] }
  ]) {
    assert.deepEqual(await resolveSaleProcessReadScopePage({ req: request(), res: response(),
      params: { dealId: transactionId }, query, env }), { notFound: true });
  }

  for (const viewName of ['proposals', 'meetings', 'documents', 'advisers']) {
    const selected = await resolveSaleProcessReadScopePage({ req: request(), res: response(),
      params: { dealId: transactionId },
      query: { dealId: transactionId, job_id: jobId, view: viewName }, env }, {
      jobStoreProvider: async () => ({ async readJob() { return readyJob(); } }),
      servingRuntimeProvider: async () => ({ async readChronologicalAccountPage() {
        return { ...loaded(accountPage()) };
      } }) });
    assert.equal(selected.props.scopedSaleProcess.initialView, viewName);
  }
});

test('a bookmarked draft Inspection loads the exact saved job and preserves browser history state', async () => {
  const effects = [];
  const state = [];
  let stateIndex = 0;
  const react = { ...React,
    useState(initial) {
      const index = stateIndex++;
      state[index] = typeof initial === 'function' ? initial() : initial;
      return [state[index], value => {
        state[index] = typeof value === 'function' ? value(state[index]) : value;
      }];
    },
    useRef: initial => ({ current: initial }),
    useCallback: value => value,
    useMemo: value => value(),
    useEffect: effect => { effects.push(effect); } };
  const componentPath = path.resolve(__dirname,
    '../components/storylines/ScopedSaleProcessView.js');
  const originalRequire = Module.prototype.require;
  const draftLoads = [];
  const componentModule = new Module(componentPath, module);
  componentModule.filename = componentPath;
  componentModule.paths = Module._nodeModulePaths(path.dirname(componentPath));
  componentModule.require = function requireForMountedInspection(requestPath) {
    if (requestPath === 'react') return react;
    if (requestPath === '../../lib/client/ordinary-analysis-client.js') {
      const client = originalRequire.call(this, requestPath);
      return { ...client, async loadOrdinaryDraftPage(input) {
        draftLoads.push(input); return draftPage();
      } };
    }
    return originalRequire.call(this, requestPath);
  };
  componentModule._compile(fs.readFileSync(componentPath, 'utf8'), componentPath);
  const priorWindow = global.window;
  const retainedHistoryState = { retained: true };
  const pushed = [];
  let popState = null;
  global.window = { location: { search: `?job_id=${encodeURIComponent(jobId)
    }&view=inspection` }, history: { state: retainedHistoryState,
    pushState: (...args) => pushed.push(args) },
  addEventListener(name, listener) { if (name === 'popstate') popState = listener; },
  removeEventListener() {} };
  try {
    const mounted = componentModule.exports.ScopedSaleProcessView({ jobId,
      initialAccountPage: accountPage(), initialView: 'inspection' });
    const cleanups = effects.map(effect => effect()).filter(value => typeof value === 'function');
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(draftLoads, [{ jobId }]);
    mounted.props.onSelectView('account');
    assert.equal(pushed.length, 1);
    assert.equal(pushed[0][0], retainedHistoryState);
    assert.match(pushed[0][2], new RegExp(`job_id=${encodeURIComponent(jobId)}&view=account$`));
    assert.equal(typeof popState, 'function');
    cleanups.forEach(cleanup => cleanup());
  } finally {
    global.window = priorWindow;
  }
});
