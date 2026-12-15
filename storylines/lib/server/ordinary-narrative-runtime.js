'use strict';

const { assertOrdinaryNarrativeState, appendGeneratedNarrativeRevision,
  appendEditedNarrativeRevision, appendAcceptedNarrativeRevision }
  = require('../storylines/ordinary-narrative-revision');
const { assertStorylineReleaseEntry } = require('../storylines/read-scope');
const { prepareGroundedNarrativeInput } = require('../storylines/grounded-narrative-input');
const { isDeepStrictEqual } = require('node:util');

const RELEASE_ID = /^storyline-release:[a-f0-9]{64}$/;

function fail(code) { throw new Error(`ORDINARY_NARRATIVE_RUNTIME_${code}`); }
function clone(value) { return JSON.parse(JSON.stringify(value)); }
function cloneCommand(value, seen = new Set(), budget = { nodes: 0 }, depth = 0) {
  if (++budget.nodes > 50000 || depth > 32) fail('COMMAND_INVALID');
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return value;
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (!value || typeof value !== 'object' || seen.has(value)) fail('COMMAND_INVALID');
  const array = Array.isArray(value);
  const prototype = Object.getPrototypeOf(value);
  if (array ? prototype !== Array.prototype : ![Object.prototype, null].includes(prototype)) {
    fail('COMMAND_INVALID');
  }
  const keys = Reflect.ownKeys(value);
  const descriptors = Object.getOwnPropertyDescriptors(value);
  if (keys.some(key => typeof key !== 'string')
    || (array && keys.length !== value.length + 1)) fail('COMMAND_INVALID');
  seen.add(value);
  const pairs = [];
  for (const key of keys) {
    if (array && key === 'length') continue;
    const descriptor = descriptors[key];
    if (!descriptor.enumerable || !Object.hasOwn(descriptor, 'value')
      || (array && (!/^(0|[1-9][0-9]*)$/.test(key) || Number(key) >= value.length))) {
      fail('COMMAND_INVALID');
    }
    pairs.push([key, cloneCommand(descriptor.value, seen, budget, depth + 1)]);
  }
  seen.delete(value);
  return array ? pairs.map(([, item]) => item) : Object.fromEntries(pairs);
}

function createOrdinaryNarrativeRuntime({ store, reviewer, reader,
  now = () => new Date().toISOString() }) {
  if (typeof window !== 'undefined') fail('SERVER_ONLY');
  if (!store || typeof store.readByStorylineReleaseId !== 'function'
    || typeof store.compareAndSwap !== 'function' || typeof now !== 'function'
    || !reviewer || typeof reviewer.reviewer_id !== 'string'
    || reviewer.reviewer_id.trim().length === 0
    || reviewer.reviewer_id !== reviewer.reviewer_id.trim()) fail('CONFIG_INVALID');
  const actorId = reviewer.reviewer_id;

  async function load(storylineReleaseId) {
    if (typeof storylineReleaseId !== 'string' || !RELEASE_ID.test(storylineReleaseId)) {
      fail('RELEASE_INVALID');
    }
    const entry = await store.readByStorylineReleaseId(storylineReleaseId);
    if (!entry || !Number.isSafeInteger(entry.version) || entry.version < 0
      || entry.version === Number.MAX_SAFE_INTEGER
      || entry.analysis_snapshot_id !== entry.state?.analysis_snapshot?.analysis_snapshot_id
      || entry.state?.releases?.[storylineReleaseId]?.storyline_release_id !== storylineReleaseId) {
      fail('WORKSPACE_INVALID');
    }
    assertStorylineReleaseEntry(entry, storylineReleaseId);
    assertOrdinaryNarrativeState(entry.state);
    return entry;
  }

  async function append(storylineReleaseId, command, transition) {
    const selectedCommand = cloneCommand(command);
    const entry = await load(storylineReleaseId);
    const result = transition(entry.state, { ...selectedCommand,
      actor_id: actorId, recorded_at: now() });
    if (result.revision.storyline_release_id !== storylineReleaseId) fail('RELEASE_MISMATCH');
    if (!result.replayed) {
      await store.compareAndSwap(entry.analysis_snapshot_id, entry.version, result.state);
    }
    return { revision: clone(result.revision), replayed: result.replayed };
  }

  return Object.freeze({
    async read(storylineReleaseId) {
      const entry = await load(storylineReleaseId);
      return { analysis_snapshot_id: entry.analysis_snapshot_id,
        narrative_head_id: entry.state.narrative_heads?.[storylineReleaseId] || null,
        narrative_revisions: Object.fromEntries(Object.entries(entry.state.narrative_revisions || {})
          .filter(([, revision]) => revision.storyline_release_id === storylineReleaseId)
          .map(([id, revision]) => [id, clone(revision)])) };
    },
    async saveGenerated(storylineReleaseId, command) {
      const selectedCommand = cloneCommand(command);
      if (!reader || typeof reader.read !== 'function'
        || typeof reader.readAllEvidence !== 'function') fail('VERIFIED_READER_REQUIRED');
      const verifiedInput = await prepareGroundedNarrativeInput({ reader,
        storyline_release_id: storylineReleaseId });
      if (!isDeepStrictEqual(selectedCommand.narrative_input, verifiedInput)) {
        fail('VERIFIED_INPUT_MISMATCH');
      }
      return append(storylineReleaseId, selectedCommand, appendGeneratedNarrativeRevision);
    },
    edit(storylineReleaseId, command) {
      return append(storylineReleaseId, command, appendEditedNarrativeRevision);
    },
    accept(storylineReleaseId, command) {
      return append(storylineReleaseId, command, appendAcceptedNarrativeRevision);
    }
  });
}

module.exports = { createOrdinaryNarrativeRuntime };
