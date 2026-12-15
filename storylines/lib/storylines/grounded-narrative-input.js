'use strict';

const { isDeepStrictEqual } = require('node:util');
const { contentId } = require('./phase0-analysis');
const { assertLawyerFactPublicProjection }
  = require('./ordinary-lawyer-fact-public-contract');

const SCHEMA = 'storylines-grounded-narrative-input/1.0.0';
const MAX_FACTS = 2000;
const MAX_EVIDENCE = 5000;
const MAX_BYTES = 8 * 1024 * 1024;
const RELEASE_ID = /^storyline-release:[a-f0-9]{64}$/;
const REVIEWED_SNAPSHOT_ID = /^reviewed-snapshot:[a-f0-9]{64}$/;
const SNAPSHOT_ID = /^analysis-snapshot:[a-f0-9]{64}$/;
const TRANSACTION_ID = /^[a-f0-9]{64}$/;
const OCCURRENCE_ID = /^occurrence:[a-f0-9]{64}$/;
const REVISION_ID = /^(?:revision|reviewed-revision|lawyer-authored-revision):[a-f0-9]{64}$/;
const CANDIDATE_ID = /^candidate:[a-f0-9]{64}$/;
const EVIDENCE_ID = /^evidence-span:[a-f0-9]{64}$/;
const DOCUMENT_ID = /^(?:document:)?[a-f0-9]{64}$/;
const SOURCE_UNIT_ID = /^source-unit:[a-f0-9]{64}$/;
const CONCEPT_ID = /^[a-z][a-z0-9_.-]{0,127}$/;
const MAX_DEPTH = 64;
const MAX_NODES = 100000;

function fail(code) { throw new Error(`GROUNDED_NARRATIVE_INPUT_${code}`); }
function exactKeys(value, keys) {
  return value && typeof value === 'object' && !Array.isArray(value)
    && Object.keys(value).sort().join('\0') === [...keys].sort().join('\0');
}

function clonePlain(value, state = { seen: new Set(), nodes: 0 }, depth = 0) {
  state.nodes += 1;
  if (depth > MAX_DEPTH || state.nodes > MAX_NODES) fail('PLAIN_DATA_INVALID');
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

function deepFreeze(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.values(value).forEach(deepFreeze);
    Object.freeze(value);
  }
  return value;
}

function uniqueExact(values, pattern) {
  return Array.isArray(values) && values.every(value => typeof value === 'string'
    && pattern.test(value)) && new Set(values).size === values.length;
}
function matches(pattern, value) { return typeof value === 'string' && pattern.test(value); }

function assertExclusions(value) {
  if (!Array.isArray(value) || value.length > MAX_FACTS) fail('LIMITATIONS_INVALID');
  const candidates = new Set();
  for (const row of value) {
    if (!exactKeys(row, ['candidate_id', 'concept_id', 'disposition', 'disposition_reason',
      'occurrence_id', 'review_state']) || !matches(CANDIDATE_ID, row.candidate_id)
      || candidates.has(row.candidate_id) || !matches(OCCURRENCE_ID, row.occurrence_id)
      || !matches(CONCEPT_ID, row.concept_id) || typeof row.disposition !== 'string'
      || !row.disposition || typeof row.review_state !== 'string' || !row.review_state
      || (row.disposition_reason !== null && (typeof row.disposition_reason !== 'string'
        || !row.disposition_reason))) fail('LIMITATIONS_INVALID');
    candidates.add(row.candidate_id);
  }
}

function assertFactsAndEvidence(value) {
  if (!Array.isArray(value.facts) || value.facts.length > MAX_FACTS
    || !Array.isArray(value.evidence) || value.evidence.length > MAX_EVIDENCE) fail('BOUNDS_INVALID');
  const occurrences = new Set();
  const revisions = new Set();
  const cited = new Set();
  for (const fact of value.facts) {
    if (!exactKeys(fact, ['occurrence_id', 'revision_id', 'concept_id', 'value',
      'evidence_span_ids']) || !matches(OCCURRENCE_ID, fact.occurrence_id)
      || occurrences.has(fact.occurrence_id) || !matches(REVISION_ID, fact.revision_id)
      || revisions.has(fact.revision_id) || !matches(CONCEPT_ID, fact.concept_id)
      || !fact.value || typeof fact.value !== 'object' || Array.isArray(fact.value)
      || !uniqueExact(fact.evidence_span_ids, EVIDENCE_ID)
      || fact.evidence_span_ids.length === 0) fail('FACT_INVALID');
    clonePlain(fact.value);
    occurrences.add(fact.occurrence_id);
    revisions.add(fact.revision_id);
    fact.evidence_span_ids.forEach(id => cited.add(id));
  }
  const supplied = new Set();
  for (const evidence of value.evidence) {
    if (!exactKeys(evidence, ['evidence_span_id', 'document_id', 'source_unit_id',
      'start_byte', 'end_byte', 'quotation']) || !matches(EVIDENCE_ID, evidence.evidence_span_id)
      || supplied.has(evidence.evidence_span_id) || !matches(DOCUMENT_ID, evidence.document_id)
      || !matches(SOURCE_UNIT_ID, evidence.source_unit_id)
      || !Number.isSafeInteger(evidence.start_byte) || evidence.start_byte < 0
      || !Number.isSafeInteger(evidence.end_byte) || evidence.end_byte <= evidence.start_byte
      || typeof evidence.quotation !== 'string' || !evidence.quotation
      || evidence.end_byte - evidence.start_byte
        !== Buffer.byteLength(evidence.quotation, 'utf8')) fail('EVIDENCE_INVALID');
    supplied.add(evidence.evidence_span_id);
  }
  if (!isDeepStrictEqual([...cited].sort(), [...supplied].sort())) fail('CITATION_MEMBERSHIP_INVALID');
}

