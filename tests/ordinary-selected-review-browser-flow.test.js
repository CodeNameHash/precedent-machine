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
