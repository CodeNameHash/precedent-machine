'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { createOrdinarySelectedReviewClient }
  = require('../lib/client/ordinary-selected-review-client');
const { createOrdinarySelectedReviewActionDraftClient }
  = require('../lib/client/ordinary-selected-review-action-draft-client');
const { contentId } = require('../lib/storylines/phase0-analysis');

const JOB = `ordinary-analysis-job:${'a'.repeat(64)}`;
const BATCH = `ordinary-selected-review-batch:${'b'.repeat(64)}`;
const SECOND_BATCH = `ordinary-selected-review-batch:${'5'.repeat(64)}`;
const CANDIDATE = `candidate:${'c'.repeat(64)}`;
const SECOND_CANDIDATE = `candidate:${'2'.repeat(64)}`;
const REVISION = `revision:${'d'.repeat(64)}`;
const INITIAL_VALUE = { subject: 'Board discussion' };
const VALUE = contentId('ordinary-draft-value', INITIAL_VALUE);
const SNAPSHOT = `analysis-snapshot:${'f'.repeat(64)}`;
const EVIDENCE = `evidence-span:${'1'.repeat(64)}`;
const OVERLAY = `review-overlay:${'3'.repeat(64)}`;
const REVIEWED_REVISION = `reviewed-revision:${'4'.repeat(64)}`;
const REQUEST_ID = '11111111-1111-4111-8111-111111111111';
const CONFIRMATION = `selected-publication-confirmation:${'6'.repeat(64)}`;
const RELEASE = `storyline-release:${'7'.repeat(64)}`;
const SOURCE_JOB = `ordinary-analysis-job:${'9'.repeat(64)}`;
const SOURCE_BATCH = `ordinary-selected-review-batch:${'8'.repeat(64)}`;

function publicationSummary() {
  return { state: 'READY', ordinary_analysis_job_id: JOB, analysis_snapshot_id: SNAPSHOT,
    result: { publication_confirmation_id: CONFIRMATION, status: 'READY', blockers: [],
      review_scope: 'SELECTED_REVIEW_BATCH', qualification_effect: 'NONE', coverage_state: 'PARTIAL',
      legal_coverage_confirmation: 'NONE', absence_confirmation: 'NONE', expected_store_version: 1,
      expected_overlay_head_id: null, expected_active_release_id: null,
      included_accepted_facts: [{ occurrence_id: `occurrence:${'8'.repeat(64)}`,
        revision_id: REVIEWED_REVISION, candidate_id: CANDIDATE, concept_id: 'process.event',
        value: structuredClone(INITIAL_VALUE), evidence_span_id: EVIDENCE, evidence_span_ids: [EVIDENCE] }],
      selected_exclusions: [], unselected_candidate_count: 2, relationship_outcomes: [],
      source_scope: null, source_gaps: [], failed_source_unit_ids: [], prior_version: null } };
}

function publicationResponse(request) {
  return { state: 'READY', ordinary_analysis_job_id: JOB, analysis_snapshot_id: SNAPSHOT,
    result: { publication_confirmation_id: request.publication_confirmation_id,
      trust_envelope_id: `trust-envelope:${'9'.repeat(64)}`,
      reviewed_snapshot_id: `reviewed-snapshot:${'a'.repeat(64)}`,
      storyline_release_id: RELEASE, parent_release_id: null,
      active_release_id: RELEASE, former_release_id: null,
      published_at: '2026-09-06T16:00:00.000Z' } };
}

function memoryStorage() {
  const values = new Map();
  return {
    getItem(key) { return values.has(key) ? values.get(key) : null; },
    setItem(key, value) { values.set(key, value); },
    removeItem(key) { values.delete(key); },
    values
  };
}

function immediateLocks() {
  return { request: async (_name, callback) => callback() };
}

function groupResponse(request) {
  const value = structuredClone(INITIAL_VALUE);
  return { state: 'READY', ordinary_analysis_job_id: JOB, analysis_snapshot_id: SNAPSHOT,
    result: { selected_review_batch_id: BATCH, mode: request.mode,
      assessment_partition: 'DEVELOPMENT', qualification_effect: 'NONE', store_version: 1,
      overlay_head_id: null, items: request.selected_candidate_ids.map(candidateId => ({
        candidate_id: candidateId, concept_id: 'process.event',
        original_selected_revision_id: REVISION, original_selected_value_id: VALUE,
        current_displayed_revision_id: REVISION, current_displayed_value_id: VALUE,
        current_value: value, current_evidence_span_ids: [EVIDENCE], checked_references: [],
        current_review_state: 'PROPOSED',
        current_decision: null
      })) } };
}

async function createdClient({ storage = memoryStorage(), candidates = [CANDIDATE], fetcher } = {}) {
  const selectedFetcher = fetcher || (async (_url, options) => ({ status: 200,
    async json() { return groupResponse(JSON.parse(options.body)); } }));
  const options = { storage, locks: immediateLocks(), uuidFactory: () => REQUEST_ID,
    fetcher: selectedFetcher };
  const client = createOrdinarySelectedReviewClient(options);
  await client.prepareCreate({ job_id: JOB, mode: 'CALIBRATION', selected_candidate_ids: candidates });
  return { client, storage, options };
}

test('source-location notices survive browser cold read but refuse foreign, stale or private fields',async()=>{
 const notice = {schema:'ordinary-field-origin-notices/1',selected_review_batch_id:BATCH,analysis_snapshot_id:SNAPSHOT,
  candidate_source_audit_id:'candidate-source-audit:'+'1'.repeat(64),comparison_read_id:'development-source-audit-field-origin-read:'+'2'.repeat(64),
  completed_batch_count:1,total_batch_count:1,scope:'AUDIT_ASSERTED_SUPPORT_LOCATION_ONLY',automatic_changes:false,acceptance_effect:'NONE',
  notices:[{candidate_id:CANDIDATE,revision_id:REVISION,value_id:VALUE,json_pointer:'/subject',code:'CURRENT_EVIDENCE_AUDITED_AS_OTHER_UNIT'}]};
 const fetcher=async(_url,options={})=>({status:200,async json(){
  const request=options.body?JSON.parse(options.body):{mode:'CALIBRATION',selected_candidate_ids:[CANDIDATE]};
  const result=groupResponse(request);result.result.replay_issues=[];result.result.field_origin_comparison=structuredClone(notice);return result;
 }});
 const {client,options}=await createdClient({fetcher});
 const scope={job_id:JOB,selected_review_batch_id:BATCH};
 assert.deepEqual((await client.refreshBatch(scope)).server_view.field_origin_comparison,notice);
 const cold=createOrdinarySelectedReviewClient(options);
 assert.deepEqual((await cold.refreshBatch(scope)).server_view.field_origin_comparison,notice);
 for(const change of [value=>{value.notices[0].candidate_id=SECOND_CANDIDATE;},value=>{value.notices[0].value_id='ordinary-draft-value:'+'0'.repeat(64);},
  value=>{value.persistent_source_evidence={private:true};}]){
  const original=structuredClone(notice);change(notice);
  await assert.rejects(cold.refreshBatch(scope),/RESPONSE_INVALID/);
  for(const key of Object.keys(notice))delete notice[key];Object.assign(notice,original);
 }
});

function decisionResponse(request) {
  const reviewedValue = request.decision === 'EDIT' ? request.edited_value : { subject: 'Board discussion' };
  return { state: 'READY', ordinary_analysis_job_id: JOB, analysis_snapshot_id: SNAPSHOT,
    result: { decision_request_id: request.decision_request_id,
      selected_review_batch_id: request.selected_review_batch_id, candidate_id: request.candidate_id,
      overlay: { review_overlay_id: OVERLAY, reviewed_revision_id: REVIEWED_REVISION,
        review_state: request.decision === 'REJECT' ? 'REJECTED'
          : request.decision === 'DEFER' ? 'DEFERRED' : 'ACCEPTED',
        decision: request.decision, reviewed_value: reviewedValue,
        evidence_span_ids: [EVIDENCE], reviewed_at: '2026-09-06T15:00:00.000Z', reason: request.reason } } };
}

function terminalGroupResponse(candidates = [CANDIDATE]) {
  const response = groupResponse({ mode: 'CALIBRATION', selected_candidate_ids: candidates });
  response.result.store_version = 2;
  response.result.overlay_head_id = OVERLAY;
  for (const item of response.result.items) {
    item.current_displayed_revision_id = REVIEWED_REVISION;
    item.current_review_state = 'ACCEPTED';
    item.current_decision = { review_overlay_id: OVERLAY, decision: 'ACCEPT',
      reason: 'Saved terminal decision.', reviewed_at: '2026-09-06T15:00:00.000Z' };
  }
  return response;
}

test('a fresh client accepts the server-backed current selected decision note', async () => {
  const terminal = terminalGroupResponse();
  terminal.result.items[0].current_decision = {
    review_overlay_id: OVERLAY,
    decision: 'ACCEPT',
    reason: 'Saved on the server.',
    reviewed_at: '2026-09-06T15:00:00.000Z'
  };
  const { client } = await createdClient({ fetcher: async (_url, options = {}) => {
    if (!options.method) return { status: 200, async json() { return terminal; } };
    const request = JSON.parse(options.body);
    return { status: 200, async json() { return groupResponse(request); } };
  } });

  const refreshed = await client.refreshBatch({ job_id: JOB, selected_review_batch_id: BATCH });
  assert.deepEqual(refreshed.server_view.items[0].current_decision,
    terminal.result.items[0].current_decision);
});

test('the client rejects checked labels over malformed current references', async () => {
  const changes = [
    reference => { reference.kind = 'INVENTED'; },
    reference => { reference.candidate_id = 'not-a-candidate'; },
    reference => { reference.extra = true; }
  ];
  for (const change of changes) {
    const client = createOrdinarySelectedReviewClient({ storage: memoryStorage(),
      locks: immediateLocks(), uuidFactory: () => REQUEST_ID,
      fetcher: async (_url, options) => {
        const request = JSON.parse(options.body);
        const response = groupResponse(request);
        const item = response.result.items[0];
        const reference = { kind: 'CANDIDATE', candidate_id: SECOND_CANDIDATE,
          concept_id: 'contact.event', evidence_span_id: EVIDENCE };
        change(reference);
        item.concept_id = 'process.disclosed_interest';
        item.current_value = { disclosure_date: null, interested_person: 'Jane Doe',
          interest_description: 'A disclosed interest.', process_relevance: 'Board process',
          source_characterisation: null, conditions: [], related_event_references: [reference] };
        item.original_selected_value_id = contentId('ordinary-draft-value', item.current_value);
        item.current_displayed_value_id = item.original_selected_value_id;
        item.checked_references = [{ field: 'related_event_references', index: 0,
          concept_id: 'contact.event', evidence_span_id: EVIDENCE }];
        return { status: 200, async json() { return response; } };
      } });
    await assert.rejects(client.prepareCreate({ job_id: JOB, mode: 'CALIBRATION',
      selected_candidate_ids: [CANDIDATE] }), /RESPONSE_INVALID/);
  }
});

test('correction replay transport binds a closed non-exact result to the exact request', async () => {
  const replayRequestId = '44444444-4444-4444-8444-444444444444';
  const input = { source_job_id: SOURCE_JOB, target_job_id: JOB,
    source_selected_review_batch_id: SOURCE_BATCH, target_selected_review_batch_id: BATCH,
    source_review_overlay_id: OVERLAY, replay_request_id: replayRequestId,
    expected_source_overlay_head_id: OVERLAY, expected_target_overlay_head_id: null };
  const result = { replay_issue_id: `correction-replay-issue:${'6'.repeat(64)}`,
    disposition: 'review_queue', replay_request_id: replayRequestId, reason: 'NO_EXACT_MATCH',
    match_count: 0, admission_lineage_match: true, source_review_overlay_id: OVERLAY,
    source_candidate_id: CANDIDATE, source_evidence_span_id: EVIDENCE,
    source_selected_review_batch_id: SOURCE_BATCH, target_selected_review_batch_id: BATCH };
  let sent;
  const client = createOrdinarySelectedReviewClient({ storage: memoryStorage(),
    locks: immediateLocks(), uuidFactory: () => REQUEST_ID, fetcher: async (_url, options) => {
      sent = JSON.parse(options.body);
      return { status: 200, async json() { return { state: 'READY', ordinary_analysis_job_id: JOB,
        analysis_snapshot_id: SNAPSHOT, result }; } };
    } });
  assert.deepEqual(await client.replayCorrection(input), result);
  assert.deepEqual(sent, { action: 'replay_correction', ...input });
  result.replay_request_id = '55555555-5555-4555-8555-555555555555';
  await assert.rejects(client.replayCorrection(input), /RESPONSE_INVALID/);
});

