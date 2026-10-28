'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { isDeepStrictEqual } = require('node:util');
const { prepareSavedReleaseComparisonMember } = require('./saved-release-comparison-member');
const { appendGeneratedNarrativeRevision, appendEditedNarrativeRevision }
  = require('../storylines/ordinary-narrative-revision');
const { readNarrativeSupportAssessments }
  = require('../storylines/narrative-support-assessment-store');
const { assertNarrativeSupportReview } = require('../storylines/narrative-support-review');

function fail(code) { throw new Error(`SAVED_RELEASE_NARRATIVE_${code}`); }
function keys(value, expected) {
  return value && typeof value === 'object' && !Array.isArray(value)
    && [Object.prototype, null].includes(Object.getPrototypeOf(value))
    && Reflect.ownKeys(value).length === expected.length
    && expected.every(key => {
      const descriptor = Object.getOwnPropertyDescriptor(value, key);
      return descriptor?.enumerable && Object.hasOwn(descriptor, 'value');
    });
}
function readPinned(file) {
  if (!keys(file, ['path', 'sha256']) || typeof file.path !== 'string'
    || !path.isAbsolute(file.path) || typeof file.sha256 !== 'string'
    || !/^[a-f0-9]{64}$/.test(file.sha256)) fail('CONFIG_INVALID');
  const descriptor = fs.openSync(file.path, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
  try {
    const stat = fs.fstatSync(descriptor);
    if (!stat.isFile() || stat.size < 1 || stat.size > 64 * 1024 * 1024) fail('FILE_INVALID');
    const bytes = fs.readFileSync(descriptor);
    if (bytes.length !== stat.size
      || createHash('sha256').update(bytes).digest('hex') !== file.sha256) fail('FILE_CHANGED');
    return JSON.parse(bytes.toString('utf8'));
  } finally { fs.closeSync(descriptor); }
}
function publicRevision(row) {
  return Object.fromEntries(['narrative_revision_id', 'parent_narrative_revision_id',
    'revision_kind', 'support_status', 'recorded_at', 'assertions'].map(key => [key, row[key]]));
}
function freeze(value) {
  if (value && typeof value === 'object') { Object.values(value).forEach(freeze); Object.freeze(value); }
  return value;
}
function copyConfig(value, depth = 0) {
  if (value === null || ['string', 'number', 'boolean'].includes(typeof value)) return value;
  if (!value || typeof value !== 'object' || depth > 8) fail('CONFIG_INVALID');
  const array = Array.isArray(value);
  if (array ? Object.getPrototypeOf(value) !== Array.prototype
    : ![Object.prototype, null].includes(Object.getPrototypeOf(value))) fail('CONFIG_INVALID');
  const result = array ? [] : {};
  for (const key of Reflect.ownKeys(value)) {
    if (array && key === 'length') continue;
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (typeof key !== 'string' || !descriptor.enumerable || !Object.hasOwn(descriptor, 'value')
      || (array && !/^(0|[1-9][0-9]*)$/.test(key))) fail('CONFIG_INVALID');
    Object.defineProperty(result, key, { value: copyConfig(descriptor.value, depth + 1),
      enumerable: true, writable: true, configurable: true });
  }
  if (array && Object.keys(result).length !== value.length) fail('CONFIG_INVALID');
  return result;
}

async function prepareSavedReleaseNarrative(options) {
  if (typeof window !== 'undefined') fail('SERVER_ONLY');
  options = copyConfig(options);
  if (!keys(options, ['release', 'generated', 'edits', 'assessments', 'expected_head_id'])
    || !Array.isArray(options.edits) || options.edits.length > 32
    || !Array.isArray(options.assessments) || options.assessments.length > 32
    || typeof options.expected_head_id !== 'string'
    || !/^narrative-revision:[a-f0-9]{64}$/.test(options.expected_head_id)) fail('CONFIG_INVALID');
  // Read artifacts before awaiting source verification, so callers cannot replace an in-flight selection.
  const generated = readPinned(options.generated);
  const edits = options.edits.map(readPinned);
  const assessments = options.assessments.map(readPinned);
  const headId = options.expected_head_id;
  const releaseOptions = options.release;
  const workspace = readPinned({ path: releaseOptions?.workspace_file,
    sha256: releaseOptions?.binding?.workspace_sha256 });
  const member = await prepareSavedReleaseComparisonMember(releaseOptions);
  const input = generated.narrative_input;
  if (generated.revision_kind !== 'GENERATED' || generated.support_status !== 'DRAFT'
    || generated.parent_narrative_revision_id !== null
    || input?.storyline_release_id !== member.binding.storyline_release_id
    || input.analysis_snapshot_id !== member.binding.analysis_snapshot_id
    || input.transaction_id !== member.binding.transaction_id
    || member.background_scope.excluded_positive_fact_ids.length
    || !isDeepStrictEqual(input.facts, member.facts)
    || !isDeepStrictEqual(input.evidence, member.evidence)
    || !isDeepStrictEqual(input.limitations, member.limitations)) fail('INPUT_MISMATCH');
  const created = appendGeneratedNarrativeRevision(workspace.state, {
    request_id: generated.request_id, expected_narrative_head_id: null,
    storyline_release_id: input.storyline_release_id, narrative_input: input,
    model_run: generated.generation_provenance,
    draft: { narrative_input_id: input.narrative_input_id, narrative_status: 'GENERATED_DRAFT',
      citation_check: 'ELIGIBLE_REFERENCES_VALIDATED', semantic_review: 'NOT_REVIEWED',
      assertions: generated.assertions },
    actor_id: generated.actor_id, recorded_at: generated.recorded_at });
  if (!isDeepStrictEqual(created.revision, generated)) fail('HISTORY_MISMATCH');
  let state = created.state;
  const revisions = [created.revision];
  for (const proof of edits) {
    const edited = appendEditedNarrativeRevision(state, proof.command);
    if (edited.replayed || !isDeepStrictEqual(edited.revision, proof.revision)) fail('HISTORY_MISMATCH');
    state = edited.state; revisions.push(edited.revision);
  }
  if (state.narrative_heads[input.storyline_release_id] !== headId) fail('HEAD_MISMATCH');
  const seen = new Set();
  for (const assessment of assessments) {
    if (seen.has(assessment.assessment_id)) fail('ASSESSMENT_DUPLICATE');
    seen.add(assessment.assessment_id);
    const checked = assertNarrativeSupportReview({ state, assessment });
    if (checked.request.storyline_release_id !== input.storyline_release_id) fail('ASSESSMENT_MISMATCH');
    state = { ...state, narrative_support_assessments: { ...state.narrative_support_assessments,
      [checked.assessment_id]: checked } };
  }
  const support = revisions.map(revision => {
    const read = readNarrativeSupportAssessments({ state, storyline_release_id: input.storyline_release_id,
      narrative_revision_id: revision.narrative_revision_id });
    return { schema: 'storylines-narrative-support-view/1.0.0',
      storyline_release_id: read.storyline_release_id, narrative_revision_id: read.narrative_revision_id,
      is_current_head: read.is_current_head, source_scope: read.source_scope,
      assessments: read.assessments.map(row => ({ assessment_id: row.assessment_id,
        reviewed_at: row.reviewed_at, outcome: row.outcome,
        assertion_checks: row.response.output.assertion_checks, fact_coverage: row.response.output.fact_coverage })) };
  });
  return freeze(structuredClone({ schema: 'storylines-saved-release-narrative/1.0.0',
    member_kind: 'SAVED_RELEASE', scope_key: member.scope_key, label: member.label,
    storyline_release_id: input.storyline_release_id, analysis_snapshot_id: input.analysis_snapshot_id,
    transaction_id: input.transaction_id, narrative_head_id: headId,
    revisions: revisions.map(publicRevision), support, evidence: member.evidence,
    facts: member.facts, limitations: member.limitations,
    source_scope: 'SUPPLIED_ELIGIBLE_FACTS_ONLY', eligible_fact_count: member.facts.length,
    whole_filing_complete: false, read_only: true, acceptance_changed: false, publication: false }));
}

module.exports = { prepareSavedReleaseNarrative };
