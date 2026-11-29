'use strict';

const { assertStorylineReleaseEntry } = require('../storylines/read-scope');
const { readNarrativeSupportAssessments, appendNarrativeSupportAssessment }
  = require('../storylines/narrative-support-assessment-store');
const RELEASE = /^storyline-release:[a-f0-9]{64}$/;
function fail(code) { throw new Error(`NARRATIVE_SUPPORT_RUNTIME_${code}`); }
function createNarrativeSupportAssessmentRuntime({ store, reviewer } = {}) {
  if (typeof window !== 'undefined') fail('SERVER_ONLY');
  if (!store || typeof store.readByStorylineReleaseId !== 'function'
    || typeof store.compareAndSwap !== 'function' || typeof reviewer?.reviewer_id !== 'string'
    || !reviewer.reviewer_id.trim() || reviewer.reviewer_id !== reviewer.reviewer_id.trim()) fail('CONFIG_INVALID');
  async function load(release) {
    if (typeof release !== 'string' || !RELEASE.test(release)) fail('RELEASE_INVALID');
    const entry = await store.readByStorylineReleaseId(release);
    if (!entry || !Number.isSafeInteger(entry.version) || entry.version < 0
      || entry.version === Number.MAX_SAFE_INTEGER
      || entry.analysis_snapshot_id !== entry.state?.analysis_snapshot?.analysis_snapshot_id) fail('WORKSPACE_INVALID');
    assertStorylineReleaseEntry(entry, release);
    return entry;
  }
  return Object.freeze({
    async read(storylineReleaseId, narrativeRevisionId) {
      const entry = await load(storylineReleaseId);
      return readNarrativeSupportAssessments({ state: entry.state,
        storyline_release_id: storylineReleaseId, narrative_revision_id: narrativeRevisionId });
    },
    async save(storylineReleaseId, assessment) {
      const selectedAssessment = structuredClone(assessment);
      const entry = await load(storylineReleaseId);
      const result = appendNarrativeSupportAssessment({ state: entry.state,
        storyline_release_id: storylineReleaseId, assessment: selectedAssessment });
      if (!result.replayed) await store.compareAndSwap(entry.analysis_snapshot_id, entry.version, result.state);
      return { assessment: result.assessment, replayed: result.replayed };
    }
  });
}
module.exports = { createNarrativeSupportAssessmentRuntime };