test('an uncertain correction replay cold-retries the exact saved request and keeps distinct source heads', async () => {
  const storage = memoryStorage();
  const sourceHead = `review-overlay:${'7'.repeat(64)}`;
  const sent = [];
  const identities = [REQUEST_ID, '22222222-2222-4222-8222-222222222222'];
  const base = { storage, locks: immediateLocks(), uuidFactory: () => identities.shift() };
  const input = { source_job_id: SOURCE_JOB, target_job_id: JOB,
    source_selected_review_batch_id: SOURCE_BATCH, target_selected_review_batch_id: BATCH,
    source_review_overlay_id: OVERLAY, expected_source_overlay_head_id: sourceHead,
    expected_target_overlay_head_id: null };
  const first = createOrdinarySelectedReviewClient({ ...base, fetcher: async (_url, options) => {
    sent.push(options.body); throw new Error('lost response');
  } });
  await assert.rejects(first.prepareReplay(input), /REQUEST_UNCERTAIN/);
  const pending = await first.readReplay({ target_job_id: JOB,
    target_selected_review_batch_id: BATCH });
  assert.equal(pending.operation.status, 'PENDING');
  const request = JSON.parse(pending.operation.request_json);
  assert.equal(request.replay_request_id, REQUEST_ID);
  assert.equal(request.source_review_overlay_id, OVERLAY);
  assert.equal(request.expected_source_overlay_head_id, sourceHead);
  assert.notEqual(request.source_review_overlay_id, request.expected_source_overlay_head_id);
  await assert.rejects(first.beginNewReplayIntent({ target_job_id: JOB,
    target_selected_review_batch_id: BATCH, expected_replay_request_id: REQUEST_ID }), /STATE_CHANGED/);

  const result = { replay_issue_id: `correction-replay-issue:${'6'.repeat(64)}`,
    disposition: 'review_queue', replay_request_id: REQUEST_ID, reason: 'NO_EXACT_MATCH',
    match_count: 0, admission_lineage_match: true, source_review_overlay_id: OVERLAY,
    source_candidate_id: CANDIDATE, source_evidence_span_id: EVIDENCE,
    source_selected_review_batch_id: SOURCE_BATCH, target_selected_review_batch_id: BATCH };
  const cold = createOrdinarySelectedReviewClient({ ...base, fetcher: async (_url, options) => {
    sent.push(options.body);
    const sentRequest = JSON.parse(options.body);
    return { status: 200, async json() { return { state: 'READY', ordinary_analysis_job_id: JOB,
      analysis_snapshot_id: SNAPSHOT, result: { ...result,
        replay_request_id: sentRequest.replay_request_id,
        source_review_overlay_id: sentRequest.source_review_overlay_id } }; } };
  } });
  assert.deepEqual(await cold.retryReplay({ target_job_id: JOB,
    target_selected_review_batch_id: BATCH }), result);
  assert.equal(sent[1], sent[0]);
  const acknowledged = await cold.readReplay({ target_job_id: JOB,
    target_selected_review_batch_id: BATCH });
  assert.equal(acknowledged.operation.status, 'ACKNOWLEDGED');
  assert.deepEqual(acknowledged.operation.acknowledgement, result);
  await cold.beginNewReplayIntent({ target_job_id: JOB, target_selected_review_batch_id: BATCH,
    expected_replay_request_id: REQUEST_ID });
  const ready = await cold.readReplay({ target_job_id: JOB, target_selected_review_batch_id: BATCH });
  assert.equal(ready.operation, null);
  assert.equal(ready.history.length, 1);
  const secondOverlay = `review-overlay:${'4'.repeat(64)}`;
  await cold.prepareReplay({ ...input, source_review_overlay_id: secondOverlay });
  const second = await cold.readReplay({ target_job_id: JOB, target_selected_review_batch_id: BATCH });
  assert.equal(second.operation.status, 'ACKNOWLEDGED');
  assert.equal(second.operation.replay_request_id, '22222222-2222-4222-8222-222222222222');
  assert.notEqual(second.operation.replay_request_id, second.history[0].replay_request_id);
  assert.equal(second.history[0].status, 'ACKNOWLEDGED');
});

test('correction replay rejects hostile bindings, reason counts and private reviewed values', async () => {
  const input = { source_job_id: SOURCE_JOB, target_job_id: JOB,
    source_selected_review_batch_id: SOURCE_BATCH, target_selected_review_batch_id: BATCH,
    source_review_overlay_id: OVERLAY, replay_request_id: REQUEST_ID,
    expected_source_overlay_head_id: OVERLAY, expected_target_overlay_head_id: null };
  const issue = { replay_issue_id: `correction-replay-issue:${'6'.repeat(64)}`,
    disposition: 'review_queue', replay_request_id: REQUEST_ID, reason: 'NO_EXACT_MATCH', match_count: 0,
    admission_lineage_match: true, source_review_overlay_id: OVERLAY,
    source_candidate_id: CANDIDATE, source_evidence_span_id: EVIDENCE,
    source_selected_review_batch_id: SOURCE_BATCH, target_selected_review_batch_id: BATCH };
  const replayed = { disposition: 'REPLAYED', replay_request_id: REQUEST_ID,
    source_selected_review_batch_id: SOURCE_BATCH, target_selected_review_batch_id: BATCH,
    source_review_overlay_id: OVERLAY, overlay: { review_overlay_id: `review-overlay:${'7'.repeat(64)}`,
      candidate_id: CANDIDATE, reviewed_revision_id: REVIEWED_REVISION, decision: 'EDIT',
      review_state: 'ACCEPTED', reviewed_value: { subject: 'Corrected' }, evidence_span_ids: [EVIDENCE],
      reviewed_at: '2026-09-06T15:00:00.000Z', reason: 'Saved correction.' } };
  for (const mutate of [
    value => { value.source_review_overlay_id = `review-overlay:${'8'.repeat(64)}`; },
    value => { value.reason = 'AMBIGUOUS_MATCH'; },
    value => { value.match_count = 1; },
    value => { value.source_selected_review_batch_id = BATCH; }
  ]) {
    const result = structuredClone(issue); mutate(result);
    const client = createOrdinarySelectedReviewClient({ storage: memoryStorage(), locks: immediateLocks(),
      uuidFactory: () => REQUEST_ID, fetcher: async () => ({ status: 200, async json() {
        return { state: 'READY', ordinary_analysis_job_id: JOB, analysis_snapshot_id: SNAPSHOT, result };
      } }) });
    await assert.rejects(client.replayCorrection(input), /RESPONSE_INVALID/);
  }
  replayed.overlay.reviewed_value = { subject: 'Corrected', nested: { reviewer_id: 'hidden' } };
  const client = createOrdinarySelectedReviewClient({ storage: memoryStorage(), locks: immediateLocks(),
    uuidFactory: () => REQUEST_ID, fetcher: async () => ({ status: 200, async json() {
      return { state: 'READY', ordinary_analysis_job_id: JOB, analysis_snapshot_id: SNAPSHOT,
        result: replayed };
    } }) });
  await assert.rejects(client.replayCorrection(input), /RESPONSE_INVALID/);
});

test('server-backed current decision metadata is closed and state-consistent', async () => {
  const changes = [
    decision => { decision.extra = true; },
    decision => { decision.decision = 'REJECT'; },
    decision => { decision.review_overlay_id = `review-overlay:${'x'.repeat(64)}`; },
    decision => { decision.reason = ''; },
    decision => { decision.reviewed_at = 'not-a-time'; }
  ];
  for (const change of changes) {
    const terminal = terminalGroupResponse();
    change(terminal.result.items[0].current_decision);
    const { client } = await createdClient({ fetcher: async (_url, options = {}) => {
      if (!options.method) return { status: 200, async json() { return terminal; } };
      return { status: 200, async json() {
        return groupResponse(JSON.parse(options.body));
      } };
    } });
    await assert.rejects(client.refreshBatch({ job_id: JOB,
      selected_review_batch_id: BATCH }), /RESPONSE_INVALID/);
  }
  const proposed = groupResponse({ mode: 'CALIBRATION', selected_candidate_ids: [CANDIDATE] });
  proposed.result.store_version = 2;
  proposed.result.items[0].current_decision = terminalGroupResponse()
    .result.items[0].current_decision;
  const { client } = await createdClient({ fetcher: async (_url, options = {}) => {
    if (!options.method) return { status: 200, async json() { return proposed; } };
    return { status: 200, async json() { return groupResponse(JSON.parse(options.body)); } };
  } });
  await assert.rejects(client.refreshBatch({ job_id: JOB,
    selected_review_batch_id: BATCH }), /RESPONSE_INVALID/);
});

test('a pre-change cached group upgrades without losing pending or later draft text', async () => {
  const storage = memoryStorage();
  const terminal = terminalGroupResponse();
  let decisionRequest = null;
  const ids = [REQUEST_ID, '22222222-2222-4222-8222-222222222222'];
  const client = createOrdinarySelectedReviewClient({ storage, locks: immediateLocks(),
    uuidFactory: () => ids.shift(), fetcher: async (_url, options = {}) => {
      if (!options.method) return { status: 200, async json() { return terminal; } };
      const request = JSON.parse(options.body);
      if (request.action === 'create_batch') {
        return { status: 200, async json() { return groupResponse(request); } };
      }
      decisionRequest = request;
      throw new Error('saved request remains pending');
    } });
  await client.prepareCreate({ job_id: JOB, mode: 'CALIBRATION', selected_candidate_ids: [CANDIDATE] });
  const scope = { job_id: JOB, selected_review_batch_id: BATCH, candidate_id: CANDIDATE };
  await client.refreshBatch({ job_id: JOB, selected_review_batch_id: BATCH });
  await client.updateDraft({ ...scope, expected_draft_revision: 0,
    draft: { decision: 'DEFER', reason: 'Exact pending replacement.', edited_value: null } });
  await assert.rejects(client.prepareDecision({ ...scope, expected_draft_revision: 1,
    revision_intent: 'REPLACE_TERMINAL' }), /REQUEST_UNCERTAIN/);
  await client.updateDraft({ ...scope, expected_draft_revision: 1,
    draft: { decision: 'DEFER', reason: 'Later unsent note.', edited_value: null } });
  const key = [...storage.values.keys()].find(value => value.includes(':batch:'));
  const legacy = JSON.parse(storage.getItem(key));
  delete legacy.server_view.items[0].current_decision;
  storage.setItem(key, JSON.stringify(legacy));

  const upgraded = await client.refreshBatch({ job_id: JOB, selected_review_batch_id: BATCH });
  assert.deepEqual(upgraded.server_view.items[0].current_decision,
    terminal.result.items[0].current_decision);
  assert.equal(upgraded.candidates[0].operation.status, 'PENDING');
  assert.equal(upgraded.candidates[0].operation.request_json, JSON.stringify(decisionRequest));
  assert.equal(upgraded.candidates[0].draft.reason, 'Later unsent note.');
  assert.equal(upgraded.candidates[0].operation.captured_draft_revision, 1);
  assert.equal(upgraded.candidates[0].draft_revision, 2);
});

test('an explicit null current decision cannot gain metadata at the same store version', async () => {
  const storage = memoryStorage();
  const withoutDecision = terminalGroupResponse();
  withoutDecision.result.items[0].current_decision = null;
  let refreshed = withoutDecision;
  const client = createOrdinarySelectedReviewClient({ storage, locks: immediateLocks(),
    uuidFactory: () => REQUEST_ID, fetcher: async (_url, options = {}) => {
      if (!options.method) return { status: 200, async json() { return refreshed; } };
      return { status: 200, async json() { return groupResponse(JSON.parse(options.body)); } };
    } });
  await client.prepareCreate({ job_id: JOB, mode: 'CALIBRATION', selected_candidate_ids: [CANDIDATE] });
  const scope = { job_id: JOB, selected_review_batch_id: BATCH };
  await client.refreshBatch(scope);
  refreshed = terminalGroupResponse();
  await assert.rejects(client.refreshBatch(scope), /STALE_RESPONSE/);
  assert.equal((await client.readBatch(scope)).server_view.items[0].current_decision, null);
});

function replacementDecisionResponse(request) {
  const finalOverlay = `review-overlay:${'7'.repeat(64)}`;
  const reconsiderationOverlay = `review-overlay:${'6'.repeat(64)}`;
  return { state: 'READY', ordinary_analysis_job_id: JOB, analysis_snapshot_id: SNAPSHOT,
    result: { decision_request_id: request.decision_request_id,
      selected_review_batch_id: request.selected_review_batch_id, candidate_id: request.candidate_id,
      reconsideration_overlay: {
        review_overlay_id: reconsiderationOverlay,
        reviewed_revision_id: request.expected_displayed_revision_id,
        review_state: 'PROPOSED', decision: 'RECONSIDER',
        reviewed_at: '2026-09-06T15:02:00.000Z',
        reason: 'Replaced by a later explicit selected-review decision.',
        reconsidered_review_overlay_id: request.expected_overlay_head_id
      },
      overlay: { review_overlay_id: finalOverlay,
        reviewed_revision_id: `reviewed-revision:${'8'.repeat(64)}`,
        review_state: request.decision === 'REJECT' ? 'REJECTED'
          : request.decision === 'DEFER' ? 'DEFERRED' : 'ACCEPTED',
        decision: request.decision,
        reviewed_value: request.decision === 'EDIT' ? request.edited_value : structuredClone(INITIAL_VALUE),
        evidence_span_ids: [EVIDENCE], reviewed_at: '2026-09-06T15:02:00.000Z',
        reason: request.reason } } };
}

test('a create request is saved before transport and an uncertain retry uses the same bytes', async () => {
  const storage = memoryStorage();
  const sent = [];
  const client = createOrdinarySelectedReviewClient({ storage, locks: immediateLocks(),
    uuidFactory: () => REQUEST_ID, fetcher: async (_url, options) => {
      sent.push(options.body);
      assert.equal(storage.values.size, 1);
      throw new Error('connection lost');
    } });
  const input = { job_id: JOB, mode: 'CALIBRATION', selected_candidate_ids: [CANDIDATE] };
  await assert.rejects(client.prepareCreate(input), /REQUEST_UNCERTAIN/);
  const before = [...storage.values.values()][0];
  await assert.rejects(client.retryCreate({ job_id: JOB }), /REQUEST_UNCERTAIN/);
  assert.equal(sent.length, 2);
  assert.equal(sent[1], sent[0]);
  assert.equal([...storage.values.values()][0], before);
  assert.equal(JSON.parse(sent[0]).request_id, REQUEST_ID);
});

