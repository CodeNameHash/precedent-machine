'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createOrdinarySelectedReviewClient } = require('../lib/client/ordinary-selected-review-client');
const { createOrdinarySelectedReviewController } = require('../lib/client/ordinary-selected-review-controller');
const { createOrdinarySelectedReviewBrowserFixture } = require('./helpers/ordinary-selected-review-browser-fixture');

test('optional selection, one-click notes and cold reopening use the actual saved package and server route', async t => {
  const f = await createOrdinarySelectedReviewBrowserFixture(t);
  const client = createOrdinarySelectedReviewClient(f);
  const createController = () => createOrdinarySelectedReviewController({ job_id: f.jobId,
    scopeView: f.scopeView, client, eventTarget: f.eventTarget });
  const controller = createController();
  await controller.initialise();
  assert.equal(controller.getState().state, 'UNSAVED');
  const ids = f.scopeView.proposals.slice(0, 2).map(row => row.candidate_id);
  for (const id of ids) controller.toggle(id);
  await controller.create();
  assert.equal(controller.getState().state, 'SAVED', controller.getState().message);
  assert.equal(controller.getState().batch.items.length, 2);
  assert.equal(controller.getState().batch.qualification_effect, 'NONE');
  await controller.updateDraft(ids[0], { reason: 'My optional note.' });
  await controller.decide({ candidateId: ids[0], decision: 'DEFER' });
  assert.equal(controller.getState().state, 'SAVED', controller.getState().message);
  assert.equal(controller.getState().batch.items[0].current_review_state, 'DEFERRED');
  assert.equal(controller.getState().draftsByCandidateId[ids[0]].acknowledgement.overlay.reason, 'My optional note.');
  const requestsBeforeEdit = f.requests.length;
  controller.beginTerminalEdit(ids[0]);
  assert.equal(f.requests.length, requestsBeforeEdit);
  await controller.updateDraft(ids[0], { reason: 'Later explicit decision.' });
  await controller.decide({ candidateId: ids[0], decision: 'ACCEPT',
    revisionIntent: 'REPLACE_TERMINAL' });
  assert.equal(controller.getState().batch.items[0].current_review_state, 'ACCEPTED');
  assert.equal(controller.getState().draftsByCandidateId[ids[0]].acknowledgement.overlay.reason,
    'Later explicit decision.');
  await controller.decide({ candidateId: ids[1], decision: 'DEFER' });
  assert.equal(controller.getState().state, 'SAVED', controller.getState().message);
  assert.deepEqual(controller.getState().batch.items.map(row => row.current_review_state),
    ['ACCEPTED', 'DEFERRED']);
  const decisions = f.requests.filter(row => row.body?.action === 'append_decision');
  assert.equal(decisions.length, 3);
  assert.equal(decisions[1].body.revision_intent, 'REPLACE_TERMINAL');
  assert.equal(decisions[2].body.expected_overlay_head_id,
    controller.getState().draftsByCandidateId[ids[0]].acknowledgement.overlay.review_overlay_id);
  const savedGroup = controller.getState().batch;
  controller.dispose();
  const reopened = createController();
  await reopened.initialise();
  assert.equal(reopened.getState().state, 'SAVED', reopened.getState().message);
  assert.deepEqual(reopened.getState().batch, savedGroup);
  assert.equal(f.requests.filter(row => row.method === 'POST').length, 4);
  assert.ok(f.scopeView.proposals.every(row => row.review_state === 'PROPOSED'));
  reopened.dispose();
});

