'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const { createOrdinarySelectedReviewClient }
  = require('../lib/client/ordinary-selected-review-client');
const { createOrdinarySelectedReviewController }
  = require('../lib/client/ordinary-selected-review-controller');
const { projectScopedDealOverview }
  = require('../lib/storylines/scoped-deal-overview');
const { loadOrdinaryReviewedRelease }
  = require('../lib/client/ordinary-analysis-client');

const id = (prefix, letter) => `${prefix}:${letter.repeat(64)}`;
const JOB = id('ordinary-analysis-job', 'a');
const NEGATIVE = id('ordinary-negative-disclosure-job', 'b');
const SNAPSHOT = id('analysis-snapshot', 'c');
const UNIT = id('source-unit', 'd');
const CONFIRMATION = id('selected-publication-confirmation', 'e');
const RELEASE = id('storyline-release', 'f');
const WHEN = '2026-09-09T15:00:00.000Z';
const STATEMENT = 'No exclusivity arrangement is disclosed in the examined Background section.';

function proposal() {
  return { ordinary_negative_disclosure_inventory_id: id('ordinary-negative-disclosure-inventory', '1'),
    claim: { claim_id: 'exclusivity.arrangement_disclosed_in_background', statement: STATEMENT },
    aggregate_state: 'NOT_DISCLOSED_IN_EXAMINED_BACKGROUND_SECTION', fact_state: 'ABSENT',
    eligibility_state: 'PROPOSED', examiner_origin: 'MACHINE',
    candidate_source_audit_id: id('candidate-source-audit', '2'),
    ordinary_governed_source_descriptor_id: null,
    source_scope: { schema: 'storylines-ordinary-background-examination-scope/1.0.0',
      background_examination_scope_id: id('background-examination-scope', '3'),
      governance_basis: 'VERIFIED_LEGACY_LOCAL_BUNDLE', source_bundle_id: id('local-source-bundle', '4'),
      document_id: '5'.repeat(64), source_role: 'MERGER_PROXY', scope_kind: 'EXACT_BACKGROUND_SECTION',
      section_id: id('background-section', '6'), start_byte: 20, end_byte: 90,
      examined_source_unit_ids: [UNIT], whole_background_section_complete: true,
      whole_filing_complete: false, sec_cutoff: null } };
}
function summary() {
  return { publication_confirmation_id: CONFIRMATION, status: 'READY', blockers: [],
    review_scope: 'NEGATIVE_DISCLOSURE_ONLY', qualification_effect: 'NONE', coverage_state: 'PARTIAL',
    legal_coverage_confirmation: 'NONE', absence_confirmation: 'THIS_ACTION', expected_store_version: 1,
    expected_overlay_head_id: null, expected_active_release_id: null, included_accepted_facts: [],
    selected_exclusions: [], unselected_candidate_count: 0, relationship_outcomes: [],
    source_scope: null, source_gaps: [], failed_source_unit_ids: [], prior_version: null,
    negative_disclosure: proposal() };
}
function acknowledgement() {
  return { publication_confirmation_id: CONFIRMATION, trust_envelope_id: id('trust-envelope', '7'),
    reviewed_snapshot_id: id('reviewed-snapshot', '8'), storyline_release_id: RELEASE,
    parent_release_id: null, active_release_id: RELEASE, former_release_id: null, published_at: WHEN };
}
function envelope(result, snapshot = SNAPSHOT) {
  return { state: 'READY', ordinary_analysis_job_id: JOB, analysis_snapshot_id: snapshot, result };
}
function status(state = 'READY') {
  return { schema: 'storylines-ordinary-negative-disclosure-status/1.0.0',
    negative_disclosure_job_id: state === 'NOT_RUN' ? null : NEGATIVE, status: state,
    version: state === 'NOT_RUN' ? 0 : 2, created_at: state === 'NOT_RUN' ? null : WHEN,
    updated_at: state === 'NOT_RUN' ? null : WHEN };
}
function result() {
  return { status: 'HUMAN_CONFIRMATION_REQUIRED', negative_disclosure_job_id: NEGATIVE,
    negative_disclosure: proposal(), examined_passage_count: 1, source_label: 'MERGER_PROXY' };
}
function harness() {
  const values = new Map();
  const calls = [];
  let losePublish = false;
  let state = 'READY';
  let corrupt = value => value;
  const storage = { getItem: key => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value), removeItem: key => values.delete(key) };
  const fetcher = async (url, options = {}) => {
    calls.push({ url, ...options });
    let body;
    const view = new URL(url, 'https://private.test').searchParams.get('view');
    if (options.method === 'POST') {
      const request = JSON.parse(options.body);
      if (request.action === 'prepare_negative_disclosure') { state = 'QUEUED'; body = envelope(status(state)); }
      else if (request.action === 'retry_negative_disclosure') {
        assert.equal(request.retry_of_negative_disclosure_job_id, NEGATIVE);
        state = 'QUEUED'; body = envelope(status(state));
      }
      else {
        assert.equal(request.action, 'publish_reviewed_version');
        assert.equal(request.negative_disclosure_job_id, NEGATIVE);
        assert.equal(Object.hasOwn(request, 'selected_review_batch_id'), false);
        if (losePublish) { losePublish = false; throw new Error('Lost response'); }
        body = envelope(acknowledgement());
      }
    } else if (view === 'negative_disclosure_status') body = state === 'DISABLED'
      ? { state: 'UNAVAILABLE', ordinary_analysis_job_id: JOB, analysis_snapshot_id: null, result: null }
      : envelope(status(state), state === 'NOT_RUN' ? null : SNAPSHOT);
    else if (view === 'negative_disclosure_result') body = envelope(result());
    else if (view === 'negative_disclosure_publication_summary') body = envelope(summary());
    else if (view === 'negative_disclosure_source') body = envelope({
      schema: 'storylines-ordinary-negative-disclosure-source-page/1.0.0',
      negative_disclosure_job_id: NEGATIVE,
      source_units: [{ source_unit_id: UNIT, text: '<script>source text</script>' }], next_cursor: null });
    else if (view === 'review_groups') body = envelope({ total_group_count: 0, groups: [], next_cursor: null });
    else throw new Error(`Unexpected request ${url}`);
    return { ok: true, status: 200, json: async () => corrupt(structuredClone(body)) };
  };
  const makeClient = () => createOrdinarySelectedReviewClient({ storage,
    locks: { request: async (_name, callback) => callback() }, fetcher });
  return { values, calls, makeClient, set state(value) { state = value; },
    set losePublish(value) { losePublish = value; }, set corrupt(value) { corrupt = value; } };
}