test('create acknowledgement saves the batch first and retry completes an interrupted acknowledgement', async () => {
  const base = memoryStorage();
  let writes = 0;
  let interrupt = true;
  const storage = { ...base, setItem(key, value) {
    writes++;
    if (interrupt && writes === 3) throw new Error('quota after batch save');
    base.setItem(key, value);
  } };
  const bodies = [];
  const client = createOrdinarySelectedReviewClient({ storage, locks: immediateLocks(),
    uuidFactory: () => REQUEST_ID, fetcher: async (_url, options) => {
      bodies.push(options.body);
      return { status: 200, async json() { return groupResponse(JSON.parse(options.body)); } };
    } });
  await assert.rejects(client.prepareCreate({ job_id: JOB, mode: 'CALIBRATION',
    selected_candidate_ids: [CANDIDATE] }), /STORAGE_WRITE_FAILED/);
  const firstBatch = await client.readBatch({ job_id: JOB, selected_review_batch_id: BATCH });
  assert.equal(firstBatch.candidates[0].candidate_id, CANDIDATE);
  interrupt = false;
  const result = await client.retryCreate({ job_id: JOB });
  assert.equal(result.selected_review_batch_id, BATCH);
  assert.equal(bodies[1], bodies[0]);
  assert.deepEqual(await client.readBatch({ job_id: JOB, selected_review_batch_id: BATCH }), firstBatch);
  assert.equal((await client.readCreate({ job_id: JOB })).status, 'ACKNOWLEDGED');
});

test('draft autosave merges different candidates and refuses a stale same-candidate tab', async () => {
  const { client, options } = await createdClient({ candidates: [CANDIDATE, SECOND_CANDIDATE] });
  const otherTab = createOrdinarySelectedReviewClient(options);
  const scope = { job_id: JOB, selected_review_batch_id: BATCH };
  const initial = await client.readBatch(scope);
  assert.equal(initial.candidates[0].draft_revision, 0);
  await client.updateDraft({ ...scope, candidate_id: CANDIDATE, expected_draft_revision: 0,
    draft: { decision: 'DEFER', reason: 'First tab text.', edited_value: null } });
  await otherTab.updateDraft({ ...scope, candidate_id: SECOND_CANDIDATE, expected_draft_revision: 0,
    draft: { decision: 'REJECT', reason: 'Independent item.', edited_value: null } });
  await assert.rejects(otherTab.updateDraft({ ...scope, candidate_id: CANDIDATE,
    expected_draft_revision: 0,
    draft: { decision: 'DEFER', reason: 'Second tab unsaved text.', edited_value: null } }),
  /CROSS_TAB_CONFLICT/);
  const saved = await client.readBatch(scope);
  assert.deepEqual(saved.candidates.map(row => row.draft.reason), ['First tab text.', 'Independent item.']);
  assert.deepEqual(await client.readBatch({ job_id: JOB,
    selected_review_batch_id: `ordinary-selected-review-batch:${'9'.repeat(64)}` }), null);
});

test('an uncertain decision retries exact saved bytes and an old acknowledgement preserves later text', async () => {
  const storage = memoryStorage();
  let resolveFirst;
  let decisionCalls = 0;
  const bodies = [];
  const fetcher = async (_url, options) => {
    const request = JSON.parse(options.body);
    if (request.action === 'create_batch') {
      return { status: 200, async json() { return groupResponse(request); } };
    }
    decisionCalls++;
    bodies.push(options.body);
    if (decisionCalls === 1) return new Promise(resolve => { resolveFirst = resolve; });
    if (decisionCalls === 2) throw new Error('connection lost');
    return { status: 200, async json() { return decisionResponse(request); } };
  };
  const ids = [REQUEST_ID, '22222222-2222-4222-8222-222222222222'];
  const client = createOrdinarySelectedReviewClient({ storage, locks: immediateLocks(), fetcher,
    uuidFactory: () => ids.shift() });
  await client.prepareCreate({ job_id: JOB, mode: 'CALIBRATION', selected_candidate_ids: [CANDIDATE] });
  const scope = { job_id: JOB, selected_review_batch_id: BATCH };
  await client.updateDraft({ ...scope, candidate_id: CANDIDATE, expected_draft_revision: 0,
    draft: { decision: 'DEFER', reason: 'First saved note.', edited_value: null } });
  const submitting = client.prepareDecision({ ...scope, candidate_id: CANDIDATE,
    expected_draft_revision: 1 });
  while (!resolveFirst) await new Promise(resolve => setImmediate(resolve));
  assert.equal((await client.readBatch(scope)).candidates[0].operation.status, 'PENDING');
  await client.updateDraft({ ...scope, candidate_id: CANDIDATE, expected_draft_revision: 1,
    draft: { decision: 'DEFER', reason: 'Later unsaved note.', edited_value: null } });
  resolveFirst(Promise.reject(new Error('connection lost')));
  await assert.rejects(submitting, /REQUEST_UNCERTAIN/);
  await assert.rejects(client.retryPending({ ...scope, candidate_id: CANDIDATE }), /REQUEST_UNCERTAIN/);
  const acknowledgement = await client.retryPending({ ...scope, candidate_id: CANDIDATE });
  assert.equal(acknowledgement.decision_request_id, '22222222-2222-4222-8222-222222222222');
  assert.equal(bodies[2], bodies[1]);
  assert.equal(bodies[1], bodies[0]);
  const saved = await client.readBatch(scope);
  assert.equal(saved.candidates[0].draft.reason, 'Later unsaved note.');
  assert.equal(saved.candidates[0].draft_revision, 2);
  assert.equal(saved.candidates[0].operation.status, 'ACKNOWLEDGED');
  assert.equal(saved.candidates[0].operation.captured_draft_revision, 1);
});

test('a terminal changed-value edit persists one exact replacement request and paired acknowledgement', async () => {
  const storage = memoryStorage();
  const ids = [REQUEST_ID, '22222222-2222-4222-8222-222222222222',
    '33333333-3333-4333-8333-333333333333'];
  const bodies = [];
  let terminal = false;
  const options = { storage, locks: immediateLocks(), uuidFactory: () => ids.shift(),
    fetcher: async (_url, options = {}) => {
      if (!options.method) return { status: 200, async json() { return terminalGroupResponse(); } };
      const request = JSON.parse(options.body);
      bodies.push(options.body);
      if (request.action === 'create_batch') {
        return { status: 200, async json() { return groupResponse(request); } };
      }
      if (!terminal) {
        terminal = true;
        return { status: 200, async json() { return decisionResponse(request); } };
      }
      return { status: 200, async json() { return replacementDecisionResponse(request); } };
    } };
  const client = createOrdinarySelectedReviewClient(options);
  await client.prepareCreate({ job_id: JOB, mode: 'CALIBRATION', selected_candidate_ids: [CANDIDATE] });
  const scope = { job_id: JOB, selected_review_batch_id: BATCH, candidate_id: CANDIDATE };
  await client.updateDraft({ ...scope, expected_draft_revision: 0,
    draft: { decision: 'ACCEPT', reason: 'Initial decision.', edited_value: null } });
  await client.prepareDecision({ ...scope, expected_draft_revision: 1 });
  await client.refreshBatch({ job_id: JOB, selected_review_batch_id: BATCH });
  const edited = { subject: 'Corrected terminal value.' };
  await client.updateDraft({ ...scope, expected_draft_revision: 1,
    draft: { decision: 'EDIT', reason: 'Later correction.', edited_value: edited } });
  const acknowledgement = await client.prepareDecision({ ...scope, expected_draft_revision: 2,
    revision_intent: 'REPLACE_TERMINAL' });

  const request = JSON.parse(bodies.at(-1));
  assert.equal(request.revision_intent, 'REPLACE_TERMINAL');
  assert.equal(request.expected_displayed_revision_id, REVIEWED_REVISION);
  assert.equal(request.expected_displayed_value_id, VALUE);
  assert.equal(request.expected_overlay_head_id, OVERLAY);
  assert.deepEqual(request.edited_value, edited);
  assert.deepEqual(acknowledgement, replacementDecisionResponse(request).result);
  const cold = createOrdinarySelectedReviewClient({ ...options, uuidFactory: () => {
    throw new Error('must not mint');
  } });
  const saved = await cold.readBatch({ job_id: JOB, selected_review_batch_id: BATCH });
  assert.equal(saved.candidates[0].operation.status, 'ACKNOWLEDGED');
  assert.deepEqual(saved.candidates[0].operation.acknowledgement, acknowledgement);
  assert.equal(saved.candidates[0].operation_history.at(-1).acknowledgement.overlay.reason,
    'Initial decision.');
});

test('replacement acknowledgement validation refuses a missing, changed or extra pair', async t => {
  const changes = [
    ['missing reconsideration', result => { delete result.reconsideration_overlay; }],
    ['extra reconsideration data', result => { result.reconsideration_overlay.extra = true; }],
    ['wrong displayed revision', result => {
      result.reconsideration_overlay.reviewed_revision_id = `reviewed-revision:${'9'.repeat(64)}`;
    }],
    ['different timestamp', result => {
      result.reconsideration_overlay.reviewed_at = '2026-09-06T15:03:00.000Z';
    }],
    ['changed mechanical reason', result => {
      result.reconsideration_overlay.reason = 'Changed history.';
    }],
    ['target is the reconsideration', result => {
      result.reconsideration_overlay.reconsidered_review_overlay_id
        = result.reconsideration_overlay.review_overlay_id;
    }],
    ['same reconsideration and final ID', result => {
      result.reconsideration_overlay.review_overlay_id = result.overlay.review_overlay_id;
    }]
  ];
  for (const [name, change] of changes) {
    await t.test(name, async () => {
      const storage = memoryStorage();
      const ids = [REQUEST_ID, '22222222-2222-4222-8222-222222222222'];
      const client = createOrdinarySelectedReviewClient({ storage, locks: immediateLocks(),
        uuidFactory: () => ids.shift(), fetcher: async (_url, options) => {
          const request = JSON.parse(options.body);
          if (request.action === 'create_batch') {
            return { status: 200, async json() { return terminalGroupResponse(); } };
          }
          const response = replacementDecisionResponse(request);
          change(response.result);
          return { status: 200, async json() { return response; } };
        } });
      await client.prepareCreate({ job_id: JOB, mode: 'CALIBRATION',
        selected_candidate_ids: [CANDIDATE] });
      const scope = { job_id: JOB, selected_review_batch_id: BATCH, candidate_id: CANDIDATE };
      await client.updateDraft({ ...scope, expected_draft_revision: 0,
        draft: { decision: 'EDIT', reason: 'Replacement.',
          edited_value: { subject: 'Changed value.' } } });
      await assert.rejects(client.prepareDecision({ ...scope, expected_draft_revision: 1,
        revision_intent: 'REPLACE_TERMINAL' }), /RESPONSE_INVALID/);
      assert.equal((await client.readBatch({ job_id: JOB,
        selected_review_batch_id: BATCH })).candidates[0].operation.status, 'PENDING');
    });
  }
});

test('a replacement body loss cold-retries exact bytes and preserves later unsent text', async () => {
  const storage = memoryStorage();
  const ids = [REQUEST_ID, '22222222-2222-4222-8222-222222222222',
    '33333333-3333-4333-8333-333333333333'];
  const replacementBodies = [];
  let terminal = false;
  let loseBody = true;
  const fetcher = async (_url, options = {}) => {
    if (!options.method) return { status: 200, async json() { return terminalGroupResponse(); } };
    const request = JSON.parse(options.body);
    if (request.action === 'create_batch') {
      return { status: 200, async json() { return groupResponse(request); } };
    }
    if (!terminal) {
      terminal = true;
      return { status: 200, async json() { return decisionResponse(request); } };
    }
    replacementBodies.push(options.body);
    if (loseBody) {
      loseBody = false;
      return { status: 200, async json() { throw new Error('body lost'); } };
    }
    return { status: 200, async json() { return replacementDecisionResponse(request); } };
  };
  const options = { storage, locks: immediateLocks(), fetcher, uuidFactory: () => ids.shift() };
  const client = createOrdinarySelectedReviewClient(options);
  await client.prepareCreate({ job_id: JOB, mode: 'CALIBRATION', selected_candidate_ids: [CANDIDATE] });
  const scope = { job_id: JOB, selected_review_batch_id: BATCH, candidate_id: CANDIDATE };
  await client.updateDraft({ ...scope, expected_draft_revision: 0,
    draft: { decision: 'ACCEPT', reason: 'Initial decision.', edited_value: null } });
  await client.prepareDecision({ ...scope, expected_draft_revision: 1 });
  await client.refreshBatch({ job_id: JOB, selected_review_batch_id: BATCH });
  await client.updateDraft({ ...scope, expected_draft_revision: 1,
    draft: { decision: 'EDIT', reason: 'Captured replacement.',
      edited_value: { subject: 'Captured value.' } } });
  await assert.rejects(client.prepareDecision({ ...scope, expected_draft_revision: 2,
    revision_intent: 'REPLACE_TERMINAL' }), /RESPONSE_INVALID/);
  await client.updateDraft({ ...scope, expected_draft_revision: 2,
    draft: { decision: 'EDIT', reason: 'Later unsent text.',
      edited_value: { subject: 'Later unsent value.' } } });

  const cold = createOrdinarySelectedReviewClient({ ...options,
    uuidFactory: () => { throw new Error('must not mint'); } });
  const acknowledgement = await cold.retryPending(scope);
  assert.equal(replacementBodies.length, 2);
  assert.equal(replacementBodies[1], replacementBodies[0]);
  assert.deepEqual(acknowledgement,
    replacementDecisionResponse(JSON.parse(replacementBodies[0])).result);
  const saved = await cold.readBatch({ job_id: JOB, selected_review_batch_id: BATCH });
  assert.equal(saved.candidates[0].draft_revision, 3);
  assert.equal(saved.candidates[0].operation.captured_draft_revision, 2);
  assert.equal(saved.candidates[0].draft.reason, 'Later unsent text.');
  assert.deepEqual(saved.candidates[0].draft.edited_value, { subject: 'Later unsent value.' });
});