test('failed discovery stays unknown and a read-only retry can confirm zero groups', async t => {
  const f = await createOrdinarySelectedReviewBrowserFixture(t);
  let fail = true;
  const client = createOrdinarySelectedReviewClient({ ...f, fetcher: async (url, options) => {
    const target = new URL(url, 'https://preview.example');
    if (fail && target.searchParams.get('view') === 'review_groups') throw new Error('offline');
    return f.fetcher(url, options);
  } });
  const controller = createOrdinarySelectedReviewController({ job_id: f.jobId,
    scopeView: f.scopeView, client, eventTarget: f.eventTarget });
  await controller.initialise();
  assert.equal(controller.getState().state, 'DISCOVERY_UNAVAILABLE');
  assert.equal(controller.getState().createPending, false);
  fail = false;
  await controller.retryDiscovery();
  assert.equal(controller.getState().state, 'UNSAVED');
  assert.equal(f.values.size, 0);
  assert.ok(f.requests.every(row => row.method === 'GET'));
  controller.dispose();
});

test('a later discovery page cannot move backwards across its saved boundary', async t => {
  const f = await createOrdinarySelectedReviewBrowserFixture(t);
  const group = (digit, createdAt) => ({
    selected_review_batch_id: `ordinary-selected-review-batch:${digit.repeat(64)}`,
    mode: 'CALIBRATION', created_at: createdAt,
    request_id: `${digit.repeat(8)}-${digit.repeat(4)}-4${digit.repeat(3)}-8${digit.repeat(3)}-${digit.repeat(12)}`,
    selected_candidate_ids: [f.scopeView.proposals[0].candidate_id],
    counts: { selected: 1, proposed: 1, accepted: 0, rejected: 0, deferred: 0 }
  });
  const firstGroups = '123456789a'.split('').map((digit, index) => group(digit,
    new Date(Date.UTC(2026, 8, 8, 12, 0, 10 - index)).toISOString()));
  let reverseBoundary = true;
  const client = { readCreate: async () => null, subscribeCreate: () => () => {},
    async listReviewGroups(input) {
      if (!input.after_selected_review_batch_id) return { analysis_snapshot_id: f.scopeView.analysis_snapshot_id,
        total_group_count: 11, groups: firstGroups, next_cursor: firstGroups.at(-1).selected_review_batch_id };
      return { analysis_snapshot_id: f.scopeView.analysis_snapshot_id, total_group_count: 11,
        groups: [group('b', reverseBoundary
          ? '2026-09-08T12:00:11.000Z' : '2026-09-08T11:59:00.000Z')], next_cursor: null };
    } };
  const controller = createOrdinarySelectedReviewController({ job_id: f.jobId,
    scopeView: f.scopeView, client, eventTarget: f.eventTarget });
  await controller.initialise();
  assert.equal(controller.getState().state, 'DISCOVERY_REQUIRED');
  await controller.loadMoreDiscoveredReviewGroups();
  assert.equal(controller.getState().discoveredReviewGroups.length, 10);
  assert.match(controller.getState().message, /could not be loaded/);
  reverseBoundary = false;
  await controller.loadMoreDiscoveredReviewGroups();
  assert.equal(controller.getState().discoveredReviewGroups.length, 11);
  assert.equal(controller.getState().discoveredReviewGroupsNextCursor, null);
  controller.dispose();
});

test('a cold client with the saved group but no local acknowledgement loads the server-backed note', async t => {
  const f = await createOrdinarySelectedReviewBrowserFixture(t);
  const firstClient = createOrdinarySelectedReviewClient(f);
  const first = createOrdinarySelectedReviewController({ job_id: f.jobId,
    scopeView: f.scopeView, client: firstClient, eventTarget: f.eventTarget });
  await first.initialise();
  const id = f.scopeView.proposals[0].candidate_id;
  first.toggle(id);
  await first.create();
  const beforeDecision = new Map(f.values);
  await first.updateDraft(id, { reason: 'Server-backed cold note.' });
  await first.decide({ candidateId: id, decision: 'ACCEPT' });
  first.dispose();

  const storage = { getItem: key => beforeDecision.get(key) ?? null,
    setItem: (key, value) => beforeDecision.set(key, value) };
  const coldClient = createOrdinarySelectedReviewClient({ ...f, storage });
  const cold = createOrdinarySelectedReviewController({ job_id: f.jobId,
    scopeView: f.scopeView, client: coldClient, eventTarget: new EventTarget() });
  await cold.initialise();
  const state = cold.getState();
  assert.equal(state.state, 'SAVED', state.message);
  assert.equal(state.draftsByCandidateId[id].acknowledgement, null);
  assert.equal(state.batch.items[0].current_decision.reason, 'Server-backed cold note.');
  cold.dispose();
});

