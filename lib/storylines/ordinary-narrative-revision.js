'use strict';

const { isDeepStrictEqual } = require('node:util');
const { contentId } = require('./phase0-analysis');
const { assertGroundedNarrativeInput } = require('./grounded-narrative-input');
const { assertGroundedNarrativeRequest, validateGroundedNarrativeOutput }
  = require('./grounded-narrative-generation');

const STORE_SCHEMA = 'storylines-phase1b-review-store/1.0.0';
const MODEL_RUN_SCHEMA = 'storylines-narrative-model-run/1.0.0';
const REVISION_SCHEMA = 'storylines-ordinary-narrative-revision/1.0.0';
const UUID_V4 = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const RELEASE_ID = /^storyline-release:[a-f0-9]{64}$/;
const SNAPSHOT_ID = /^analysis-snapshot:[a-f0-9]{64}$/;
const NARRATIVE_INPUT_ID = /^narrative-input:[a-f0-9]{64}$/;
const NARRATIVE_REVISION_ID = /^narrative-revision:[a-f0-9]{64}$/;
const NARRATIVE_MODEL_RUN_ID = /^narrative-model-run:[a-f0-9]{64}$/;
const MAX_DEPTH = 64;
const MAX_NODES = 100000;
const MAX_WORKSPACE_NODES = 1000000;

function fail(code) { throw new Error(`NARRATIVE_${code}`); }
function exactKeys(value, keys) {
  return value && typeof value === 'object' && !Array.isArray(value)
    && Object.keys(value).sort().join('\0') === [...keys].sort().join('\0');
}
function nonblank(value) { return typeof value === 'string' && value.trim().length > 0; }
function matches(pattern, value) { return typeof value === 'string' && pattern.test(value); }
function isoTime(value) {
  if (typeof value !== 'string') return false;
  const parsed = new Date(value);
  return !Number.isNaN(parsed.valueOf()) && parsed.toISOString() === value;
}
function clonePlain(value, state = { seen: new Set(), nodes: 0 }, depth = 0) {
  state.nodes += 1;
  if (depth > MAX_DEPTH || state.nodes > (state.maximumNodes ?? MAX_NODES)) fail('PLAIN_DATA_INVALID');
  if (value === null || ['string', 'boolean'].includes(typeof value)) return value;
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (!value || typeof value !== 'object' || state.seen.has(value)) fail('PLAIN_DATA_INVALID');
  const prototype = Object.getPrototypeOf(value);
  if (Array.isArray(value) ? prototype !== Array.prototype
    : ![Object.prototype, null].includes(prototype)) fail('PLAIN_DATA_INVALID');
  const descriptors = Object.getOwnPropertyDescriptors(value);
  if (Reflect.ownKeys(descriptors).some(key => typeof key !== 'string'
    || descriptors[key].get || descriptors[key].set
    || (descriptors[key].enumerable !== true && !(Array.isArray(value) && key === 'length')))) {
    fail('PLAIN_DATA_INVALID');
  }
  state.seen.add(value);
  let copy;
  if (Array.isArray(value)) {
    const keys = Object.keys(value);
    if (keys.length !== value.length
      || keys.some((key, index) => key !== String(index))) fail('PLAIN_DATA_INVALID');
    copy = value.map(item => clonePlain(item, state, depth + 1));
  } else {
    copy = Object.fromEntries(Object.entries(descriptors)
      .map(([key, descriptor]) => [key, clonePlain(descriptor.value, state, depth + 1)]));
  }
  state.seen.delete(value);
  return copy;
}

function cloneWorkspace(state) {
  return clonePlain(state, { seen: new Set(), nodes: 0, maximumNodes: MAX_WORKSPACE_NODES });
}

function acceptedNarrativeFacts(reviewed) {
  const facts = (reviewed.accepted_revisions || []).map(row => ({
    occurrence_id: row.occurrence_id, revision_id: row.revision_id,
    concept_id: row.concept_id, value: clonePlain(row.value),
    evidence_span_ids: [...(row.evidence_span_ids || [row.evidence_span_id])].sort()
  }));
  for (const row of reviewed.accepted_lawyer_facts || []) {
    facts.push({ occurrence_id: row.occurrence_id, revision_id: row.authored_revision_id,
      concept_id: row.concept_id, value: clonePlain(row.value),
      evidence_span_ids: [...row.evidence_span_ids].sort() });
  }
  return facts;
}