test('replacement intent is required only for terminal state and cannot change a pending request', async () => {
  const storage = memoryStorage();
  const ids = [REQUEST_ID, '22222222-2222-4222-8222-222222222222',
    '33333333-3333-4333-8333-333333333333', '44444444-4444-4444-8444-444444444444',
    '55555555-5555-4555-8555-555555555555'];
  let calls = 0;
  const client = createOrdinarySelectedReviewClient({ storage, locks: immediateLocks(),
    uuidFactory: () => ids.shift(), fetcher: async (_url, options) => {
      calls++;
      const request = JSON.parse(options.body);
      if (request.action === 'create_batch') {
        return { status: 200, async json() { return terminalGroupResponse(); } };
      }
      throw new Error('leave pending');
    } });
  await client.prepareCreate({ job_id: JOB, mode: 'CALIBRATION', selected_candidate_ids: [CANDIDATE] });
  const scope = { job_id: JOB, selected_review_batch_id: BATCH, candidate_id: CANDIDATE };
  await client.updateDraft({ ...scope, expected_draft_revision: 0,
    draft: { decision: 'DEFER', reason: 'Terminal replacement.', edited_value: null } });
  await assert.rejects(client.prepareDecision({ ...scope, expected_draft_revision: 1 }),
    /DECISION_STATE_INVALID/);
  await assert.rejects(client.prepareDecision({ ...scope, expected_draft_revision: 1,
    revision_intent: 'REPLACE_TERMINAL' }), /REQUEST_UNCERTAIN/);
  const before = await client.readBatch({ job_id: JOB, selected_review_batch_id: BATCH });
  await assert.rejects(client.prepareDecision({ ...scope, expected_draft_revision: 1 }),
    /DECISION_STATE_INVALID/);
  await assert.rejects(client.prepareDecision({ ...scope, expected_draft_revision: 1,
    revision_intent: 'REPLACE_TERMINAL' }), /DECISION_PENDING/);
  assert.deepEqual(await client.readBatch({ job_id: JOB, selected_review_batch_id: BATCH }), before);
  assert.equal(calls, 2);

  const proposed = await createdClient();
  const proposedScope = { job_id: JOB, selected_review_batch_id: BATCH, candidate_id: CANDIDATE };
  await proposed.client.updateDraft({ ...proposedScope, expected_draft_revision: 0,
    draft: { decision: 'DEFER', reason: 'Initial decision.', edited_value: null } });
  await assert.rejects(proposed.client.prepareDecision({ ...proposedScope, expected_draft_revision: 1,
    revision_intent: 'REPLACE_TERMINAL' }), /DECISION_STATE_INVALID/);

  const missingHead = await createdClient({ fetcher: async (_url, options) => {
    const request = JSON.parse(options.body);
    const response = terminalGroupResponse();
    response.result.overlay_head_id = null;
    return { status: 200, async json() { return response; } };
  } });
  await missingHead.client.updateDraft({ ...proposedScope, expected_draft_revision: 0,
    draft: { decision: 'DEFER', reason: 'Missing terminal head.', edited_value: null } });
  await assert.rejects(missingHead.client.prepareDecision({ ...proposedScope, expected_draft_revision: 1,
    revision_intent: 'REPLACE_TERMINAL' }), /DECISION_STATE_INVALID/);
});

test('one pending replacement blocks another candidate decision but permits later draft text', async () => {
  const storage = memoryStorage();
  const ids = [REQUEST_ID, '22222222-2222-4222-8222-222222222222',
    '33333333-3333-4333-8333-333333333333'];
  let decisionCalls = 0;
  const client = createOrdinarySelectedReviewClient({ storage, locks: immediateLocks(),
    uuidFactory: () => ids.shift(), fetcher: async (_url, options) => {
      const request = JSON.parse(options.body);
      if (request.action === 'create_batch') {
        return { status: 200, async json() {
          return terminalGroupResponse([CANDIDATE, SECOND_CANDIDATE]);
        } };
      }
      decisionCalls++;
      throw new Error('leave pending');
    } });
  await client.prepareCreate({ job_id: JOB, mode: 'CALIBRATION',
    selected_candidate_ids: [CANDIDATE, SECOND_CANDIDATE] });
  const scope = { job_id: JOB, selected_review_batch_id: BATCH };
  for (const candidate_id of [CANDIDATE, SECOND_CANDIDATE]) {
    await client.updateDraft({ ...scope, candidate_id, expected_draft_revision: 0,
      draft: { decision: 'DEFER', reason: 'Replacement draft.', edited_value: null } });
  }
  await assert.rejects(client.prepareDecision({ ...scope, candidate_id: CANDIDATE,
    expected_draft_revision: 1, revision_intent: 'REPLACE_TERMINAL' }), /REQUEST_UNCERTAIN/);
  await client.updateDraft({ ...scope, candidate_id: CANDIDATE, expected_draft_revision: 1,
    draft: { decision: 'DEFER', reason: 'Later unsent text.', edited_value: null } });
  await assert.rejects(client.prepareDecision({ ...scope, candidate_id: SECOND_CANDIDATE,
    expected_draft_revision: 1, revision_intent: 'REPLACE_TERMINAL' }), /DECISION_PENDING/);
  assert.equal(decisionCalls, 1);
  const saved = await client.readBatch({ job_id: JOB, selected_review_batch_id: BATCH });
  assert.equal(saved.candidates[0].draft.reason, 'Later unsent text.');
  assert.equal(saved.candidates[1].operation, null);
});

test('a conflict keeps the exact request and edited draft until explicit new intent', async () => {
  const storage = memoryStorage();
  const sent = [];
  const client = createOrdinarySelectedReviewClient({ storage, locks: immediateLocks(),
    uuidFactory: (() => {
      const ids = [REQUEST_ID, '22222222-2222-4222-8222-222222222222'];
      return () => ids.shift();
    })(), fetcher: async (_url, options) => {
      const request = JSON.parse(options.body);
      if (request.action === 'create_batch') {
        return { status: 200, async json() { return groupResponse(request); } };
      }
      sent.push(options.body);
      return { status: 409, async json() { return { error: 'review_changed' }; } };
    } });
  await client.prepareCreate({ job_id: JOB, mode: 'CALIBRATION', selected_candidate_ids: [CANDIDATE] });
  const scope = { job_id: JOB, selected_review_batch_id: BATCH };
  const edited = { subject: 'Exact lawyer edit', details: ['retain this'] };
  await client.updateDraft({ ...scope, candidate_id: CANDIDATE, expected_draft_revision: 0,
    draft: { decision: 'EDIT', reason: 'Retain this note.', edited_value: edited } });
  await assert.rejects(client.prepareDecision({ ...scope, candidate_id: CANDIDATE,
    expected_draft_revision: 1 }), /REBASE_REQUIRED/);
  const conflicted = await client.readBatch(scope);
  assert.equal(conflicted.candidates[0].operation.status, 'REBASE_REQUIRED');
  assert.equal(conflicted.candidates[0].operation.request_json, sent[0]);
  assert.deepEqual(conflicted.candidates[0].draft.edited_value, edited);
  await assert.rejects(client.retryPending({ ...scope, candidate_id: CANDIDATE }),
    /DECISION_NOT_PENDING/);
  await client.beginNewIntent({ ...scope, candidate_id: CANDIDATE,
    expected_decision_request_id: '22222222-2222-4222-8222-222222222222' });
  const next = await client.readBatch(scope);
  assert.equal(next.candidates[0].operation, null);
  assert.equal(next.candidates[0].operation_history[0].request_json, sent[0]);
  assert.equal(next.candidates[0].operation_history[0].status, 'REBASE_REQUIRED');
  assert.equal(next.candidates[0].draft.reason, 'Retain this note.');
  assert.deepEqual(next.candidates[0].draft.edited_value, edited);
});

test('refresh and storage events update only the exact job and batch without clearing drafts', async () => {
  const storage = memoryStorage();
  let refreshed = null;
  const fetcher = async (_url, options = {}) => {
    if (options.method === 'POST') {
      const request = JSON.parse(options.body);
      return { status: 200, async json() { return groupResponse(request); } };
    }
    return { status: 200, async json() { return refreshed; } };
  };
  const client = createOrdinarySelectedReviewClient({ storage, locks: immediateLocks(), fetcher,
    uuidFactory: () => REQUEST_ID });
  await client.prepareCreate({ job_id: JOB, mode: 'CALIBRATION', selected_candidate_ids: [CANDIDATE] });
  const scope = { job_id: JOB, selected_review_batch_id: BATCH };
  await client.updateDraft({ ...scope, candidate_id: CANDIDATE, expected_draft_revision: 0,
    draft: { decision: 'DEFER', reason: 'Keep this draft.', edited_value: null } });
  refreshed = groupResponse({ job_id: JOB, mode: 'CALIBRATION', selected_candidate_ids: [CANDIDATE] });
  refreshed.result.store_version = 2;
  refreshed.result.overlay_head_id = OVERLAY;
  refreshed.result.items[0].current_displayed_revision_id = REVIEWED_REVISION;
  refreshed.result.items[0].current_review_state = 'DEFERRED';
  refreshed.result.items[0].current_decision = { review_overlay_id: OVERLAY, decision: 'DEFER',
    reason: 'Saved server deferral.', reviewed_at: '2026-09-06T15:00:00.000Z' };
  const next = await client.refreshBatch(scope);
  assert.equal(next.server_view.store_version, 2);
  assert.equal(next.candidates[0].draft.reason, 'Keep this draft.');

  let eventHandler;
  let events = 0;
  const target = { addEventListener(name, callback) { assert.equal(name, 'storage'); eventHandler = callback; },
    removeEventListener(name, callback) { assert.equal(name, 'storage'); assert.equal(callback, eventHandler); } };
  const unsubscribe = client.subscribe(scope, () => { events++; }, target);
  eventHandler({ key: 'unrelated' });
  eventHandler({ key: [...storage.values.keys()].find(key => key.includes(':batch:')) });
  assert.equal(events, 1);
  unsubscribe();
});

test('a late EDIT acknowledgement cannot replace a newer refreshed server view', async () => {
  const storage = memoryStorage();
  let resolveDecision;
  let refreshed;
  const fetcher = async (_url, options = {}) => {
    if (options.method === 'POST') {
      const request = JSON.parse(options.body);
      if (request.action === 'create_batch') {
        return { status: 200, async json() { return groupResponse(request); } };
      }
      return new Promise(resolve => { resolveDecision = () => resolve({ status: 200,
        async json() { return decisionResponse(request); } }); });
    }
    return { status: 200, async json() { return refreshed; } };
  };
  const ids = [REQUEST_ID, '22222222-2222-4222-8222-222222222222'];
  const client = createOrdinarySelectedReviewClient({ storage, locks: immediateLocks(), fetcher,
    uuidFactory: () => ids.shift() });
  await client.prepareCreate({ job_id: JOB, mode: 'CALIBRATION', selected_candidate_ids: [CANDIDATE] });
  const scope = { job_id: JOB, selected_review_batch_id: BATCH };
  const edited = { subject: 'Edited by this tab' };
  await client.updateDraft({ ...scope, candidate_id: CANDIDATE, expected_draft_revision: 0,
    draft: { decision: 'EDIT', reason: 'Exact edit.', edited_value: edited } });
  const submitting = client.prepareDecision({ ...scope, candidate_id: CANDIDATE,
    expected_draft_revision: 1 });
  await new Promise(resolve => setImmediate(resolve));
  refreshed = groupResponse({ job_id: JOB, mode: 'CALIBRATION', selected_candidate_ids: [CANDIDATE] });
  refreshed.result.store_version = 3;
  refreshed.result.overlay_head_id = `review-overlay:${'8'.repeat(64)}`;
  refreshed.result.items[0].current_displayed_revision_id = `reviewed-revision:${'7'.repeat(64)}`;
  refreshed.result.items[0].current_value = { subject: 'Newer server value' };
  refreshed.result.items[0].current_displayed_value_id = contentId('ordinary-draft-value',
    refreshed.result.items[0].current_value);
  refreshed.result.items[0].current_review_state = 'DEFERRED';
  refreshed.result.items[0].current_decision = {
    review_overlay_id: refreshed.result.overlay_head_id, decision: 'DEFER',
    reason: 'Newer server decision.', reviewed_at: '2026-09-06T15:01:00.000Z'
  };
  await client.refreshBatch(scope);
  resolveDecision();
  await submitting;
  const saved = await client.readBatch(scope);
  assert.equal(saved.server_view.store_version, 3);
  assert.equal(saved.server_view.items[0].current_displayed_value_id,
    contentId('ordinary-draft-value', { subject: 'Newer server value' }));
  assert.deepEqual(saved.server_view.items[0].current_value, { subject: 'Newer server value' });
  assert.deepEqual(saved.candidates[0].draft.edited_value, edited);
  assert.equal(saved.candidates[0].operation.status, 'ACKNOWLEDGED');
});