test('a truly empty browser restores the one server group with GET requests only', async t => {
  const f = await createOrdinarySelectedReviewBrowserFixture(t);
  const firstClient = createOrdinarySelectedReviewClient(f);
  const first = createOrdinarySelectedReviewController({ job_id: f.jobId,
    scopeView: f.scopeView, client: firstClient, eventTarget: f.eventTarget });
  await first.initialise();
  const id = f.scopeView.proposals[0].candidate_id;
  first.toggle(id);
  await first.create();
  await first.updateDraft(id, { reason: 'Saved on another browser.' });
  await first.decide({ candidateId: id, decision: 'DEFER' });
  first.dispose();

  const emptyValues = new Map();
  const coldClient = createOrdinarySelectedReviewClient({ ...f,
    storage: { getItem: key => emptyValues.get(key) ?? null,
      setItem: (key, value) => emptyValues.set(key, value) } });
  const requestStart = f.requests.length;
  const cold = createOrdinarySelectedReviewController({ job_id: f.jobId,
    scopeView: f.scopeView, client: coldClient, eventTarget: new EventTarget() });
  await cold.initialise();
  const requests = f.requests.slice(requestStart);
  assert.equal(cold.getState().state, 'SAVED', cold.getState().message);
  assert.equal(cold.getState().batch.items[0].current_decision.reason, 'Saved on another browser.');
  assert.ok(requests.length >= 2);
  assert.ok(requests.every(row => row.method === 'GET'));
  assert.ok([...emptyValues.keys()].some(key => key.includes(':batch:v1:')));
  assert.ok([...emptyValues.keys()].some(key => key.includes(':create:v1:')));
  cold.dispose();
});

test('a truly empty browser lists several groups and opens only the explicit choice', async t => {
  const f = await createOrdinarySelectedReviewBrowserFixture(t);
  const firstClient = createOrdinarySelectedReviewClient(f);
  const first = createOrdinarySelectedReviewController({ job_id: f.jobId,
    scopeView: f.scopeView, client: firstClient, eventTarget: f.eventTarget });
  await first.initialise();
  const ids = f.scopeView.proposals.slice(0, 2).map(row => row.candidate_id);
  first.toggle(ids[0]);
  await first.create();
  await first.beginNewSelection();
  first.toggle(ids[1]);
  await first.create();
  first.dispose();

  const emptyValues = new Map();
  const coldClient = createOrdinarySelectedReviewClient({ ...f,
    storage: { getItem: key => emptyValues.get(key) ?? null,
      setItem: (key, value) => emptyValues.set(key, value) } });
  const requestStart = f.requests.length;
  const cold = createOrdinarySelectedReviewController({ job_id: f.jobId,
    scopeView: f.scopeView, client: coldClient, eventTarget: new EventTarget() });
  await cold.initialise();
  assert.equal(cold.getState().state, 'DISCOVERY_REQUIRED');
  assert.equal(cold.getState().discoveredReviewGroupCount, 2);
  assert.equal(emptyValues.size, 0);
  const chosen = cold.getState().discoveredReviewGroups[1];
  await cold.openDiscoveredReviewGroup(chosen);
  assert.equal(cold.getState().state, 'SAVED', cold.getState().message);
  assert.equal(cold.getState().batch.selected_review_batch_id, chosen.selected_review_batch_id);
  assert.ok(f.requests.slice(requestStart).every(row => row.method === 'GET'));
  cold.dispose();
});