function assertNarrativeInput(state, input, releaseId) {
  try { assertGroundedNarrativeInput(input); } catch { fail('INPUT_INVALID'); }
  if (input.storyline_release_id !== releaseId || input.facts.length === 0) fail('INPUT_INVALID');
  const release = state.releases?.[releaseId];
  const reviewed = release && state.reviewed_snapshots?.[release.reviewed_snapshot_id];
  const trust = reviewed && state.trust_envelopes?.[reviewed.trust_envelope_id];
  if (!release || release.storyline_release_id !== releaseId || release.release_state !== 'REVIEWED'
    || release.analysis_snapshot_id !== state.analysis_snapshot?.analysis_snapshot_id
    || release.transaction_id !== state.analysis_snapshot?.transaction_id
    || input.analysis_snapshot_id !== release.analysis_snapshot_id
    || input.transaction_id !== release.transaction_id || !reviewed || !trust
    || reviewed.analysis_snapshot_id !== release.analysis_snapshot_id
    || trust.analysis_snapshot_id !== release.analysis_snapshot_id) fail('RELEASE_INVALID');
  const expectedFacts = acceptedNarrativeFacts(reviewed);
  if (!isDeepStrictEqual(input.facts, expectedFacts)
    || !isDeepStrictEqual(input.limitations.execution_coverage,
      trust.execution_coverage)
    || !isDeepStrictEqual(input.limitations.source_scope, trust.source_scope ?? null)
    || !isDeepStrictEqual(input.limitations.excluded_items,
      trust.excluded_items)) fail('INPUT_INVALID');
  return input;
}

function normaliseAssertions(input, assertions) {
  try { return validateGroundedNarrativeOutput({ input, output: { assertions } }).assertions; }
  catch { fail('ASSERTIONS_INVALID'); }
}

function assertDraft(input, draft, rawOutput) {
  let expected;
  try { expected = validateGroundedNarrativeOutput({ input, output: rawOutput }); }
  catch { fail('DRAFT_INVALID'); }
  try { clonePlain(draft); } catch { fail('DRAFT_INVALID'); }
  if (!isDeepStrictEqual(draft, expected)) fail('DRAFT_INVALID');
  return draft;
}

function assertModelRun(input, modelRun, draft) {
  clonePlain(modelRun);
  if (!exactKeys(modelRun, ['narrative_model_run_id', 'schema', 'narrative_input_id',
    'request', 'response', 'generated_at']) || modelRun.schema !== MODEL_RUN_SCHEMA
    || !matches(NARRATIVE_MODEL_RUN_ID, modelRun.narrative_model_run_id)
    || modelRun.narrative_input_id !== input.narrative_input_id
    || !isoTime(modelRun.generated_at) || !modelRun.request || !modelRun.response
    || !exactKeys(modelRun.request, ['purpose', 'contract_version', 'prompt_template',
      'prompt_template_digest', 'narrative_input', 'request_digest'])
    || !isDeepStrictEqual(modelRun.request.narrative_input, input)
    || !nonblank(modelRun.response.provider) || !nonblank(modelRun.response.model)
    || !modelRun.response.parameters || typeof modelRun.response.parameters !== 'object'
    || Array.isArray(modelRun.response.parameters) || !modelRun.response.output
    || typeof modelRun.response.output !== 'object' || Array.isArray(modelRun.response.output)
    || !modelRun.response.usage || typeof modelRun.response.usage !== 'object'
    || Array.isArray(modelRun.response.usage)) fail('MODEL_RUN_INVALID');
  try { assertGroundedNarrativeRequest(modelRun.request); } catch { fail('MODEL_RUN_INVALID'); }
  const body = clonePlain(modelRun);
  delete body.narrative_model_run_id;
  if (modelRun.narrative_model_run_id !== contentId('narrative-model-run', body)) {
    fail('MODEL_RUN_INVALID');
  }
  assertDraft(input, draft, modelRun.response.output);
  return modelRun;
}