test('a new selection requires an explicit action and retains the prior batch state', async () => {
  const storage = memoryStorage();
  const ids = [REQUEST_ID, '22222222-2222-4222-8222-222222222222'];
  let creates = 0;
  const client = createOrdinarySelectedReviewClient({ storage, locks: immediateLocks(),
    uuidFactory: () => ids.shift(), fetcher: async (_url, options) => {
      const request = JSON.parse(options.body);
      const response = groupResponse(request);
      if (++creates === 2) response.result.selected_review_batch_id = SECOND_BATCH;
      return { status: 200, async json() { return response; } };
    } });
  await client.prepareCreate({ job_id: JOB, mode: 'CALIBRATION', selected_candidate_ids: [CANDIDATE] });
  await assert.rejects(client.prepareCreate({ job_id: JOB, mode: 'EXCEPTION',
    selected_candidate_ids: [SECOND_CANDIDATE] }), /CREATE_EXISTS/);
  await client.beginNewSelection({ job_id: JOB, expected_selected_review_batch_id: BATCH });
  await client.prepareCreate({ job_id: JOB, mode: 'EXCEPTION',
    selected_candidate_ids: [SECOND_CANDIDATE] });
  assert.equal((await client.readCreate({ job_id: JOB })).selected_review_batch_id, SECOND_BATCH);
  assert.equal((await client.readBatch({ job_id: JOB,
    selected_review_batch_id: BATCH })).candidates[0].candidate_id, CANDIDATE);
  assert.equal((await client.readBatch({ job_id: JOB,
    selected_review_batch_id: SECOND_BATCH })).candidates[0].candidate_id, SECOND_CANDIDATE);
});

test('a later identical selection cannot reuse an archived batch identity', async () => {
  const storage = memoryStorage();
  const secondRequestId = '22222222-2222-4222-8222-222222222222';
  const ids = [REQUEST_ID, secondRequestId];
  const client = createOrdinarySelectedReviewClient({ storage, locks: immediateLocks(),
    uuidFactory: () => ids.shift(), fetcher: async (_url, options) => {
      const request = JSON.parse(options.body);
      return { status: 200, async json() { return groupResponse(request); } };
    } });
  const input = { job_id: JOB, mode: 'CALIBRATION', selected_candidate_ids: [CANDIDATE] };
  await client.prepareCreate(input);
  await client.beginNewSelection({ job_id: JOB, expected_selected_review_batch_id: BATCH });
  const batchKey = [...storage.values.keys()].find(key => key.includes(':batch:v1:'));
  const batchBytes = storage.values.get(batchKey);
  const archived = await client.readCreate({ job_id: JOB });
  await assert.rejects(client.prepareCreate(input), /STATE_CHANGED|RESPONSE_INVALID/);
  const pending = await client.readCreate({ job_id: JOB });
  assert.equal(pending.status, 'PENDING');
  assert.equal(pending.request_id, secondRequestId);
  assert.equal(JSON.parse(pending.request_json).request_id, secondRequestId);
  assert.deepEqual(pending.history, archived.history);
  assert.equal(storage.values.get(batchKey), batchBytes);
});

test('cold create history rejects two acknowledged requests bound to one batch', async () => {
  const storage = memoryStorage();
  const { client } = await createdClient({ storage });
  await client.beginNewSelection({ job_id: JOB, expected_selected_review_batch_id: BATCH });
  const [key, text] = [...storage.values.entries()].find(([candidate]) => candidate.includes(':create:v1:'));
  const record = JSON.parse(text);
  const secondRequestId = '22222222-2222-4222-8222-222222222222';
  const secondRequest = { ...JSON.parse(record.request_json), request_id: secondRequestId };
  const second = { status: 'ACKNOWLEDGED', request_id: secondRequestId,
    request_json: JSON.stringify(secondRequest), selected_review_batch_id: BATCH };
  record.history.push(second);
  Object.assign(record, second, { status: 'READY_FOR_NEW_SELECTION' });
  storage.values.set(key, JSON.stringify(record));
  const before = new Map(storage.values);
  await assert.rejects(client.readCreate({ job_id: JOB }), /STATE_INVALID/);
  assert.deepEqual(storage.values, before);
});

test('cold create history binds the archived request bytes to its identity', async () => {
  const storage = memoryStorage();
  const { client } = await createdClient({ storage });
  await client.beginNewSelection({ job_id: JOB, expected_selected_review_batch_id: BATCH });
  const [key, text] = [...storage.values.entries()].find(([key]) => key.includes(':create:v1:'));
  const record = JSON.parse(text);
  const request = JSON.parse(record.request_json);
  request.selected_candidate_ids = [SECOND_CANDIDATE];
  record.history[0].request_json = JSON.stringify(request);
  storage.values.set(key, JSON.stringify(record));
  await assert.rejects(client.readCreate({ job_id: JOB }), /STATE_INVALID/);
});

test('cold pending decision binds its request to the captured draft', async () => {
  const storage = memoryStorage();
  let pending = false;
  const client = createOrdinarySelectedReviewClient({ storage, locks: immediateLocks(),
    uuidFactory: () => REQUEST_ID, timeout_ms: 1, fetcher: async (_url, options) => {
    if (JSON.parse(options.body).action === 'append_decision') {
      pending = true;
      return new Promise(() => {});
    }
    return { status: 200, async json() { return groupResponse(JSON.parse(options.body)); } };
  } });
  await client.prepareCreate({ job_id: JOB, mode: 'CALIBRATION', selected_candidate_ids: [CANDIDATE] });
  const scope = { job_id: JOB, selected_review_batch_id: BATCH, candidate_id: CANDIDATE };
  await client.updateDraft({ ...scope, expected_draft_revision: 0,
    draft: { decision: 'DEFER', reason: 'Captured note.', edited_value: null } });
  const operation = client.prepareDecision({ ...scope, expected_draft_revision: 1 });
  const rejectedOperation = assert.rejects(operation, /REQUEST_UNCERTAIN/);
  while (!pending) await new Promise(resolve => setImmediate(resolve));
  const [key, text] = [...storage.values.entries()].find(([key]) => key.includes(':batch:v1:'));
  const record = JSON.parse(text);
  record.candidates[0].draft.reason = 'Tampered note.';
  storage.values.set(key, JSON.stringify(record));
  await assert.rejects(client.readBatch({ job_id: JOB, selected_review_batch_id: BATCH }), /STATE_INVALID/);
  await rejectedOperation;
});

test('another tab cannot hide dirty, pending or conflicted review work in a new group', async () => {
  const dirty = await createdClient();
  const dirtyOtherTab = createOrdinarySelectedReviewClient(dirty.options);
  const dirtyScope = { job_id: JOB, selected_review_batch_id: BATCH, candidate_id: CANDIDATE };
  await dirty.client.updateDraft({ ...dirtyScope, expected_draft_revision: 0,
    draft: { decision: 'DEFER', reason: 'Unsaved decision.', edited_value: null } });
  await assert.rejects(dirtyOtherTab.beginNewSelection({ job_id: JOB,
    expected_selected_review_batch_id: BATCH }), /UNSETTLED_REVIEW/);
  assert.equal((await dirty.client.readCreate({ job_id: JOB })).status, 'ACKNOWLEDGED');

  const pendingStorage = memoryStorage();
  let reachedPending = false;
  const pendingIds = [REQUEST_ID, '22222222-2222-4222-8222-222222222222'];
  const pendingOptions = { storage: pendingStorage, locks: immediateLocks(), timeout_ms: 5,
    uuidFactory: () => pendingIds.shift(), fetcher: async (_url, options) => {
      const request = JSON.parse(options.body);
      if (request.action === 'append_decision') {
        reachedPending = true;
        return new Promise(() => {});
      }
      return { status: 200, async json() { return groupResponse(request); } };
    } };
  const pendingClient = createOrdinarySelectedReviewClient(pendingOptions);
  await pendingClient.prepareCreate({ job_id: JOB, mode: 'CALIBRATION',
    selected_candidate_ids: [CANDIDATE] });
  await pendingClient.updateDraft({ ...dirtyScope, expected_draft_revision: 0,
    draft: { decision: 'DEFER', reason: 'Pending decision.', edited_value: null } });
  const submitting = pendingClient.prepareDecision({ ...dirtyScope, expected_draft_revision: 1 });
  const rejectedSubmission = assert.rejects(submitting, /REQUEST_UNCERTAIN/);
  while (!reachedPending) await new Promise(resolve => setImmediate(resolve));
  await assert.rejects(createOrdinarySelectedReviewClient(pendingOptions).beginNewSelection({
    job_id: JOB, expected_selected_review_batch_id: BATCH,
    preserve_terminal_drafts: true }), /UNSETTLED_REVIEW/);
  await rejectedSubmission;

  const conflictStorage = memoryStorage();
  const conflictIds = [REQUEST_ID, '33333333-3333-4333-8333-333333333333'];
  const conflictOptions = { storage: conflictStorage, locks: immediateLocks(),
    uuidFactory: () => conflictIds.shift(), fetcher: async (_url, options) => {
      const request = JSON.parse(options.body);
      if (request.action === 'append_decision') {
        return { status: 409, async json() { return { error: 'review_changed' }; } };
      }
      return { status: 200, async json() { return groupResponse(request); } };
    } };
  const conflictClient = createOrdinarySelectedReviewClient(conflictOptions);
  await conflictClient.prepareCreate({ job_id: JOB, mode: 'CALIBRATION',
    selected_candidate_ids: [CANDIDATE] });
  await conflictClient.updateDraft({ ...dirtyScope, expected_draft_revision: 0,
    draft: { decision: 'DEFER', reason: 'Conflicted decision.', edited_value: null } });
  await assert.rejects(conflictClient.prepareDecision({ ...dirtyScope, expected_draft_revision: 1 }),
    /REBASE_REQUIRED/);
  await assert.rejects(createOrdinarySelectedReviewClient(conflictOptions).beginNewSelection({
    job_id: JOB, expected_selected_review_batch_id: BATCH,
    preserve_terminal_drafts: true }), /UNSETTLED_REVIEW/);
});

test('an acknowledged unchanged decision permits an explicit new group', async () => {
  const ids = [REQUEST_ID, '22222222-2222-4222-8222-222222222222'];
  const storage = memoryStorage();
  const options = { storage, locks: immediateLocks(), uuidFactory: () => ids.shift(),
    fetcher: async (_url, fetchOptions) => {
      const request = JSON.parse(fetchOptions.body);
      return { status: 200, async json() {
        return request.action === 'create_batch' ? groupResponse(request) : decisionResponse(request);
      } };
    } };
  const client = createOrdinarySelectedReviewClient(options);
  const scope = { job_id: JOB, selected_review_batch_id: BATCH, candidate_id: CANDIDATE };
  await client.prepareCreate({ job_id: JOB, mode: 'CALIBRATION', selected_candidate_ids: [CANDIDATE] });
  await client.updateDraft({ ...scope, expected_draft_revision: 0,
    draft: { decision: 'DEFER', reason: 'Confirmed decision.', edited_value: null } });
  await client.prepareDecision({ ...scope, expected_draft_revision: 1 });
  await createOrdinarySelectedReviewClient(options).beginNewSelection({ job_id: JOB,
    expected_selected_review_batch_id: BATCH });
  assert.equal((await client.readCreate({ job_id: JOB })).status, 'READY_FOR_NEW_SELECTION');
});

test('an explicit terminal-draft archive preserves the old batch through a cold next group', async () => {
  const storage = memoryStorage();
  const ids = [REQUEST_ID, '22222222-2222-4222-8222-222222222222',
    '33333333-3333-4333-8333-333333333333'];
  let createCalls = 0;
  let postCalls = 0;
  const options = { storage, locks: immediateLocks(), uuidFactory: () => ids.shift(),
    fetcher: async (_url, fetchOptions = {}) => {
      if (!fetchOptions.method) {
        return { status: 200, async json() { return terminalGroupResponse(); } };
      }
      postCalls++;
      const request = JSON.parse(fetchOptions.body);
      if (request.action === 'append_decision') {
        return { status: 200, async json() { return decisionResponse(request); } };
      }
      const response = groupResponse(request);
      if (++createCalls === 2) response.result.selected_review_batch_id = SECOND_BATCH;
      return { status: 200, async json() { return response; } };
    } };
  const client = createOrdinarySelectedReviewClient(options);
  const scope = { job_id: JOB, selected_review_batch_id: BATCH, candidate_id: CANDIDATE };
  await client.prepareCreate({ job_id: JOB, mode: 'CALIBRATION',
    selected_candidate_ids: [CANDIDATE] });
  await client.updateDraft({ ...scope, expected_draft_revision: 0,
    draft: { decision: 'DEFER', reason: 'Submitted decision.', edited_value: null } });
  await client.prepareDecision({ ...scope, expected_draft_revision: 1 });
  await client.refreshBatch({ job_id: JOB, selected_review_batch_id: BATCH });
  await client.updateDraft({ ...scope, expected_draft_revision: 1,
    draft: { decision: 'EDIT', reason: 'Retained later draft.',
      edited_value: { subject: 'Later terminal edit' } } });

  const createKey = [...storage.values.keys()].find(key => key.includes(':create:v1:'));
  const batchKey = [...storage.values.keys()].find(key => key.includes(':batch:v1:')
    && key.endsWith(BATCH));
  const oldBatchBytes = storage.values.get(batchKey);
  const beforeRefusal = new Map(storage.values);
  await assert.rejects(client.beginNewSelection({ job_id: JOB,
    expected_selected_review_batch_id: BATCH }), /UNSETTLED_REVIEW/);
  assert.deepEqual(storage.values, beforeRefusal);

  await createOrdinarySelectedReviewClient(options).beginNewSelection({ job_id: JOB,
    expected_selected_review_batch_id: BATCH, preserve_terminal_drafts: true });
  assert.equal(postCalls, 2);
  assert.equal(storage.values.get(batchKey), oldBatchBytes);
  const archivedCreate = JSON.parse(storage.values.get(createKey));
  assert.equal(archivedCreate.status, 'READY_FOR_NEW_SELECTION');
  assert.equal(archivedCreate.history.length, 1);
  assert.equal(archivedCreate.history[0].request_id, REQUEST_ID);
  assert.equal(archivedCreate.history[0].selected_review_batch_id, BATCH);
  const archivedCreateBytes = storage.values.get(createKey);
  await assert.rejects(client.beginNewSelection({ job_id: JOB,
    expected_selected_review_batch_id: BATCH, preserve_terminal_drafts: true }), /STATE_CHANGED/);
  assert.equal(storage.values.get(createKey), archivedCreateBytes);
  assert.equal(storage.values.get(batchKey), oldBatchBytes);

  const coldClient = createOrdinarySelectedReviewClient(options);
  const retained = await coldClient.readBatch({ job_id: JOB, selected_review_batch_id: BATCH });
  assert.equal(retained.candidates[0].draft_revision, 2);
  assert.equal(retained.candidates[0].draft.reason, 'Retained later draft.');
  assert.equal(retained.candidates[0].operation.status, 'ACKNOWLEDGED');
  await coldClient.prepareCreate({ job_id: JOB, mode: 'EXCEPTION',
    selected_candidate_ids: [SECOND_CANDIDATE] });
  assert.equal(postCalls, 3);
  assert.equal(storage.values.get(batchKey), oldBatchBytes);
  assert.equal((await coldClient.readBatch({ job_id: JOB,
    selected_review_batch_id: SECOND_BATCH })).candidates[0].candidate_id, SECOND_CANDIDATE);
  const currentCreate = await coldClient.readCreate({ job_id: JOB });
  assert.equal(currentCreate.selected_review_batch_id, SECOND_BATCH);
  assert.deepEqual(currentCreate.history, archivedCreate.history);
});