test('discovery refuses reordered scope and orphan drafts, then recovers an interrupted local pointer save', async t => {
  const f = await createOrdinarySelectedReviewBrowserFixture(t);
  const firstClient = createOrdinarySelectedReviewClient(f);
  const first = createOrdinarySelectedReviewController({ job_id: f.jobId,
    scopeView: f.scopeView, client: firstClient, eventTarget: f.eventTarget });
  await first.initialise();
  const ids = f.scopeView.proposals.slice(0, 2).map(row => row.candidate_id);
  ids.forEach(id => first.toggle(id));
  await first.create();
  first.dispose();

  const values = new Map();
  let failPointer = false;
  const storage = { getItem: key => values.get(key) ?? null, setItem(key, value) {
    if (failPointer && key.includes(':create:v1:')) throw new Error('simulated local pointer failure');
    values.set(key, value);
  } };
  const client = createOrdinarySelectedReviewClient({ ...f, storage });
  const listed = await client.listReviewGroups({ job_id: f.jobId, limit: 10 });
  const reversed = structuredClone(listed.groups[0]);
  reversed.selected_candidate_ids.reverse();
  await assert.rejects(client.openDiscoveredGroup({ job_id: f.jobId,
    analysis_snapshot_id: listed.analysis_snapshot_id, group: reversed }), /RESPONSE_INVALID/);
  assert.equal(values.size, 0);

  failPointer = true;
  await assert.rejects(client.openDiscoveredGroup({ job_id: f.jobId,
    analysis_snapshot_id: listed.analysis_snapshot_id, group: listed.groups[0] }), /STORAGE_WRITE_FAILED/);
  assert.equal([...values.keys()].filter(key => key.includes(':batch:v1:')).length, 1);
  assert.equal([...values.keys()].filter(key => key.includes(':create:v1:')).length, 0);
  failPointer = false;
  await client.openDiscoveredGroup({ job_id: f.jobId,
    analysis_snapshot_id: listed.analysis_snapshot_id, group: listed.groups[0] });
  const createKey = [...values.keys()].find(key => key.includes(':create:v1:'));
  values.delete(createKey);
  const batchKey = [...values.keys()].find(key => key.includes(':batch:v1:'));
  const orphan = JSON.parse(values.get(batchKey));
  orphan.candidates[0].draft_revision = 1;
  orphan.candidates[0].draft = { decision: 'DEFER', reason: 'Unsent orphan note.', edited_value: null };
  values.set(batchKey, JSON.stringify(orphan));
  const before = new Map(values);
  await assert.rejects(client.openDiscoveredGroup({ job_id: f.jobId,
    analysis_snapshot_id: listed.analysis_snapshot_id, group: listed.groups[0] }), /STATE_CHANGED/);
  assert.deepEqual(values, before);
});