function assertGroundedNarrativeInput(value) {
  clonePlain(value);
  if (!exactKeys(value, ['schema', 'narrative_input_id', 'storyline_release_id',
    'transaction_id', 'analysis_snapshot_id', 'facts', 'evidence', 'limitations'])
    || value.schema !== SCHEMA || !matches(/^narrative-input:[a-f0-9]{64}$/,
      value.narrative_input_id) || !matches(RELEASE_ID, value.storyline_release_id)
    || !matches(TRANSACTION_ID, value.transaction_id)
    || !matches(SNAPSHOT_ID, value.analysis_snapshot_id)
    || !exactKeys(value.limitations, ['execution_coverage', 'source_scope', 'excluded_items'])) {
    fail('STRUCTURE_INVALID');
  }
  clonePlain(value.limitations.execution_coverage);
  clonePlain(value.limitations.source_scope);
  assertExclusions(value.limitations.excluded_items);
  assertFactsAndEvidence(value);
  const body = clonePlain(value); delete body.narrative_input_id;
  if (value.narrative_input_id !== contentId('narrative-input', body)
    || Buffer.byteLength(JSON.stringify(value), 'utf8') > MAX_BYTES) fail('IDENTITY_INVALID');
  return value;
}

function assertReleaseProjection(value, storylineReleaseId) {
  const projection = clonePlain(value);
  const authored = Object.hasOwn(projection, 'lawyer_authored_facts');
  const negative = Object.hasOwn(projection, 'negative_disclosures');
  const keys = ['schema', 'read_scope', 'scope_kind', 'transaction_id', 'analysis_snapshot_id',
    'status', 'release', 'facts', ...(authored ? ['lawyer_authored_facts'] : []),
    ...(negative ? ['negative_disclosures'] : []), 'proposals', 'execution_coverage', 'trust',
    'evidence_span_ids'];
  if (!exactKeys(projection, keys)
    || projection.schema !== (negative ? 'storylines-read-scope/3.0.0'
      : authored ? 'storylines-read-scope/2.0.0' : 'storylines-read-scope/1.0.0')
    || !exactKeys(projection.read_scope, ['storyline_release_id'])
    || projection.read_scope.storyline_release_id !== storylineReleaseId
    || projection.scope_kind !== 'STORYLINE_RELEASE' || projection.status !== 'ready'
    || !matches(TRANSACTION_ID, projection.transaction_id)
    || !matches(SNAPSHOT_ID, projection.analysis_snapshot_id)
    || !exactKeys(projection.release, ['analysis_snapshot_id', 'parent_release_id', 'published_at',
      'published_by', 'release_state', 'reviewed_snapshot_id', 'storyline_release_id',
      'transaction_id']) || projection.release.storyline_release_id !== storylineReleaseId
    || projection.release.analysis_snapshot_id !== projection.analysis_snapshot_id
    || projection.release.transaction_id !== projection.transaction_id
    || projection.release.release_state !== 'REVIEWED'
    || (projection.release.parent_release_id !== null
      && !matches(RELEASE_ID, projection.release.parent_release_id))
    || !matches(REVIEWED_SNAPSHOT_ID, projection.release.reviewed_snapshot_id)
    || typeof projection.release.published_by !== 'string'
    || !projection.release.published_by.trim()
    || typeof projection.release.published_at !== 'string'
    || !Number.isFinite(Date.parse(projection.release.published_at))
    || !Array.isArray(projection.facts) || projection.facts.length > MAX_FACTS
    || !Array.isArray(projection.proposals) || projection.proposals.length !== 0
    || !uniqueExact(projection.evidence_span_ids, EVIDENCE_ID)
    || !projection.trust || typeof projection.trust !== 'object'
    || Array.isArray(projection.trust) || !Array.isArray(projection.trust.excluded_items)
    || !isDeepStrictEqual(projection.trust.execution_coverage, projection.execution_coverage)
    || (projection.trust.human_review_scope !== undefined
      && projection.trust.human_review_scope.qualification_effect !== 'NONE')) {
    fail('RELEASE_INVALID');
  }
  const human = projection.trust.human_review_scope;
  const included = human?.included_revision_ids;
  if (human && (!uniqueExact(included, REVISION_ID)
    || !isDeepStrictEqual([...included].sort(), projection.facts.map(row => row.revision_id).sort()))) {
    fail('RELEASE_INVALID');
  }
  if(projection.schema==='storylines-read-scope/1.0.0') {
    for(const fact of projection.facts)if(exactKeys(fact,['candidate_id','concept_id',
      'evidence_span_id','occurrence_id','revision_id','value'])&&matches(EVIDENCE_ID,fact.evidence_span_id)) {
      fact.evidence_span_ids=[fact.evidence_span_id];
    }
  }
  if (projection.facts.some(fact => !exactKeys(fact, ['candidate_id', 'concept_id',
    'evidence_span_id', 'evidence_span_ids', 'occurrence_id', 'revision_id', 'value'])
    || !matches(CANDIDATE_ID, fact.candidate_id) || !matches(CONCEPT_ID, fact.concept_id)
    || !matches(OCCURRENCE_ID, fact.occurrence_id) || !matches(REVISION_ID, fact.revision_id)
    || !matches(EVIDENCE_ID, fact.evidence_span_id)
    || !uniqueExact(fact.evidence_span_ids, EVIDENCE_ID)
    || !fact.evidence_span_ids.includes(fact.evidence_span_id)
    || !fact.value || typeof fact.value !== 'object' || Array.isArray(fact.value))) {
    fail('RELEASE_INVALID');
  }
  projection.facts.forEach(fact => clonePlain(fact.value));
  if (authored) {
    if (!Array.isArray(projection.lawyer_authored_facts)
      || projection.lawyer_authored_facts.length > MAX_FACTS) fail('RELEASE_INVALID');
    try { projection.lawyer_authored_facts.forEach(assertLawyerFactPublicProjection); }
    catch { fail('RELEASE_INVALID'); }
    const lawyerIds = human?.included_lawyer_fact_ids;
    if (human && (!Array.isArray(lawyerIds) || new Set(lawyerIds).size !== lawyerIds.length
      || !isDeepStrictEqual([...lawyerIds].sort(), projection.lawyer_authored_facts
        .map(row => row.lawyer_fact_id).sort()))) fail('RELEASE_INVALID');
  }
  if (negative && !Array.isArray(projection.negative_disclosures)) fail('RELEASE_INVALID');
  return projection;
}