test('terminal-draft archiving refuses invalid, unsettled and stale state without mutation', async () => {
  const dirty = await createdClient();
  const scope = { job_id: JOB, selected_review_batch_id: BATCH, candidate_id: CANDIDATE };
  await dirty.client.updateDraft({ ...scope, expected_draft_revision: 0,
    draft: { decision: 'DEFER', reason: 'Still proposed.', edited_value: null } });
  for (const input of [
    { job_id: JOB, expected_selected_review_batch_id: BATCH, preserve_terminal_drafts: false },
    { job_id: JOB, expected_selected_review_batch_id: BATCH, preserve_terminal_drafts: 'true' },
    { job_id: JOB, expected_selected_review_batch_id: SECOND_BATCH,
      preserve_terminal_drafts: true },
    { job_id: JOB, expected_selected_review_batch_id: BATCH, preserve_terminal_drafts: true }
  ]) {
    const before = new Map(dirty.storage.values);
    await assert.rejects(createOrdinarySelectedReviewClient(dirty.options).beginNewSelection(input),
      /INPUT_INVALID|STATE_CHANGED|UNSETTLED_REVIEW/);
    assert.deepEqual(dirty.storage.values, before);
  }

  const corrupt = await createdClient();
  const corruptKey = [...corrupt.storage.values.keys()].find(key => key.includes(':batch:v1:'));
  const corruptRecord = JSON.parse(corrupt.storage.values.get(corruptKey));
  corruptRecord.candidates[0].operation = { status: 'ACKNOWLEDGED' };
  corrupt.storage.values.set(corruptKey, JSON.stringify(corruptRecord));
  const corruptBytes = new Map(corrupt.storage.values);
  await assert.rejects(corrupt.client.beginNewSelection({ job_id: JOB,
    expected_selected_review_batch_id: BATCH, preserve_terminal_drafts: true }), /STATE_INVALID/);
  assert.deepEqual(corrupt.storage.values, corruptBytes);
});

test('terminal-draft archiving refuses an acknowledged item that is currently proposed', async () => {
  const storage = memoryStorage();
  const ids = [REQUEST_ID, '22222222-2222-4222-8222-222222222222'];
  const options = { storage, locks: immediateLocks(), uuidFactory: () => ids.shift(),
    fetcher: async (_url, fetchOptions = {}) => {
      if (!fetchOptions.method) {
        const reconsidered = groupResponse({ mode: 'CALIBRATION',
          selected_candidate_ids: [CANDIDATE] });
        reconsidered.result.store_version = 2;
        reconsidered.result.overlay_head_id = OVERLAY;
        return { status: 200, async json() { return reconsidered; } };
      }
      const request = JSON.parse(fetchOptions.body);
      return { status: 200, async json() {
        return request.action === 'create_batch' ? groupResponse(request) : decisionResponse(request);
      } };
    } };
  const client = createOrdinarySelectedReviewClient(options);
  const scope = { job_id: JOB, selected_review_batch_id: BATCH, candidate_id: CANDIDATE };
  await client.prepareCreate({ job_id: JOB, mode: 'CALIBRATION',
    selected_candidate_ids: [CANDIDATE] });
  await client.updateDraft({ ...scope, expected_draft_revision: 0,
    draft: { decision: 'DEFER', reason: 'Former terminal decision.', edited_value: null } });
  await client.prepareDecision({ ...scope, expected_draft_revision: 1 });
  await client.refreshBatch({ job_id: JOB, selected_review_batch_id: BATCH });
  await client.updateDraft({ ...scope, expected_draft_revision: 1,
    draft: { decision: 'EDIT', reason: 'Dirty reconsidered draft.',
      edited_value: { subject: 'Not terminal now' } } });
  const before = new Map(storage.values);
  await assert.rejects(client.beginNewSelection({ job_id: JOB,
    expected_selected_review_batch_id: BATCH, preserve_terminal_drafts: true }),
  /UNSETTLED_REVIEW/);
  assert.deepEqual(storage.values, before);
});

test('storage and response failures preserve intent and never send unsaved or private state', async () => {
  let calls = 0;
  let getters = 0;
  const unavailable = createOrdinarySelectedReviewClient({
    storage: { getItem() { return null; }, setItem() { throw new Error('quota'); } },
    locks: immediateLocks(), uuidFactory: () => REQUEST_ID,
    fetcher: async () => { calls++; throw new Error('must not run'); }
  });
  await assert.rejects(unavailable.prepareCreate({ job_id: JOB, mode: 'CALIBRATION',
    selected_candidate_ids: [CANDIDATE] }), /STORAGE_WRITE_FAILED/);
  const hostile = { job_id: JOB, mode: 'CALIBRATION', selected_candidate_ids: [CANDIDATE] };
  Object.defineProperty(hostile, 'mode', { enumerable: true, get() { getters++; return 'CALIBRATION'; } });
  await assert.rejects(unavailable.prepareCreate(hostile), /DATA_INVALID/);
  assert.equal(calls, 0);
  assert.equal(getters, 0);

  const storage = memoryStorage();
  let decisionBody;
  const ids = [REQUEST_ID, '22222222-2222-4222-8222-222222222222'];
  const client = createOrdinarySelectedReviewClient({ storage, locks: immediateLocks(),
    uuidFactory: () => ids.shift(), fetcher: async (url, options) => {
      assert.equal(url.startsWith('/api/storylines/selected-review'), true);
      const request = JSON.parse(options.body);
      if (request.action === 'create_batch') {
        return { status: 200, async json() { return groupResponse(request); } };
      }
      decisionBody = options.body;
      const wrong = decisionResponse(request);
      wrong.result.candidate_id = SECOND_CANDIDATE;
      return { status: 200, async json() { return wrong; } };
    } });
  await client.prepareCreate({ job_id: JOB, mode: 'CALIBRATION', selected_candidate_ids: [CANDIDATE] });
  const scope = { job_id: JOB, selected_review_batch_id: BATCH };
  await client.updateDraft({ ...scope, candidate_id: CANDIDATE, expected_draft_revision: 0,
    draft: { decision: 'DEFER', reason: 'Unsaved text survives.', edited_value: null } });
  await assert.rejects(client.prepareDecision({ ...scope, candidate_id: CANDIDATE,
    expected_draft_revision: 1 }), /RESPONSE_INVALID/);
  const saved = await client.readBatch(scope);
  assert.equal(saved.candidates[0].operation.status, 'PENDING');
  assert.equal(saved.candidates[0].operation.request_json, decisionBody);
  assert.equal(saved.candidates[0].draft.reason, 'Unsaved text survives.');
  const allSaved = [...storage.values.values()].join('\n');
  assert.equal(allSaved.includes('reviewer_id'), false);
  assert.equal(allSaved.includes('receipt_id'), false);
  assert.equal(allSaved.includes('source_bundle_id'), false);
});

test('a conflicted create request remains auditable until an explicit new create intent', async () => {
  const storage = memoryStorage();
  const ids = [REQUEST_ID, '22222222-2222-4222-8222-222222222222'];
  const bodies = [];
  let conflict = true;
  const client = createOrdinarySelectedReviewClient({ storage, locks: immediateLocks(),
    uuidFactory: () => ids.shift(), fetcher: async (_url, options) => {
      bodies.push(options.body);
      const request = JSON.parse(options.body);
      if (conflict) return { status: 409, async json() { return { error: 'selection_conflict' }; } };
      return { status: 200, async json() { return groupResponse(request); } };
    } });
  const selection = { job_id: JOB, mode: 'CALIBRATION', selected_candidate_ids: [CANDIDATE] };
  await assert.rejects(client.prepareCreate(selection), /REBASE_REQUIRED/);
  assert.equal((await client.readCreate({ job_id: JOB })).request_json, bodies[0]);
  await assert.rejects(client.prepareCreate(selection), /CREATE_EXISTS/);
  await client.beginNewCreateIntent({ job_id: JOB, expected_request_id: REQUEST_ID });
  conflict = false;
  await client.prepareCreate(selection);
  const saved = await client.readCreate({ job_id: JOB });
  assert.equal(saved.status, 'ACKNOWLEDGED');
  assert.equal(saved.history[0].request_json, bodies[0]);
  assert.equal(saved.history[0].status, 'REBASE_REQUIRED');
});

test('a delayed create conflict cannot overwrite an explicit new create intent', async () => {
  const storage = memoryStorage();
  let firstResolve;
  let calls = 0;
  const client = createOrdinarySelectedReviewClient({ storage, locks: immediateLocks(),
    uuidFactory: () => REQUEST_ID, fetcher: async (_url, options) => {
      calls++;
      if (calls === 1) return new Promise(resolve => { firstResolve = resolve; });
      return { status: 409, async json() { return { error: 'selection_conflict' }; } };
    } });
  const selection = { job_id: JOB, mode: 'CALIBRATION', selected_candidate_ids: [CANDIDATE] };
  const first = client.prepareCreate(selection);
  while (!firstResolve) await new Promise(resolve => setImmediate(resolve));
  await assert.rejects(client.retryCreate({ job_id: JOB }), /REBASE_REQUIRED/);
  await client.beginNewCreateIntent({ job_id: JOB, expected_request_id: REQUEST_ID });
  firstResolve({ status: 409, async json() { return { error: 'selection_conflict' }; } });
  await assert.rejects(first, /STATE_CHANGED/);
  const saved = await client.readCreate({ job_id: JOB });
  assert.equal(saved.status, 'READY_FOR_NEW_SELECTION');
  assert.equal(saved.selected_review_batch_id, null);
  assert.equal(saved.history.length, 1);
  assert.equal(saved.history[0].request_id, REQUEST_ID);
});

test('timeouts stay pending, corrupt cold state fails closed and create changes can be observed', async () => {
  const storage = memoryStorage();
  const timed = createOrdinarySelectedReviewClient({ storage, locks: immediateLocks(),
    uuidFactory: () => REQUEST_ID, timeout_ms: 1, fetcher: async () => new Promise(() => {}) });
  await assert.rejects(timed.prepareCreate({ job_id: JOB, mode: 'CALIBRATION',
    selected_candidate_ids: [CANDIDATE] }), /REQUEST_UNCERTAIN/);
  assert.equal((await timed.readCreate({ job_id: JOB })).status, 'PENDING');

  let handler;
  let changes = 0;
  const target = { addEventListener(_name, callback) { handler = callback; },
    removeEventListener(_name, callback) { assert.equal(callback, handler); } };
  const stop = timed.subscribeCreate({ job_id: JOB }, () => { changes++; }, target);
  handler({ key: [...storage.values.keys()][0] });
  handler({ key: 'other' });
  assert.equal(changes, 1);
  stop();

  const complete = await createdClient();
  const key = [...complete.storage.values.keys()].find(value => value.includes(':batch:'));
  const corrupted = JSON.parse(complete.storage.getItem(key));
  corrupted.candidates[0].operation_history = [{}];
  complete.storage.setItem(key, JSON.stringify(corrupted));
  await assert.rejects(complete.client.readBatch({ job_id: JOB,
    selected_review_batch_id: BATCH }), /STATE_INVALID/);
});

test('refresh refuses changed original selection bindings without changing saved state', async () => {
  const storage = memoryStorage();
  let refreshed;
  const fetcher = async (_url, options = {}) => {
    if (options.method === 'POST') {
      const request = JSON.parse(options.body);
      return { status: 200, async json() { return groupResponse(request); } };
    }
    return { status: 200, async json() { return refreshed; } };
  };
  const client = createOrdinarySelectedReviewClient({ storage, locks: immediateLocks(), fetcher,
    uuidFactory: () => REQUEST_ID });
  await client.prepareCreate({ job_id: JOB, mode: 'CALIBRATION', selected_candidate_ids: [CANDIDATE] });
  const scope = { job_id: JOB, selected_review_batch_id: BATCH };
  const key = [...storage.values.keys()].find(value => value.includes(':batch:'));
  const before = storage.getItem(key);
  refreshed = groupResponse({ job_id: JOB, mode: 'CALIBRATION', selected_candidate_ids: [CANDIDATE] });
  refreshed.result.store_version = 2;
  refreshed.result.items[0].original_selected_revision_id = `revision:${'9'.repeat(64)}`;
  refreshed.result.items[0].original_selected_value_id = `ordinary-draft-value:${'8'.repeat(64)}`;
  await assert.rejects(client.refreshBatch(scope), /RESPONSE_INVALID/);
  assert.equal(storage.getItem(key), before);
});