function requestFingerprint(kind, command, assertionIds = []) {
  const body = kind === 'GENERATED'
    ? { revision_kind: kind, storyline_release_id: command.storyline_release_id,
      narrative_input_id: command.narrative_input.narrative_input_id,
      narrative_model_run_id: command.model_run.narrative_model_run_id,
      assertion_ids: assertionIds, actor_id: command.actor_id }
    : kind === 'EDITED'
      ? { revision_kind: kind, parent_narrative_revision_id: command.parent_narrative_revision_id,
        assertion_ids: assertionIds, actor_id: command.actor_id }
      : { revision_kind: kind,
        parent_narrative_revision_id: command.parent_narrative_revision_id,
        actor_id: command.actor_id };
  return contentId('narrative-operation-request', body);
}

function revisionFingerprint(revision) {
  if (revision.revision_kind === 'GENERATED') return contentId('narrative-operation-request', {
    revision_kind: 'GENERATED', storyline_release_id: revision.storyline_release_id,
    narrative_input_id: revision.narrative_input_id,
    narrative_model_run_id: revision.generation_provenance.narrative_model_run_id,
    assertion_ids: revision.assertions.map(row => row.assertion_id), actor_id: revision.actor_id
  });
  if (revision.revision_kind === 'EDITED') return contentId('narrative-operation-request', {
    revision_kind: 'EDITED',
    parent_narrative_revision_id: revision.parent_narrative_revision_id,
    assertion_ids: revision.assertions.map(row => row.assertion_id), actor_id: revision.actor_id
  });
  return contentId('narrative-operation-request', { revision_kind: 'ACCEPTED',
    parent_narrative_revision_id: revision.parent_narrative_revision_id,
    actor_id: revision.actor_id });
}

function narrativeCollections(state) {
  return {
    revisions: Object.hasOwn(state, 'narrative_revisions') ? state.narrative_revisions : {},
    heads: Object.hasOwn(state, 'narrative_heads') ? state.narrative_heads : {},
    operations: Object.hasOwn(state, 'narrative_operations') ? state.narrative_operations : {}
  };
}

function revisionBody(revision) {
  const body = clonePlain(revision);
  delete body.narrative_revision_id;
  return body;
}

function assertRecordShape(revision) {
  const generated = revision?.revision_kind === 'GENERATED';
  const accepted = revision?.revision_kind === 'ACCEPTED';
  const keys = ['narrative_revision_id', 'schema', 'revision_kind', 'support_status',
    'storyline_release_id', 'analysis_snapshot_id', 'narrative_input_id',
    'parent_narrative_revision_id', 'assertions', 'actor_id', 'recorded_at', 'request_id',
    ...(generated ? ['narrative_input', 'generation_provenance'] : []),
    ...(accepted ? ['reviewed_by', 'reviewed_at'] : [])];
  if (!exactKeys(revision, keys) || revision.schema !== REVISION_SCHEMA
    || !['GENERATED', 'EDITED', 'ACCEPTED'].includes(revision.revision_kind)
    || revision.support_status !== (accepted ? 'HUMAN_REVIEWED' : 'DRAFT')
    || !matches(NARRATIVE_REVISION_ID, revision.narrative_revision_id)
    || !matches(RELEASE_ID, revision.storyline_release_id)
    || !matches(SNAPSHOT_ID, revision.analysis_snapshot_id)
    || !matches(NARRATIVE_INPUT_ID, revision.narrative_input_id)
    || (revision.parent_narrative_revision_id !== null
      && !matches(NARRATIVE_REVISION_ID, revision.parent_narrative_revision_id))
    || !matches(UUID_V4, revision.request_id) || !nonblank(revision.actor_id)
    || !isoTime(revision.recorded_at)
    || (accepted && (revision.reviewed_by !== revision.actor_id
      || revision.reviewed_at !== revision.recorded_at))
    || revision.narrative_revision_id !== contentId('narrative-revision',
      revisionBody(revision))) fail('STATE_INVALID');
}