test('negative-only publish persists its exact request and cold-retries without a fake review batch', async () => {
  const h = harness();
  const client = h.makeClient();
  const target = { job_id: JOB, negative_disclosure_job_id: NEGATIVE };
  const displayed = await client.loadPublicationSummary(target);
  h.losePublish = true;
  await assert.rejects(client.preparePublication({ ...target, publication_summary: displayed }));
  const pending = await client.readPublication(target);
  assert.equal(pending.operation.status, 'PENDING');
  assert.equal(pending.schema, 'storylines-ordinary-negative-disclosure-browser-publication/1.0.0');
  assert.equal(Object.hasOwn(pending, 'selected_review_batch_id'), false);
  assert.deepEqual(await h.makeClient().retryPublication(target), acknowledgement());
  const writes = h.calls.filter(call => call.method === 'POST');
  assert.equal(writes.length, 2);
  assert.equal(writes[0].body, writes[1].body);
  assert.equal((await client.readPublication(target)).operation.status, 'ACKNOWLEDGED');
});

test('status and result readers reject foreign snapshots, private fields and broadened absence', async () => {
  const h = harness();
  h.corrupt = body => ({ ...body, analysis_snapshot_id: null });
  await assert.rejects(h.makeClient().loadNegativeDisclosureStatus({ job_id: JOB }), /RESPONSE_INVALID/);
  for (const corrupt of [
    body => { body.result.receipt = {}; return body; },
    body => { body.result.negative_disclosure.source_scope.whole_filing_complete = true; return body; },
    body => { body.result.negative_disclosure.claim.statement = 'No exclusivity existed.'; return body; },
    body => { body.result.examined_passage_count = 2; return body; }
  ]) {
    h.corrupt = corrupt;
    await assert.rejects(h.makeClient().loadNegativeDisclosureResult({ job_id: JOB,
      negative_disclosure_job_id: NEGATIVE }), /RESPONSE_INVALID/);
  }
});