test('the request timeout includes response body consumption', async () => {
  const storage = memoryStorage();
  const client = createOrdinarySelectedReviewClient({ storage, locks: immediateLocks(),
    uuidFactory: () => REQUEST_ID, timeout_ms: 5,
    fetcher: async () => ({ status: 200, async json() { return new Promise(() => {}); } }) });
  await assert.rejects(client.prepareCreate({ job_id: JOB, mode: 'CALIBRATION',
    selected_candidate_ids: [CANDIDATE] }), /REQUEST_UNCERTAIN/);
  assert.equal((await client.readCreate({ job_id: JOB })).status, 'PENDING');
});

test('private or unbound values fail before persistence and on cold reads', async () => {
  const privateStorage = memoryStorage();
  const privateClient = createOrdinarySelectedReviewClient({ storage: privateStorage,
    locks: immediateLocks(), uuidFactory: () => REQUEST_ID, fetcher: async (_url, options) => {
      const response = groupResponse(JSON.parse(options.body));
      response.result.items[0].current_value.raw_response = 'private model bytes';
      response.result.items[0].current_displayed_value_id = contentId('ordinary-draft-value',
        response.result.items[0].current_value);
      return { status: 200, async json() { return response; } };
    } });
  await assert.rejects(privateClient.prepareCreate({ job_id: JOB, mode: 'CALIBRATION',
    selected_candidate_ids: [CANDIDATE] }), /RESPONSE_INVALID/);
  assert.equal([...privateStorage.values.values()].join('\n').includes('private model bytes'), false);

  const complete = await createdClient();
  await assert.rejects(complete.client.updateDraft({ job_id: JOB,
    selected_review_batch_id: BATCH, candidate_id: CANDIDATE, expected_draft_revision: 0,
    draft: { decision: 'EDIT', reason: 'Private value.',
      edited_value: { raw_response: 'must not be stored' } } }), /DRAFT_INVALID/);
  const key = [...complete.storage.values.keys()].find(value => value.includes(':batch:'));
  const corrupted = JSON.parse(complete.storage.getItem(key));
  corrupted.server_view.items[0].current_value.subject = 'Changed without a new value identity';
  complete.storage.setItem(key, JSON.stringify(corrupted));
  await assert.rejects(complete.client.readBatch({ job_id: JOB,
    selected_review_batch_id: BATCH }), /STATE_INVALID/);
});

test('non-edit acknowledgements must retain the exact selected value', async () => {
  const ids = [REQUEST_ID, '22222222-2222-4222-8222-222222222222'];
  const storage = memoryStorage();
  const client = createOrdinarySelectedReviewClient({ storage, locks: immediateLocks(),
    uuidFactory: () => ids.shift(), fetcher: async (_url, options) => {
      const request = JSON.parse(options.body);
      if (request.action === 'create_batch') {
        return { status: 200, async json() { return groupResponse(request); } };
      }
      const response = decisionResponse(request);
      response.result.overlay.reviewed_value = { subject: 'Different value' };
      return { status: 200, async json() { return response; } };
    } });
  await client.prepareCreate({ job_id: JOB, mode: 'CALIBRATION', selected_candidate_ids: [CANDIDATE] });
  const scope = { job_id: JOB, selected_review_batch_id: BATCH, candidate_id: CANDIDATE };
  await client.updateDraft({ ...scope, expected_draft_revision: 0,
    draft: { decision: 'DEFER', reason: 'Keep the selected value.', edited_value: null } });
  await assert.rejects(client.prepareDecision({ ...scope, expected_draft_revision: 1 }),
    /RESPONSE_INVALID/);
  assert.equal((await client.readBatch({ job_id: JOB,
    selected_review_batch_id: BATCH })).candidates[0].operation.status, 'PENDING');
});

test('a duplicate decision identity is refused before storage and transport', async () => {
  const duplicate = '22222222-2222-4222-8222-222222222222';
  const ids = [REQUEST_ID, duplicate, duplicate];
  const storage = memoryStorage();
  let calls = 0;
  const client = createOrdinarySelectedReviewClient({ storage, locks: immediateLocks(),
    uuidFactory: () => ids.shift(), fetcher: async (_url, options) => {
      calls++;
      const request = JSON.parse(options.body);
      return { status: 200, async json() {
        return request.action === 'create_batch' ? groupResponse(request) : decisionResponse(request);
      } };
    } });
  await client.prepareCreate({ job_id: JOB, mode: 'CALIBRATION',
    selected_candidate_ids: [CANDIDATE, SECOND_CANDIDATE] });
  const scope = { job_id: JOB, selected_review_batch_id: BATCH };
  for (const candidate_id of [CANDIDATE, SECOND_CANDIDATE]) {
    await client.updateDraft({ ...scope, candidate_id, expected_draft_revision: 0,
      draft: { decision: 'DEFER', reason: 'Exact saved decision.', edited_value: null } });
  }
  await client.prepareDecision({ ...scope, candidate_id: CANDIDATE, expected_draft_revision: 1 });
  const before = [...storage.values.entries()].map(([key, value]) => [key, value]);
  await assert.rejects(client.prepareDecision({ ...scope, candidate_id: SECOND_CANDIDATE,
    expected_draft_revision: 1 }), /STATE_INVALID/);
  assert.equal(calls, 2);
  assert.deepEqual([...storage.values.entries()], before);
});

test('a contradictory duplicate create acknowledgement cannot replace the saved batch', async () => {
  const storage = memoryStorage();
  const replies = [];
  const client = createOrdinarySelectedReviewClient({ storage, locks: immediateLocks(),
    uuidFactory: () => REQUEST_ID, fetcher: async (_url, options) => {
      const request = JSON.parse(options.body);
      return new Promise(resolve => replies.push({ request, resolve }));
    } });
  const input = { job_id: JOB, mode: 'CALIBRATION', selected_candidate_ids: [CANDIDATE] };
  const first = client.prepareCreate(input);
  while (replies.length < 1) await new Promise(resolve => setImmediate(resolve));
  const retry = client.retryCreate({ job_id: JOB });
  while (replies.length < 2) await new Promise(resolve => setImmediate(resolve));
  replies[1].resolve({ status: 200, async json() { return groupResponse(replies[1].request); } });
  await retry;
  const contradictory = groupResponse(replies[0].request);
  contradictory.result.selected_review_batch_id = SECOND_BATCH;
  replies[0].resolve({ status: 200, async json() { return contradictory; } });
  await assert.rejects(first, /STATE_CHANGED|STALE_RESPONSE/);
  assert.equal((await client.readCreate({ job_id: JOB })).selected_review_batch_id, BATCH);
  assert.equal(await client.readBatch({ job_id: JOB, selected_review_batch_id: SECOND_BATCH }), null);
});

test('a contradictory duplicate decision acknowledgement cannot replace the saved result', async () => {
  const storage = memoryStorage();
  const ids = [REQUEST_ID, '22222222-2222-4222-8222-222222222222'];
  const replies = [];
  const client = createOrdinarySelectedReviewClient({ storage, locks: immediateLocks(),
    uuidFactory: () => ids.shift(), fetcher: async (_url, options) => {
      const request = JSON.parse(options.body);
      if (request.action === 'create_batch') {
        return { status: 200, async json() { return groupResponse(request); } };
      }
      return new Promise(resolve => replies.push({ request, resolve }));
    } });
  await client.prepareCreate({ job_id: JOB, mode: 'CALIBRATION', selected_candidate_ids: [CANDIDATE] });
  const scope = { job_id: JOB, selected_review_batch_id: BATCH, candidate_id: CANDIDATE };
  await client.updateDraft({ ...scope, expected_draft_revision: 0,
    draft: { decision: 'DEFER', reason: 'Exact saved decision.', edited_value: null } });
  const first = client.prepareDecision({ ...scope, expected_draft_revision: 1 });
  while (replies.length < 1) await new Promise(resolve => setImmediate(resolve));
  const retry = client.retryPending(scope);
  while (replies.length < 2) await new Promise(resolve => setImmediate(resolve));
  replies[1].resolve({ status: 200, async json() { return decisionResponse(replies[1].request); } });
  const accepted = await retry;
  const contradictory = decisionResponse(replies[0].request);
  contradictory.result.overlay.review_overlay_id = `review-overlay:${'9'.repeat(64)}`;
  replies[0].resolve({ status: 200, async json() { return contradictory; } });
  await assert.rejects(first, /STATE_CHANGED|STALE_RESPONSE/);
  const saved = await client.readBatch({ job_id: JOB, selected_review_batch_id: BATCH });
  assert.deepEqual(saved.candidates[0].operation.acknowledgement, accepted);
});

test('decision and refresh body timeouts preserve the exact pending and saved state', async () => {
  const storage = memoryStorage();
  const ids = [REQUEST_ID, '22222222-2222-4222-8222-222222222222'];
  const client = createOrdinarySelectedReviewClient({ storage, locks: immediateLocks(),
    timeout_ms: 5, uuidFactory: () => ids.shift(), fetcher: async (_url, options = {}) => {
      if (options.method === 'POST' && JSON.parse(options.body).action === 'create_batch') {
        const request = JSON.parse(options.body);
        return { status: 200, async json() { return groupResponse(request); } };
      }
      return { status: 200, async json() { return new Promise(() => {}); } };
    } });
  await client.prepareCreate({ job_id: JOB, mode: 'CALIBRATION', selected_candidate_ids: [CANDIDATE] });
  const decisionScope = { job_id: JOB, selected_review_batch_id: BATCH, candidate_id: CANDIDATE };
  await client.updateDraft({ ...decisionScope, expected_draft_revision: 0,
    draft: { decision: 'DEFER', reason: 'Keep this request.', edited_value: null } });
  await assert.rejects(client.prepareDecision({ ...decisionScope, expected_draft_revision: 1 }),
    /REQUEST_UNCERTAIN/);
  const pending = await client.readBatch({ job_id: JOB, selected_review_batch_id: BATCH });
  assert.equal(pending.candidates[0].operation.status, 'PENDING');
  const beforeRefresh = [...storage.values.entries()].map(([key, value]) => [key, value]);
  await assert.rejects(client.refreshBatch({ job_id: JOB, selected_review_batch_id: BATCH }),
    /REQUEST_UNCERTAIN/);
  assert.deepEqual([...storage.values.entries()], beforeRefresh);
});

test('a late conflict cannot downgrade an acknowledged decision', async () => {
  const storage = memoryStorage();
  const ids = [REQUEST_ID, '22222222-2222-4222-8222-222222222222'];
  const replies = [];
  const client = createOrdinarySelectedReviewClient({ storage, locks: immediateLocks(),
    uuidFactory: () => ids.shift(), fetcher: async (_url, options) => {
      const request = JSON.parse(options.body);
      if (request.action === 'create_batch') {
        return { status: 200, async json() { return groupResponse(request); } };
      }
      return new Promise(resolve => replies.push({ request, resolve }));
    } });
  await client.prepareCreate({ job_id: JOB, mode: 'CALIBRATION', selected_candidate_ids: [CANDIDATE] });
  const scope = { job_id: JOB, selected_review_batch_id: BATCH, candidate_id: CANDIDATE };
  await client.updateDraft({ ...scope, expected_draft_revision: 0,
    draft: { decision: 'DEFER', reason: 'Keep the acknowledgement.', edited_value: null } });
  const first = client.prepareDecision({ ...scope, expected_draft_revision: 1 });
  while (replies.length < 1) await new Promise(resolve => setImmediate(resolve));
  const retry = client.retryPending(scope);
  while (replies.length < 2) await new Promise(resolve => setImmediate(resolve));
  replies[1].resolve({ status: 200, async json() { return decisionResponse(replies[1].request); } });
  const accepted = await retry;
  replies[0].resolve({ status: 409, async json() { return { error: 'review_changed' }; } });
  assert.deepEqual(await first, accepted);
  const saved = await client.readBatch({ job_id: JOB, selected_review_batch_id: BATCH });
  assert.equal(saved.candidates[0].operation.status, 'ACKNOWLEDGED');
});

test('a publication request is saved before transport and an uncertain cold retry uses identical bytes', async () => {
  const storage = memoryStorage();
  const sent = [];
  const { client, options } = await createdClient({ storage, fetcher: async (url, options) => {
    if (options?.body && JSON.parse(options.body).action === 'create_batch') {
      return { status: 200, async json() { return groupResponse(JSON.parse(options.body)); } };
    }
    if (url.includes('view=publication_summary')) {
      return { status: 200, async json() { return publicationSummary(); } };
    }
    sent.push(options.body);
    throw new Error('lost publication response');
  } });
  const displayed = await client.loadPublicationSummary({ job_id: JOB, selected_review_batch_id: BATCH });
  await assert.rejects(client.preparePublication({ job_id: JOB,
    selected_review_batch_id: BATCH, publication_summary: displayed }), /REQUEST_UNCERTAIN/);
  const pending = await client.readPublication({ job_id: JOB, selected_review_batch_id: BATCH });
  assert.equal(pending.operation.status, 'PENDING');
  assert.equal(pending.operation.summary_json, JSON.stringify(displayed));
  const cold = createOrdinarySelectedReviewClient({ ...options, fetcher: async (_url, request) => {
    sent.push(request.body); throw new Error('still uncertain');
  } });
  await assert.rejects(cold.retryPublication({ job_id: JOB,
    selected_review_batch_id: BATCH }), /REQUEST_UNCERTAIN/);
  assert.equal(sent.length, 2);
  assert.equal(sent[1], sent[0]);
  assert.deepEqual(await cold.readPublication({ job_id: JOB, selected_review_batch_id: BATCH }), pending);
});