function assertOrdinaryNarrativeState(state) {
  cloneWorkspace(state);
  if (!state || state.schema !== STORE_SCHEMA || !state.analysis_snapshot
    || !matches(SNAPSHOT_ID, state.analysis_snapshot.analysis_snapshot_id)
    || !nonblank(state.analysis_snapshot.transaction_id)) fail('STATE_INVALID');
  const { revisions, heads, operations } = narrativeCollections(state);
  if (!revisions || typeof revisions !== 'object' || Array.isArray(revisions)
    || !heads || typeof heads !== 'object' || Array.isArray(heads)
    || !operations || typeof operations !== 'object' || Array.isArray(operations)
    || Object.entries(heads).some(([releaseId, headId]) => !matches(RELEASE_ID, releaseId)
      || !matches(NARRATIVE_REVISION_ID, headId) || !Object.hasOwn(revisions, headId))) {
    fail('STATE_INVALID');
  }
  const visiting = new Set();
  const valid = new Map();
  function visit(id) {
    if (valid.has(id)) return valid.get(id);
    if (visiting.has(id)) fail('STATE_INVALID');
    const revision = revisions[id];
    if (!revision || revision.narrative_revision_id !== id) fail('STATE_INVALID');
    assertRecordShape(revision);
    visiting.add(id);
    let input;
    if (revision.revision_kind === 'GENERATED') {
      if (revision.parent_narrative_revision_id !== null) {
        const parent = visit(revision.parent_narrative_revision_id);
        if (revision.storyline_release_id !== parent.revision.storyline_release_id
          || revision.analysis_snapshot_id !== parent.revision.analysis_snapshot_id
          || revision.narrative_input_id !== parent.revision.narrative_input_id) {
          fail('STATE_INVALID');
        }
      }
      input = assertNarrativeInput(state, revision.narrative_input,
        revision.storyline_release_id);
      assertModelRun(input, revision.generation_provenance, {
        narrative_input_id: input.narrative_input_id, narrative_status: 'GENERATED_DRAFT',
        citation_check: 'ELIGIBLE_REFERENCES_VALIDATED', semantic_review: 'NOT_REVIEWED',
        assertions: revision.assertions });
    } else {
      if (revision.parent_narrative_revision_id === null) fail('STATE_INVALID');
      const parent = visit(revision.parent_narrative_revision_id);
      input = parent.input;
      if (revision.storyline_release_id !== parent.revision.storyline_release_id
        || revision.analysis_snapshot_id !== parent.revision.analysis_snapshot_id
        || revision.narrative_input_id !== parent.revision.narrative_input_id) fail('STATE_INVALID');
      const raw = revision.assertions.map(row => ({ text: row.text,
        references: clonePlain(row.references) }));
      if (!isDeepStrictEqual(revision.assertions, normaliseAssertions(input, raw))) {
        fail('STATE_INVALID');
      }
      if (revision.revision_kind === 'ACCEPTED'
        && (parent.revision.support_status !== 'DRAFT'
          || !isDeepStrictEqual(revision.assertions, parent.revision.assertions))) {
        fail('STATE_INVALID');
      }
    }
    visiting.delete(id);
    const result = { revision, input };
    valid.set(id, result);
    return result;
  }
  Object.keys(revisions).forEach(visit);
  const releaseIds = new Set(Object.values(revisions).map(row => row.storyline_release_id));
  if (!isDeepStrictEqual([...releaseIds].sort(), Object.keys(heads).sort())
    || Object.entries(heads).some(([releaseId, headId]) =>
      revisions[headId].storyline_release_id !== releaseId)) fail('STATE_INVALID');
  const childCounts = new Map(Object.keys(revisions).map(id => [id, 0]));
  for (const revision of Object.values(revisions)) {
    if (revision.parent_narrative_revision_id !== null) {
      if (!childCounts.has(revision.parent_narrative_revision_id)) fail('STATE_INVALID');
      childCounts.set(revision.parent_narrative_revision_id,
        childCounts.get(revision.parent_narrative_revision_id) + 1);
    }
  }
  const headIds = new Set(Object.values(heads));
  if (headIds.size !== Object.keys(heads).length
    || [...childCounts].some(([id, count]) => count !== (headIds.has(id) ? 0 : 1))) {
    fail('STATE_INVALID');
  }
  const revisionRequests = new Set();
  for (const [requestId, operation] of Object.entries(operations)) {
    if (!matches(UUID_V4, requestId) || !exactKeys(operation, ['request_id',
      'request_fingerprint', 'narrative_revision_id', 'revision_kind'])
      || operation.request_id !== requestId || !nonblank(operation.request_fingerprint)
      || !matches(NARRATIVE_REVISION_ID, operation.narrative_revision_id)
      || !['GENERATED', 'EDITED', 'ACCEPTED'].includes(operation.revision_kind)) {
      fail('STATE_INVALID');
    }
    const revision = revisions[operation.narrative_revision_id];
    if (!revision || revision.request_id !== requestId
      || revision.revision_kind !== operation.revision_kind
      || operation.request_fingerprint !== revisionFingerprint(revision)
      || revisionRequests.has(operation.narrative_revision_id)) fail('STATE_INVALID');
    revisionRequests.add(operation.narrative_revision_id);
  }
  if (revisionRequests.size !== Object.keys(revisions).length) fail('STATE_INVALID');
  return state;
}