test('retry client sends the exact failed predecessor through the authenticated write route', async () => {
  const h = harness();
  const response = await h.makeClient().retryNegativeDisclosure({ job_id: JOB,
    retry_of_negative_disclosure_job_id: NEGATIVE });
  assert.equal(response.result.status, 'QUEUED');
  const write = h.calls.at(-1);
  assert.deepEqual(JSON.parse(write.body), { action: 'retry_negative_disclosure', job_id: JOB,
    retry_of_negative_disclosure_job_id: NEGATIVE });
  await assert.rejects(h.makeClient().retryNegativeDisclosure({ job_id: JOB,
    retry_of_negative_disclosure_job_id: NEGATIVE, status: 'FAILED' }), /INPUT_INVALID/);
});

test('negative-only summary accepts the real prior version shape and refuses extra outcomes', async () => {
  const h = harness();
  const prior = { storyline_release_id: RELEASE, reviewed_snapshot_id: id('reviewed-snapshot', '8') };
  h.corrupt = body => { body.result.prior_version = prior; return body; };
  const target = { job_id: JOB, negative_disclosure_job_id: NEGATIVE };
  assert.deepEqual((await h.makeClient().loadPublicationSummary(target)).summary.prior_version, prior);
  h.corrupt = body => { body.result.prior_version = { ...prior, outcomes: [] }; return body; };
  await assert.rejects(h.makeClient().loadPublicationSummary(target), /RESPONSE_INVALID/);
});

test('source reader accepts the protected source page and refuses foreign schema or job', async () => {
  const h = harness();
  const target = { job_id: JOB, negative_disclosure_job_id: NEGATIVE, after: '' };
  assert.equal((await h.makeClient().loadNegativeDisclosureSource(target)).result.source_units.length, 1);
  for (const change of [
    value => { value.schema = 'storylines-ordinary-negative-disclosure-source-page/2.0.0'; },
    value => { value.negative_disclosure_job_id = id('ordinary-negative-disclosure-job', '9'); }
  ]) {
    h.corrupt = body => { change(body.result); return body; };
    await assert.rejects(h.makeClient().loadNegativeDisclosureSource(target), /RESPONSE_INVALID/);
  }
});

test('failed examination accepts null count and source only as a pair', async () => {
  const h = harness();
  const target = { job_id: JOB, negative_disclosure_job_id: NEGATIVE };
  h.corrupt = body => ({ ...body, result: { ...body.result, status: 'FAILED',
    negative_disclosure: null, examined_passage_count: null, source_label: null } });
  assert.equal((await h.makeClient().loadNegativeDisclosureResult(target)).result.status, 'FAILED');
  for (const fields of [
    { status: 'FAILED', examined_passage_count: null, source_label: 'MERGER_PROXY' },
    { status: 'FAILED', examined_passage_count: 1, source_label: null },
    { status: 'DISCLOSED', examined_passage_count: null, source_label: null },
    { status: 'AMBIGUOUS', examined_passage_count: 1, source_label: 'not a source role' }
  ]) {
    h.corrupt = body => ({ ...body, result: { ...body.result, negative_disclosure: null, ...fields } });
    await assert.rejects(h.makeClient().loadNegativeDisclosureResult(target), /RESPONSE_INVALID/);
  }
});