test('lawyer-authored fact transport preserves exact bytes and maps definite refusals', async () => {
  const request = { action: 'append_lawyer_authored_fact', job_id: JOB,
    analysis_snapshot_id: SNAPSHOT, selected_review_batch_id: BATCH,
    authoring_request_id: '22222222-2222-4222-8222-222222222222', effect: 'ADD_MISSING_FACT',
    source_candidate_id: null, expected_source_revision_id: null, expected_source_value_id: null,
    previous_lawyer_fact_id: null, expected_authored_revision_id: null,
    expected_authored_value_id: null, concept_id: 'entity.alias',
    value: { entity_name: 'Metsera', alias: 'the Company' },
    evidence_selection: { kind: 'EXISTING_SPANS', primary_evidence_span_id: EVIDENCE,
      evidence_span_ids: [EVIDENCE] }, expected_overlay_head_id: null,
    expected_lawyer_fact_head_id: null, reason: 'Exact source support.' };
  const acknowledgement = { job_id: JOB, analysis_snapshot_id: SNAPSHOT,
    selected_review_batch_id: BATCH, authoring_request_id: request.authoring_request_id,
    effect: request.effect, lawyer_fact_id: `lawyer-authored-fact:${'a'.repeat(64)}`,
    authored_revision_id: `lawyer-authored-revision:${'b'.repeat(64)}`,
    prior_lawyer_fact_id: null, concept_id: request.concept_id, value: request.value,
    primary_evidence_span_id: EVIDENCE, evidence_span_ids: [EVIDENCE],
    evidence_selection: request.evidence_selection, reviewed_at: '2026-09-09T12:00:00.000Z',
    reason: request.reason, review_state: 'ACCEPTED' };
  const sent = [];
  let refusal = null;
  const client = createOrdinarySelectedReviewClient({ storage: memoryStorage(), locks: immediateLocks(),
    uuidFactory: () => REQUEST_ID, fetcher: async (_url, options) => {
      sent.push(options.body);
      return refusal ? { status: 409, async json() { return { error: refusal }; } }
        : { status: 200, async json() { return { state: 'READY', ordinary_analysis_job_id: JOB,
          analysis_snapshot_id: SNAPSHOT, result: acknowledgement }; } };
    } });
  assert.deepEqual(await client.appendLawyerAuthoredFact(JSON.stringify(request)), acknowledgement);
  assert.equal(sent[0], JSON.stringify(request));
  refusal = 'review_changed';
  await assert.rejects(client.appendLawyerAuthoredFact(JSON.stringify(request)), error =>
    error.code === 'review_changed');
});

test('cold partial authored work blocks publication and a saved close releases it', async () => {
  const storage = memoryStorage();
  let publishCalls = 0;
  const { client } = await createdClient({ storage, fetcher: async (url, options) => {
    const request = options?.body ? JSON.parse(options.body) : null;
    if (request?.action === 'create_batch') {
      return { status: 200, async json() { return groupResponse(request); } };
    }
    if (url.includes('view=publication_summary')) {
      return { status: 200, async json() { return publicationSummary(); } };
    }
    publishCalls++;
    return { status: 200, async json() { return publicationResponse(request); } };
  } });
  const key = `storylines:ordinary-selected-review:action-drafts:v1:${JOB}:${BATCH}`;
  const draft = { effect: 'ADD_MISSING_FACT', source_candidate_id: null,
    expected_source_revision_id: null, expected_source_value_id: null,
    previous_lawyer_fact_id: null, expected_authored_revision_id: null,
    expected_authored_value_id: null, concept_id: 'entity.alias',
    value: { entity_name: 'Metsera' }, reason: '',
    evidence_selection: { kind: 'EXISTING_SPANS', primary_evidence_span_id: EVIDENCE,
      evidence_span_ids: [EVIDENCE] }, expected_overlay_head_id: null,
    expected_lawyer_fact_head_id: null };
  const actionClient = createOrdinarySelectedReviewActionDraftClient({ storage,
    locks: immediateLocks(), transport: async () => { throw new Error('not expected'); },
    uuidFactory: () => '33333333-3333-4333-8333-333333333333' });
  const entry = await actionClient.createDraft({ job_id: JOB, selected_review_batch_id: BATCH,
    analysis_snapshot_id: SNAPSHOT, draft });
  const displayed = await client.loadPublicationSummary({ job_id: JOB, selected_review_batch_id: BATCH });
  await assert.rejects(client.preparePublication({ job_id: JOB, selected_review_batch_id: BATCH,
    publication_summary: displayed }), /UNSETTLED_REVIEW/);
  await assert.rejects(client.beginNewSelection({ job_id: JOB,
    expected_selected_review_batch_id: BATCH }), /UNSETTLED_REVIEW/);
  assert.equal(publishCalls, 0);
  await actionClient.setDraftClosed({ job_id: JOB, selected_review_batch_id: BATCH,
    draft_id: entry.draft_id, expected_draft_revision: 1, closed: true });
  await client.preparePublication({ job_id: JOB, selected_review_batch_id: BATCH,
    publication_summary: displayed });
  assert.equal(publishCalls, 1);
});

test('forged authored acknowledgement and malformed history fail closed before publication', async () => {
  const storage = memoryStorage();
  let publishCalls = 0;
  const { client } = await createdClient({ storage, fetcher: async (url, options) => {
    const request = options?.body ? JSON.parse(options.body) : null;
    if (request?.action === 'create_batch') {
      return { status: 200, async json() { return groupResponse(request); } };
    }
    if (url.includes('view=publication_summary')) {
      return { status: 200, async json() { return publicationSummary(); } };
    }
    publishCalls++; return { status: 200, async json() { return publicationResponse(request); } };
  } });
  const key = `storylines:ordinary-selected-review:action-drafts:v1:${JOB}:${BATCH}`;
  const draft = { effect: 'ADD_MISSING_FACT', source_candidate_id: null,
    expected_source_revision_id: null, expected_source_value_id: null,
    previous_lawyer_fact_id: null, expected_authored_revision_id: null,
    expected_authored_value_id: null, concept_id: 'entity.alias', value: { entity_name: 'Metsera' },
    evidence_selection: { kind: 'EXISTING_SPANS', primary_evidence_span_id: EVIDENCE,
      evidence_span_ids: [EVIDENCE] }, expected_overlay_head_id: null,
    expected_lawyer_fact_head_id: null, reason: 'Exact source support.' };
  const actionClient = createOrdinarySelectedReviewActionDraftClient({ storage,
    locks: immediateLocks(), transport: async () => { throw new Error('not expected'); },
    uuidFactory: () => '44444444-4444-4444-8444-444444444444' });
  await actionClient.createDraft({ job_id: JOB, selected_review_batch_id: BATCH,
    analysis_snapshot_id: SNAPSHOT, draft });
  const displayed = await client.loadPublicationSummary({ job_id: JOB, selected_review_batch_id: BATCH });
  const saved = JSON.parse(storage.getItem(key));
  const correctSnapshot = saved.analysis_snapshot_id;
  saved.analysis_snapshot_id = `analysis-snapshot:${'0'.repeat(64)}`;
  storage.setItem(key, JSON.stringify(saved));
  await assert.rejects(client.preparePublication({ job_id: JOB, selected_review_batch_id: BATCH,
    publication_summary: displayed }), /STATE_INVALID/);
  saved.analysis_snapshot_id = correctSnapshot;
  saved.drafts[0].operation = { status: 'ACKNOWLEDGED',
    authoring_request_id: '55555555-5555-4555-8555-555555555555', captured_draft_revision: 1,
    captured_draft: draft, request_json: '{}', acknowledgement: {} };
  storage.setItem(key, JSON.stringify(saved));
  await assert.rejects(client.preparePublication({ job_id: JOB, selected_review_batch_id: BATCH,
    publication_summary: displayed }), /STATE_INVALID/);
  saved.drafts[0].operation = null; saved.drafts[0].operation_history = [{}];
  storage.setItem(key, JSON.stringify(saved));
  await assert.rejects(client.preparePublication({ job_id: JOB, selected_review_batch_id: BATCH,
    publication_summary: displayed }), /STATE_INVALID/);
  assert.equal(publishCalls, 0);
});

test('publication summary version two accepts only exact safe lawyer facts and head', async () => {
  const authored = { lawyer_fact_id: `lawyer-authored-fact:${'a'.repeat(64)}`,
    effect: 'ADD_MISSING_FACT', prior_lawyer_fact_id: null, reclassified_source: null,
    concept_id: 'entity.alias', value: { entity_name: 'Metsera', alias: 'the Company' },
    occurrence_id: `occurrence:${'b'.repeat(64)}`,
    authored_revision_id: `lawyer-authored-revision:${'c'.repeat(64)}`,
    prior_authored_revision_id: null, primary_evidence_span_id: EVIDENCE,
    evidence_span_ids: [EVIDENCE], reviewed_at: '2026-09-09T12:00:00.000Z',
    reason: 'Exact source support.', review_state: 'ACCEPTED' };
  let invalid = false;
  const { client } = await createdClient({ fetcher: async (url, options) => {
    if (options?.body) return { status: 200, async json() {
      return groupResponse(JSON.parse(options.body)); } };
    const body = publicationSummary();
    body.result.included_lawyer_facts = [structuredClone(authored)];
    body.result.expected_lawyer_fact_head_id = invalid
      ? `lawyer-authored-fact:${'d'.repeat(64)}` : authored.lawyer_fact_id;
    return { status: 200, async json() { return body; } };
  } });
  const summary = await client.loadPublicationSummary({ job_id: JOB, selected_review_batch_id: BATCH });
  assert.deepEqual(summary.summary.included_lawyer_facts, [authored]);
  invalid = true;
  await assert.rejects(client.loadPublicationSummary({ job_id: JOB,
    selected_review_batch_id: BATCH }), /RESPONSE_INVALID/);
});

test('publication acknowledgement is durable and a conflict never fetches a replacement summary', async () => {
  const storage = memoryStorage();
  let conflict = false;
  let summaryCalls = 0;
  const { client } = await createdClient({ storage, fetcher: async (url, options) => {
    const request = options?.body ? JSON.parse(options.body) : null;
    if (request?.action === 'create_batch') {
      return { status: 200, async json() { return groupResponse(request); } };
    }
    if (url.includes('view=publication_summary')) {
      summaryCalls++;
      return { status: 200, async json() { return publicationSummary(); } };
    }
    if (conflict) return { status: 409, async json() { return { error: 'review_changed' }; } };
    return { status: 200, async json() { return publicationResponse(request); } };
  } });
  const displayed = await client.loadPublicationSummary({ job_id: JOB, selected_review_batch_id: BATCH });
  const published = await client.preparePublication({ job_id: JOB,
    selected_review_batch_id: BATCH, publication_summary: displayed });
  assert.equal(published.storyline_release_id, RELEASE);
  assert.equal((await client.readPublication({ job_id: JOB,
    selected_review_batch_id: BATCH })).operation.status, 'ACKNOWLEDGED');

  const next = structuredClone(displayed);
  next.summary.publication_confirmation_id = `selected-publication-confirmation:${'b'.repeat(64)}`;
  next.summary.expected_store_version = 2;
  next.summary.expected_overlay_head_id = OVERLAY;
  const key = [...storage.values.keys()].find(value => value.includes(':batch:'));
  const batch = JSON.parse(storage.getItem(key));
  batch.server_view.store_version = 2;
  batch.server_view.overlay_head_id = OVERLAY;
  storage.setItem(key, JSON.stringify(batch));
  conflict = true;
  await assert.rejects(client.preparePublication({ job_id: JOB,
    selected_review_batch_id: BATCH, publication_summary: next }), /REBASE_REQUIRED/);
  assert.equal(summaryCalls, 1);
  const refused = await client.readPublication({ job_id: JOB, selected_review_batch_id: BATCH });
  assert.equal(refused.operation.status, 'REBASE_REQUIRED');
  assert.equal(refused.history.length, 1);
  await client.beginNewPublicationIntent({ job_id: JOB, selected_review_batch_id: BATCH,
    expected_publication_confirmation_id: next.summary.publication_confirmation_id });
  const cleared = await client.readPublication({ job_id: JOB, selected_review_batch_id: BATCH });
  assert.equal(cleared.operation, null);
  assert.equal(cleared.history.length, 2);
});

test('discovery accepts the maximum bounded page and rejects an invalid saved timestamp', async () => {
  const candidates = Array.from({ length: 100 }, (_unused, index) =>
    `candidate:${index.toString(16).padStart(64, '0')}`);
  const groups = Array.from({ length: 10 }, (_unused, index) => ({
    selected_review_batch_id: `ordinary-selected-review-batch:${index.toString(16).padStart(64, '0')}`,
    mode: 'CALIBRATION', created_at: new Date(Date.UTC(2026, 8, 8, 12, 0, 10 - index)).toISOString(),
    request_id: `${String(index).padStart(8, '0')}-0000-4000-8000-000000000000`,
    selected_candidate_ids: candidates,
    counts: { selected: 100, proposed: 100, accepted: 0, rejected: 0, deferred: 0 }
  }));
  let invalidDate = false;
  const client = createOrdinarySelectedReviewClient({ storage: memoryStorage(), locks: immediateLocks(),
    uuidFactory: () => REQUEST_ID, fetcher: async () => ({ status: 200, async json() {
      const result = { total_group_count: 10, groups: structuredClone(groups), next_cursor: null };
      if (invalidDate) result.groups[0].created_at = 'not-a-date';
      return { state: 'READY', ordinary_analysis_job_id: JOB, analysis_snapshot_id: SNAPSHOT, result };
    } }) });
  const listed = await client.listReviewGroups({ job_id: JOB, limit: 10 });
  assert.equal(listed.groups.length, 10);
  assert.equal(listed.groups.every(group => group.selected_candidate_ids.length === 100), true);
  invalidDate = true;
  await assert.rejects(client.listReviewGroups({ job_id: JOB, limit: 10 }), /RESPONSE_INVALID/);
});