test('a local create that appears during automatic discovery wins unchanged', async t => {
  const f = await createOrdinarySelectedReviewBrowserFixture(t);
  const firstClient = createOrdinarySelectedReviewClient(f);
  const first = createOrdinarySelectedReviewController({ job_id: f.jobId,
    scopeView: f.scopeView, client: firstClient, eventTarget: f.eventTarget });
  await first.initialise();
  first.toggle(f.scopeView.proposals[0].candidate_id);
  await first.create();
  await assert.rejects(firstClient.prepareReplay({
    source_job_id: `ordinary-analysis-job:${'9'.repeat(64)}`,
    target_job_id: f.jobId,
    source_selected_review_batch_id: `ordinary-selected-review-batch:${'8'.repeat(64)}`,
    target_selected_review_batch_id: first.getState().batch.selected_review_batch_id,
    source_review_overlay_id: `review-overlay:${'7'.repeat(64)}`,
    expected_source_overlay_head_id: `review-overlay:${'6'.repeat(64)}`,
    expected_target_overlay_head_id: first.getState().batch.overlay_head_id
  }));
  first.dispose();
  const savedCreate = [...f.values].find(([key]) => key.includes(':create:v1:'));
  const savedBatch = [...f.values].find(([key]) => key.includes(':batch:v1:'));
  const savedReplay = [...f.values].find(([key]) => key.includes(':replay:v1:'));
  const values = new Map();
  let injected = false;
  const storage = { getItem: key => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value) };
  const client = createOrdinarySelectedReviewClient({ ...f, storage, fetcher: async (url, options) => {
    const target = new URL(url, 'https://preview.example');
    if (!injected && target.searchParams.has('selected_review_batch_id')
      && !target.searchParams.has('view')) {
      injected = true;
      values.set(savedBatch[0], savedBatch[1]);
      values.set(savedCreate[0], savedCreate[1]);
      values.set(savedReplay[0], savedReplay[1]);
    }
    return f.fetcher(url, options);
  } });
  const cold = createOrdinarySelectedReviewController({ job_id: f.jobId,
    scopeView: f.scopeView, client, eventTarget: new EventTarget() });
  await cold.initialise();
  assert.equal(cold.getState().state, 'SAVED', cold.getState().message);
  assert.equal(values.get(savedCreate[0]), savedCreate[1]);
  assert.equal(values.get(savedBatch[0]), savedBatch[1]);
  assert.equal(cold.getState().correctionReuse.state, 'PENDING');
  assert.equal(cold.getState().correctionReuse.operation.replay_request_id,
    JSON.parse(savedReplay[1]).operation.replay_request_id);
  cold.dispose();
});

test('a pending local create that appears during discovery keeps exact bytes and can retry', async t => {
  const f = await createOrdinarySelectedReviewBrowserFixture(t);
  const firstClient = createOrdinarySelectedReviewClient(f);
  const first = createOrdinarySelectedReviewController({ job_id: f.jobId,
    scopeView: f.scopeView, client: firstClient, eventTarget: f.eventTarget });
  await first.initialise();
  first.toggle(f.scopeView.proposals[0].candidate_id);
  await first.create();
  first.dispose();
  const savedCreate = [...f.values].find(([key]) => key.includes(':create:v1:'));
  const pending = JSON.parse(savedCreate[1]);
  pending.status = 'PENDING';
  pending.selected_review_batch_id = null;
  const pendingBytes = JSON.stringify(pending);
  const values = new Map();
  let injected = false;
  const storage = { getItem: key => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value) };
  const client = createOrdinarySelectedReviewClient({ ...f, storage, fetcher: async (url, options) => {
    const target = new URL(url, 'https://preview.example');
    if (!injected && target.searchParams.has('selected_review_batch_id')
      && !target.searchParams.has('view')) {
      injected = true;
      values.set(savedCreate[0], pendingBytes);
    }
    return f.fetcher(url, options);
  } });
  const requestStart = f.requests.length;
  const cold = createOrdinarySelectedReviewController({ job_id: f.jobId,
    scopeView: f.scopeView, client, eventTarget: new EventTarget() });
  await cold.initialise();
  assert.equal(cold.getState().createPending, true);
  assert.equal(values.get(savedCreate[0]), pendingBytes);
  assert.ok(f.requests.slice(requestStart).every(row => row.method === 'GET'));
  await cold.retryCreate();
  assert.equal(cold.getState().state, 'SAVED', cold.getState().message);
  assert.equal(f.requests.slice(requestStart).filter(row => row.method === 'POST').length, 1);
  cold.dispose();
});