function validateBaseCommand(command, keys) {
  clonePlain(command);
  if (!exactKeys(command, keys) || !matches(UUID_V4, command.request_id)
    || (command.expected_narrative_head_id !== null
      && !matches(NARRATIVE_REVISION_ID, command.expected_narrative_head_id))
    || !nonblank(command.actor_id) || !isoTime(command.recorded_at)) fail('COMMAND_INVALID');
}

function replayOrPrepare(state, command, kind, fingerprint, releaseId) {
  assertOrdinaryNarrativeState(state);
  const collections = narrativeCollections(state);
  const prior = collections.operations[command.request_id];
  if (prior) {
    if (prior.request_fingerprint !== fingerprint || prior.revision_kind !== kind) {
      fail('REQUEST_ID_CONFLICT');
    }
    return { replay: { state: cloneWorkspace(state),
      revision: clonePlain(collections.revisions[prior.narrative_revision_id]), replayed: true } };
  }
  const head = collections.heads[releaseId] || null;
  if (command.expected_narrative_head_id !== head) fail('HEAD_STALE');
  return { collections };
}

function save(state, command, kind, body, fingerprint) {
  const revision = { narrative_revision_id: contentId('narrative-revision', body), ...body };
  const next = cloneWorkspace(state);
  next.narrative_revisions = { ...(next.narrative_revisions || {}),
    [revision.narrative_revision_id]: revision };
  next.narrative_heads = { ...(next.narrative_heads || {}),
    [revision.storyline_release_id]: revision.narrative_revision_id };
  next.narrative_operations = { ...(next.narrative_operations || {}),
    [command.request_id]: { request_id: command.request_id, request_fingerprint: fingerprint,
      narrative_revision_id: revision.narrative_revision_id, revision_kind: kind } };
  assertOrdinaryNarrativeState(next);
  return { state: next, revision: clonePlain(revision), replayed: false };
}

function appendGeneratedNarrativeRevision(state, command) {
  const keys = ['request_id', 'expected_narrative_head_id', 'storyline_release_id',
    'narrative_input', 'model_run', 'draft', 'actor_id', 'recorded_at'];
  validateBaseCommand(command, keys);
  if (!matches(RELEASE_ID, command.storyline_release_id)) fail('COMMAND_INVALID');
  const input = assertNarrativeInput(state, command.narrative_input,
    command.storyline_release_id);
  assertModelRun(input, command.model_run, command.draft);
  const assertions = clonePlain(command.draft.assertions);
  const fingerprint = requestFingerprint('GENERATED', command,
    assertions.map(row => row.assertion_id));
  const prepared = replayOrPrepare(state, command, 'GENERATED', fingerprint,
    command.storyline_release_id);
  if (prepared.replay) return prepared.replay;
  const head = prepared.collections.heads[command.storyline_release_id] || null;
  if (head !== null) {
    const parent = prepared.collections.revisions[head];
    if (parent.storyline_release_id !== command.storyline_release_id
      || parent.narrative_input_id !== input.narrative_input_id) fail('INPUT_INVALID');
  }
  const body = { schema: REVISION_SCHEMA, revision_kind: 'GENERATED', support_status: 'DRAFT',
    storyline_release_id: command.storyline_release_id,
    analysis_snapshot_id: input.analysis_snapshot_id, narrative_input_id: input.narrative_input_id,
    parent_narrative_revision_id: head, assertions,
    narrative_input: clonePlain(input), generation_provenance: clonePlain(command.model_run),
    actor_id: command.actor_id, recorded_at: command.recorded_at,
    request_id: command.request_id };
  return save(state, command, 'GENERATED', body, fingerprint);
}