function projectEvidence(value, storylineReleaseId) {
  const row = clonePlain(value);
  if (!exactKeys(row, ['schema', 'read_scope', 'evidence_span_id', 'document_id',
    'source_unit_id', 'start_byte', 'end_byte', 'quotation', 'context_start_byte',
    'context_end_byte', 'context_text']) || row.schema !== 'storylines-scoped-evidence/1.0.0'
    || !isDeepStrictEqual(row.read_scope, { storyline_release_id: storylineReleaseId })) {
    fail('EVIDENCE_INVALID');
  }
  return Object.fromEntries(['evidence_span_id', 'document_id', 'source_unit_id',
    'start_byte', 'end_byte', 'quotation'].map(key => [key, row[key]]));
}

async function prepareGroundedNarrativeInput(options) {
  if (!exactKeys(options, ['reader', 'storyline_release_id'])
    || !matches(RELEASE_ID, options.storyline_release_id)
    || typeof options.reader?.read !== 'function'
    || typeof options.reader?.readAllEvidence !== 'function') fail('REQUEST_INVALID');
  const scope = { storyline_release_id: options.storyline_release_id };
  const projection = assertReleaseProjection(await options.reader.read(scope),
    options.storyline_release_id);
  const facts = projection.facts.map(fact => ({ occurrence_id: fact.occurrence_id,
    revision_id: fact.revision_id, concept_id: fact.concept_id, value: clonePlain(fact.value),
    evidence_span_ids: [...fact.evidence_span_ids].sort() }))
    .concat((projection.lawyer_authored_facts || []).map(fact => ({
      occurrence_id: fact.occurrence_id, revision_id: fact.authored_revision_id,
      concept_id: fact.concept_id, value: clonePlain(fact.value),
      evidence_span_ids: [...fact.evidence_span_ids].sort() })));
  const evidenceRows = await options.reader.readAllEvidence(scope);
  if (!Array.isArray(evidenceRows) || evidenceRows.length > MAX_EVIDENCE) fail('EVIDENCE_INVALID');
  const evidence = evidenceRows.map(row => projectEvidence(row, options.storyline_release_id))
    .sort((left, right) => left.evidence_span_id.localeCompare(right.evidence_span_id));
  const body = { schema: SCHEMA, storyline_release_id: options.storyline_release_id,
    transaction_id: projection.transaction_id, analysis_snapshot_id: projection.analysis_snapshot_id,
    facts, evidence, limitations: {
      execution_coverage: clonePlain(projection.execution_coverage),
      source_scope: clonePlain(projection.trust.source_scope ?? null),
      excluded_items: clonePlain(projection.trust.excluded_items) } };
  const result = { schema: body.schema,
    narrative_input_id: contentId('narrative-input', body), ...body };
  assertGroundedNarrativeInput(result);
  return deepFreeze(result);
}

module.exports = { SCHEMA, assertGroundedNarrativeInput, prepareGroundedNarrativeInput };