test('a saved EDIT with a lost acknowledgement retains its exact request and later unsent note', async t => {
  const f = await createOrdinarySelectedReviewBrowserFixture(t);
  let drop = true;
  const client = createOrdinarySelectedReviewClient({ ...f, fetcher: async (url, options) => {
    const response = await f.fetcher(url, options);
    if (options?.body && JSON.parse(options.body).action === 'append_decision' && drop) {
      drop = false;
      throw new Error('Synthetic lost acknowledgement');
    }
    return response;
  } });
  const controller = createOrdinarySelectedReviewController({ job_id: f.jobId,
    scopeView: f.scopeView, client, eventTarget: f.eventTarget });
  await controller.initialise();
  const id = f.scopeView.proposals[0].candidate_id;
  controller.toggle(id);
  await controller.create();
  const edited = { ...controller.getState().batch.items[0].current_value, subject: 'Synthetic corrected subject.' };
  await controller.updateDraft(id, { decision: 'EDIT' });
  assert.deepEqual(controller.getState().draftsByCandidateId[id].edited_value,
    controller.getState().batch.items[0].current_value);
  await controller.updateDraft(id, { edited_value: edited, reason: 'Original submitted note.' });
  await controller.decide({ candidateId: id, decision: 'EDIT' });
  assert.equal(controller.getState().state, 'REFRESH_REQUIRED');
  assert.equal(controller.getState().draftsByCandidateId[id].pending, true);
  await controller.updateDraft(id, { reason: 'Later note, not submitted.' });
  await controller.refresh();
  assert.equal(controller.getState().batch.items[0].current_review_state, 'ACCEPTED');
  assert.deepEqual(controller.getState().batch.items[0].current_value, edited);
  assert.equal(controller.getState().draftsByCandidateId[id].reason, 'Later note, not submitted.');
  await controller.retryPending(id);
  const decisions = f.requests.filter(row => row.body?.action === 'append_decision');
  assert.equal(decisions.length, 2);
  assert.equal(decisions[0].request_json, decisions[1].request_json);
  assert.equal(controller.getState().draftsByCandidateId[id].acknowledgement.overlay.reason, 'Original submitted note.');
  assert.equal(controller.getState().draftsByCandidateId[id].dirty, true);
  controller.dispose();
});

test('a terminal replacement retry keeps its exact request and a later unsent note across reopening', async t => {
  const f = await createOrdinarySelectedReviewBrowserFixture(t);
  let dropReplacement = true;
  const client = createOrdinarySelectedReviewClient({ ...f, fetcher: async (url, options) => {
    const request = options?.body ? JSON.parse(options.body) : null;
    const response = await f.fetcher(url, options);
    if (request?.action === 'append_decision'
      && request.revision_intent === 'REPLACE_TERMINAL' && dropReplacement) {
      dropReplacement = false;
      throw new Error('Synthetic lost replacement acknowledgement');
    }
    return response;
  } });
  const createController = () => createOrdinarySelectedReviewController({ job_id: f.jobId,
    scopeView: f.scopeView, client, eventTarget: f.eventTarget });
  const controller = createController();
  await controller.initialise();
  const id = f.scopeView.proposals[0].candidate_id;
  controller.toggle(id);
  await controller.create();
  await controller.decide({ candidateId: id, decision: 'DEFER' });
  controller.beginTerminalEdit(id);
  await controller.updateDraft(id, { reason: 'Submitted replacement note.' });
  await controller.decide({ candidateId: id, decision: 'ACCEPT',
    revisionIntent: 'REPLACE_TERMINAL' });
  assert.equal(controller.getState().state, 'REFRESH_REQUIRED');
  assert.equal(controller.getState().draftsByCandidateId[id].pending, true);
  assert.equal(controller.getState().draftsByCandidateId[id].pendingDraft.reason,
    'Submitted replacement note.');
  await controller.updateDraft(id, { reason: 'Later note, not submitted.' });
  await controller.retryPending(id);
  const replacements = f.requests.filter(row => row.body?.revision_intent === 'REPLACE_TERMINAL');
  assert.equal(replacements.length, 2);
  assert.equal(replacements[0].request_json, replacements[1].request_json);
  assert.equal(controller.getState().draftsByCandidateId[id].reason, 'Later note, not submitted.');
  assert.equal(controller.getState().draftsByCandidateId[id].dirty, true);
  controller.dispose();
  const reopened = createController();
  await reopened.initialise();
  assert.equal(reopened.getState().batch.items[0].current_review_state, 'ACCEPTED');
  assert.equal(reopened.getState().draftsByCandidateId[id].reason, 'Later note, not submitted.');
  assert.equal(reopened.getState().draftsByCandidateId[id].editingTerminal, false);
  reopened.beginTerminalEdit(id);
  assert.equal(reopened.getState().draftsByCandidateId[id].reason, 'Later note, not submitted.');
  reopened.dispose();
});