function appendEditedNarrativeRevision(state, command) {
  const keys = ['request_id', 'expected_narrative_head_id', 'parent_narrative_revision_id',
    'assertions', 'actor_id', 'recorded_at'];
  validateBaseCommand(command, keys);
  if (!matches(NARRATIVE_REVISION_ID, command.parent_narrative_revision_id)) {
    fail('COMMAND_INVALID');
  }
  assertOrdinaryNarrativeState(state);
  const parent = state.narrative_revisions?.[command.parent_narrative_revision_id];
  if (!parent) fail('COMMAND_INVALID');
  let ancestor = parent;
  while (ancestor.revision_kind !== 'GENERATED') {
    ancestor = state.narrative_revisions[ancestor.parent_narrative_revision_id];
  }
  const assertions = normaliseAssertions(ancestor.narrative_input, command.assertions);
  const fingerprint = requestFingerprint('EDITED', command,
    assertions.map(row => row.assertion_id));
  const prepared = replayOrPrepare(state, command, 'EDITED', fingerprint,
    parent.storyline_release_id);
  if (prepared.replay) return prepared.replay;
  if (prepared.collections.heads[parent.storyline_release_id]
    !== command.parent_narrative_revision_id) fail('HEAD_STALE');
  const body = { schema: REVISION_SCHEMA, revision_kind: 'EDITED', support_status: 'DRAFT',
    storyline_release_id: parent.storyline_release_id,
    analysis_snapshot_id: parent.analysis_snapshot_id, narrative_input_id: parent.narrative_input_id,
    parent_narrative_revision_id: parent.narrative_revision_id, assertions,
    actor_id: command.actor_id, recorded_at: command.recorded_at,
    request_id: command.request_id };
  return save(state, command, 'EDITED', body, fingerprint);
}

function appendAcceptedNarrativeRevision(state, command) {
  const keys = ['request_id', 'expected_narrative_head_id', 'parent_narrative_revision_id',
    'actor_id', 'recorded_at'];
  validateBaseCommand(command, keys);
  if (!matches(NARRATIVE_REVISION_ID, command.parent_narrative_revision_id)) {
    fail('COMMAND_INVALID');
  }
  assertOrdinaryNarrativeState(state);
  const parent = state.narrative_revisions?.[command.parent_narrative_revision_id];
  if (!parent || parent.support_status !== 'DRAFT') fail('COMMAND_INVALID');
  const fingerprint = requestFingerprint('ACCEPTED', command);
  const prepared = replayOrPrepare(state, command, 'ACCEPTED', fingerprint,
    parent.storyline_release_id);
  if (prepared.replay) return prepared.replay;
  if (prepared.collections.heads[parent.storyline_release_id]
    !== command.parent_narrative_revision_id) fail('HEAD_STALE');
  const body = { schema: REVISION_SCHEMA, revision_kind: 'ACCEPTED',
    support_status: 'HUMAN_REVIEWED', storyline_release_id: parent.storyline_release_id,
    analysis_snapshot_id: parent.analysis_snapshot_id, narrative_input_id: parent.narrative_input_id,
    parent_narrative_revision_id: parent.narrative_revision_id,
    assertions: clonePlain(parent.assertions), actor_id: command.actor_id,
    recorded_at: command.recorded_at, request_id: command.request_id,
    reviewed_by: command.actor_id, reviewed_at: command.recorded_at };
  return save(state, command, 'ACCEPTED', body, fingerprint);
}

module.exports = { REVISION_SCHEMA, appendAcceptedNarrativeRevision,
  appendEditedNarrativeRevision, appendGeneratedNarrativeRevision,
  assertOrdinaryNarrativeState };