test('controller refuses a final source page that omits examined passages', async () => {
  const h = harness();
  h.corrupt = body => {
    if (body.result.negative_disclosure) {
      body.result.negative_disclosure.source_scope.examined_source_unit_ids.push(id('source-unit', '9'));
      if (Object.hasOwn(body.result, 'examined_passage_count')) body.result.examined_passage_count = 2;
    }
    return body;
  };
  const controller = createOrdinarySelectedReviewController({ job_id: JOB,
    eventTarget: { addEventListener() {}, removeEventListener() {} },
    scopeView: { scope_kind: 'ANALYSIS_RUN', analysis_snapshot_id: SNAPSHOT,
      diagnostics: { analysis_snapshot_id: SNAPSHOT, items: [] } }, client: h.makeClient() });
  await controller.initialise();
  await controller.readNegativeDisclosureSource();
  assert.equal(controller.getState().negativeDisclosure.source, null);
  assert.equal(controller.getState().negativeDisclosure.message, 'The examined source could not be verified.');
  controller.dispose();
});

test('controller polls metadata only and offers the existing single Publish without selecting facts', async () => {
  const h = harness(); h.state = 'QUEUED';
  const timers = [];
  const controller = createOrdinarySelectedReviewController({ job_id: JOB,
    eventTarget: { addEventListener() {}, removeEventListener() {} },
    scopeView: { scope_kind: 'ANALYSIS_RUN', analysis_snapshot_id: SNAPSHOT,
      diagnostics: { analysis_snapshot_id: SNAPSHOT, items: [] } }, client: h.makeClient(),
    setTimeoutImpl(callback) { timers.push(callback); return timers.length; }, clearTimeoutImpl() {} });
  await controller.initialise();
  assert.equal(controller.getState().negativeDisclosure.status, 'QUEUED');
  assert.equal(h.calls.filter(call => call.url.includes('negative_disclosure_result')).length, 0);
  assert.equal(timers.length, 1);
  h.state = 'READY'; await controller.refreshNegativeDisclosure();
  assert.equal(controller.getState().state, 'UNSAVED');
  assert.equal(controller.getState().publication.canPublish, true);
  assert.equal(controller.getState().batch, null);
  await controller.refreshNegativeDisclosure();
  assert.equal(h.calls.filter(call => call.url.includes('negative_disclosure_result')).length, 1);
  await controller.publishReviewedVersion();
  assert.equal(controller.getState().publication.state, 'PUBLISHED');
  assert.equal(controller.getState().negativeDisclosure.status, 'PUBLISHED');
  assert.equal(h.calls.filter(call => call.method === 'POST').length, 1);
  await controller.readNegativeDisclosureSource();
  assert.equal(controller.getState().negativeDisclosure.source.source_units.length, 1);
  const count = h.calls.length;
  await controller.readNegativeDisclosureSource();
  assert.equal(h.calls.length, count);
  controller.dispose();
});

test('failed examination uses the linked retry action and returns to queued status', async () => {
  const h = harness(); h.state = 'FAILED';
  const controller = createOrdinarySelectedReviewController({ job_id: JOB,
    eventTarget: { addEventListener() {}, removeEventListener() {} },
    scopeView: { scope_kind: 'ANALYSIS_RUN', analysis_snapshot_id: SNAPSHOT,
      diagnostics: { analysis_snapshot_id: SNAPSHOT, items: [] } }, client: h.makeClient() });
  await controller.initialise();
  assert.equal(controller.getState().negativeDisclosure.status, 'FAILED');
  await controller.startNegativeDisclosure();
  assert.equal(controller.getState().negativeDisclosure.status, 'QUEUED');
  const write = h.calls.find(call => call.method === 'POST');
  assert.equal(JSON.parse(write.body).action, 'retry_negative_disclosure');
  controller.dispose();
});