test('a retained terminal draft reopens from history without moving the current group', async t => {
  const f = await createOrdinarySelectedReviewBrowserFixture(t);
  const client = createOrdinarySelectedReviewClient(f);
  const controller = createOrdinarySelectedReviewController({ job_id: f.jobId,
    scopeView: f.scopeView, client, eventTarget: f.eventTarget });
  await controller.initialise();
  const [firstId, secondId] = f.scopeView.proposals.slice(0, 2).map(row => row.candidate_id);
  controller.toggle(firstId);
  await controller.create();
  const previousBatchId = controller.getState().activeSelectedReviewBatchId;
  await controller.decide({ candidateId: firstId, decision: 'DEFER' });
  controller.beginTerminalEdit(firstId);
  await controller.updateDraft(firstId, { reason: 'Retained historical draft.' });
  assert.equal(controller.getState().canRetainTerminalDrafts, true);
  await controller.beginNewSelection({ preserveTerminalDrafts: true });
  controller.toggle(secondId);
  await controller.create();
  const currentBatchId = controller.getState().activeSelectedReviewBatchId;
  assert.notEqual(currentBatchId, previousBatchId);
  const createKey = [...f.values.keys()].find(key => key.includes(':create:v1:'));
  const createPointerBytes = f.values.get(createKey);
  const postsBeforeOpen = f.requests.filter(row => row.method === 'POST').length;
  const getsBeforeOpen = f.requests.filter(row => row.method === 'GET').length;

  await controller.openReviewGroup({ selected_review_batch_id: previousBatchId });
  const reopened = controller.getState();
  assert.equal(reopened.activeSelectedReviewBatchId, currentBatchId);
  assert.equal(reopened.displayedSelectedReviewBatchId, previousBatchId);
  assert.equal(reopened.draftsByCandidateId[firstId].reason, 'Retained historical draft.');
  assert.equal(reopened.draftsByCandidateId[firstId].dirty, true);
  assert.equal(reopened.draftsByCandidateId[firstId].editingTerminal, true);
  assert.equal(f.values.get(createKey), createPointerBytes);
  assert.equal(f.requests.filter(row => row.method === 'POST').length, postsBeforeOpen);
  assert.equal(f.requests.filter(row => row.method === 'GET').length, getsBeforeOpen + 2);
  assert.doesNotMatch(JSON.stringify(reopened.reviewGroups), /request_json|create_batch/);
  assert.equal(reopened.canRetainTerminalDrafts, false);
  await controller.beginNewSelection({ preserveTerminalDrafts: true });
  assert.equal(controller.getState().displayedSelectedReviewBatchId, previousBatchId);
  assert.equal(f.requests.filter(row => row.method === 'POST').length, postsBeforeOpen);

  await controller.showCurrentReview();
  assert.equal(controller.getState().displayedSelectedReviewBatchId, currentBatchId);
  assert.equal(f.values.get(createKey), createPointerBytes);
  await controller.beginNewSelection();
  assert.equal(controller.getState().state, 'UNSAVED');
  assert.equal(controller.getState().batch, null);
  controller.dispose();
});