test('disabled negative feature leaves the old controller state shape and performs no write', async () => {
  const h = harness(); h.state = 'DISABLED';
  const controller = createOrdinarySelectedReviewController({ job_id: JOB,
    eventTarget: { addEventListener() {}, removeEventListener() {} },
    scopeView: { scope_kind: 'ANALYSIS_RUN', analysis_snapshot_id: SNAPSHOT,
      diagnostics: { analysis_snapshot_id: SNAPSHOT, items: [] } }, client: h.makeClient() });
  await controller.initialise();
  assert.equal(Object.hasOwn(controller.getState(), 'negativeDisclosure'), false);
  assert.equal(controller.getState().publication.state, 'UNAVAILABLE');
  assert.equal(h.calls.some(call => call.method === 'POST'), false);
  controller.dispose();
});

function releasedScope() {
  const p = proposal();
  const reviewed = { reviewed_negative_disclosure_id: id('reviewed-negative-disclosure', '9'),
    ordinary_negative_disclosure_inventory_id: p.ordinary_negative_disclosure_inventory_id,
    claim: p.claim, source_scope: p.source_scope, fact_state: 'ABSENT', review_state: 'ACCEPTED', reviewed_at: WHEN };
  return { schema: 'storylines-read-scope/3.0.0', read_scope: { storyline_release_id: RELEASE },
    scope_kind: 'STORYLINE_RELEASE', transaction_id: 'transaction-fixture', analysis_snapshot_id: SNAPSHOT,
    status: 'ready', release: { analysis_snapshot_id: SNAPSHOT, parent_release_id: null,
      published_at: WHEN, release_state: 'REVIEWED', reviewed_snapshot_id: id('reviewed-snapshot', '8'),
      storyline_release_id: RELEASE, transaction_id: 'transaction-fixture' }, facts: [], proposals: [],
    execution_coverage: { status: 'COMPLETE', source_gaps: [], failed_source_unit_ids: [] },
    trust: { confirmed_coverage: [], negative_disclosure_confirmation_ids: [reviewed.reviewed_negative_disclosure_id] },
    evidence_span_ids: [], negative_disclosures: [reviewed] };
}

test('reviewed negative opens in the browser and Overview without becoming a positive fact', async () => {
  const scope = releasedScope();
  const projected = projectScopedDealOverview(scope);
  assert.equal(projected.facts.length, 0);
  assert.equal(projected.negative_disclosures[0].claim.statement, STATEMENT);
  const loaded = await loadOrdinaryReviewedRelease({ jobId: JOB, storylineReleaseId: RELEASE,
    fetcher: async () => ({ ok: true, status: 200, json: async () => ({ status: 'ready',
      ordinary_analysis_job_id: JOB, analysis_run_id: id('analysis-run', 'a'),
      analysis_snapshot_id: SNAPSHOT, result: scope }) }) });
  assert.deepEqual(loaded.result, scope);
  const previous = require.extensions['.css'];
  require.extensions['.css'] = module => { module.exports = {}; };
  try {
    const { ScopedDealOverview } = require('../components/storylines/ScopedDealOverview');
    const html = renderToStaticMarkup(React.createElement(ScopedDealOverview,
      { scopeView: scope, evidenceLoader: async () => ({}) }));
    assert.match(html, /No exclusivity arrangement is disclosed in the examined Background section/);
    assert.match(html, /Source and limits/);
    assert.doesNotMatch(html, /Publish reviewed version/);
  } finally { if (previous) require.extensions['.css'] = previous; else delete require.extensions['.css']; }
  const forged = structuredClone(scope);
  forged.negative_disclosures[0].source_scope.whole_filing_complete = true;
  assert.throws(() => projectScopedDealOverview(forged), /NEGATIVE_INVALID/);
});