test('refresh cannot silently bind this tab\'s note to another tab\'s newer draft', async t => {
  const f = await createOrdinarySelectedReviewBrowserFixture(t);
  const client = createOrdinarySelectedReviewClient(f);
  const other = createOrdinarySelectedReviewClient(f);
  const controller = createOrdinarySelectedReviewController({ job_id: f.jobId,
    scopeView: f.scopeView, client, eventTarget: f.eventTarget });
  await controller.initialise();
  const id = f.scopeView.proposals[0].candidate_id;
  controller.toggle(id);
  await controller.create();
  await controller.updateDraft(id, { reason: 'This tab\'s note.' });
  const scope = { job_id: f.jobId, selected_review_batch_id: controller.getState().batch.selected_review_batch_id };
  await other.updateDraft({ ...scope, candidate_id: id, expected_draft_revision: 1,
    draft: { decision: 'DEFER', reason: 'Other tab\'s newer note.', edited_value: null } });
  await controller.refresh();
  assert.equal(controller.getState().draftsByCandidateId[id].reason, 'This tab\'s note.');
  assert.equal(controller.getState().draftsByCandidateId[id].conflict, true);
  await controller.decide({ candidateId: id, decision: 'DEFER' });
  assert.equal(f.requests.filter(row => row.body?.action === 'append_decision').length, 0);
  assert.equal((await client.readBatch(scope)).candidates[0].draft.reason, 'Other tab\'s newer note.');
  await controller.beginNewIntent(id);
  assert.equal((await client.readBatch(scope)).candidates[0].draft.reason, 'This tab\'s note.');
  await controller.decide({ candidateId: id, decision: 'DEFER' });
  assert.equal(controller.getState().draftsByCandidateId[id].acknowledgement.overlay.reason, 'This tab\'s note.');
  controller.dispose();
});

test('one publication click persists an exact uncertain request and a cold retry confirms it', async t => {
  const f = await createOrdinarySelectedReviewBrowserFixture(t);
  let loseFirstPublication = true;
  const client = createOrdinarySelectedReviewClient({ ...f, fetcher: async (url, options) => {
    const request = options?.body ? JSON.parse(options.body) : null;
    const response = await f.fetcher(url, options);
    if (request?.action === 'publish_reviewed_version' && loseFirstPublication) {
      loseFirstPublication = false;
      throw new Error('Synthetic lost publication acknowledgement');
    }
    return response;
  } });
  const createController = () => createOrdinarySelectedReviewController({ job_id: f.jobId,
    scopeView: f.scopeView, client, eventTarget: f.eventTarget });
  const controller = createController();
  await controller.initialise();
  const id = f.scopeView.proposals[0].candidate_id;
  controller.toggle(id);
  await controller.create();
  await controller.decide({ candidateId: id, decision: 'ACCEPT' });
  assert.equal(controller.getState().publication.state, 'READY');
  assert.equal(controller.getState().publication.canPublish, true);
  controller.beginTerminalEdit(id);
  assert.equal(controller.getState().publication.canPublish, false);
  controller.closeTerminalEdit(id);
  assert.equal(controller.getState().publication.canPublish, true);
  await controller.publishReviewedVersion();
  assert.equal(controller.getState().publication.state, 'PENDING');
  controller.dispose();

  const reopened = createController();
  await reopened.initialise();
  assert.equal(reopened.getState().publication.state, 'PENDING');
  await reopened.retryPublication();
  const state = reopened.getState();
  assert.equal(state.publication.state, 'PUBLISHED');
  assert.match(state.publication.acknowledgement.storyline_release_id,
    /^storyline-release:[a-f0-9]{64}$/);
  const publications = f.requests.filter(row => row.body?.action === 'publish_reviewed_version');
  assert.equal(publications.length, 2);
  assert.equal(publications[1].request_json, publications[0].request_json);
  const saved = await f.memory.readVersioned(f.snapshot.analysis_snapshot_id);
  assert.equal(saved.state.release_pointer.active_release_id,
    state.publication.acknowledgement.storyline_release_id);
  reopened.dispose();
});
