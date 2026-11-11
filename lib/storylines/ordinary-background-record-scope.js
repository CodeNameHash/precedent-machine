const { contentId } = require('./phase0-analysis');

const CONTRACT_VERSION = 'storylines-ordinary-background-record-scope/1.0.0';
const RANGE_FIELDS = ['range_id', 'range_key', 'scope_role', 'start_byte', 'end_byte', 'text_sha256'];

function invalid() {
  throw new Error('BACKGROUND_RECORD_SCOPE_INVALID');
}

function isPlainObject(value) {
  return Boolean(value)
    && typeof value === 'object'
    && !Array.isArray(value)
    && [Object.prototype, null].includes(Object.getPrototypeOf(value));
}

function requireString(value) {
  if (typeof value !== 'string' || value.length === 0) invalid();
  return value;
}

function requireArray(value) {
  if (!Array.isArray(value) || Object.getPrototypeOf(value) !== Array.prototype) invalid();
  return value;
}

function rangeIdentity(value) {
  if (!isPlainObject(value)) invalid();
  const identity = {};
  for (const field of RANGE_FIELDS) identity[field] = value[field];
  requireString(identity.range_id);
  requireString(identity.range_key);
  requireString(identity.scope_role);
  requireString(identity.text_sha256);
  if (!Number.isSafeInteger(identity.start_byte)
    || !Number.isSafeInteger(identity.end_byte)
    || identity.start_byte < 0
    || identity.end_byte <= identity.start_byte) invalid();
  return identity;
}

function sameRange(left, right) {
  return RANGE_FIELDS.every((field) => left[field] === right[field]);
}

function uniqueStrings(values) {
  const output = requireArray(values).map(requireString);
  if (new Set(output).size !== output.length) invalid();
  return output;
}

function classifyOrdinarySelectedRecordScope({ analysis_snapshot: snapshot } = {}, scopeRole = 'BACKGROUND') {
  if (!isPlainObject(snapshot)
    || !isPlainObject(snapshot.source_scope)
    || !isPlainObject(snapshot.section_manifest)) invalid();

  const analysis_snapshot_id = requireString(snapshot.analysis_snapshot_id);
  const analysis_run_id = requireString(snapshot.analysis_run_id);
  const transaction_id = requireString(snapshot.transaction_id);
  const document_id = requireString(snapshot.source_scope.document_id);
  const manifest = snapshot.section_manifest;
  const section_manifest_id = requireString(manifest.section_manifest_id);
  if (manifest.document_id !== document_id
    || snapshot.source_scope.state !== 'PARTIAL'
    || snapshot.source_scope.basis !== 'SELECTED_STRUCTURAL_RANGES'
    || snapshot.source_scope.whole_filing_complete !== false
    || !isPlainObject(manifest.source_scope)
    || manifest.source_scope.state !== 'SELECTED_RANGES_ONLY'
    || manifest.source_scope.whole_document_complete !== false) invalid();

  const ranges = requireArray(manifest.ranges).map(rangeIdentity);
  const scopeRanges = requireArray(snapshot.source_scope.selected_ranges).map(rangeIdentity);
  const selectedRangeIds = uniqueStrings(manifest.source_scope.selected_range_ids);
  if (ranges.length === 0
    || ranges.length !== scopeRanges.length
    || ranges.length !== selectedRangeIds.length
    || new Set(ranges.map((range) => range.range_id)).size !== ranges.length
    || ranges.some((range, index) => range.range_id !== selectedRangeIds[index]
      || !sameRange(range, scopeRanges[index]))) invalid();

  const backgroundRanges = ranges.filter((range) => (
    range.scope_role === scopeRole && (scopeRole !== 'BACKGROUND' || range.range_key === 'BACKGROUND')
  ));
  if (backgroundRanges.length !== 1
    || ranges.some((range) => (
      (range.range_key === 'BACKGROUND') !== (range.scope_role === 'BACKGROUND')
    ))) invalid();
  const backgroundRange = backgroundRanges[0];
  const rangesById = new Map(ranges.map((range) => [range.range_id, range]));

  const unitProvenance = requireArray(manifest.unit_provenance);
  const selectedSourceUnitIds = uniqueStrings(snapshot.source_scope.selected_source_unit_ids);
  if (unitProvenance.length !== selectedSourceUnitIds.length) invalid();
  const unitRanges = new Map();
  const rangeUnitIds = new Map(ranges.map((range) => [range.range_id, []]));
  unitProvenance.forEach((item, index) => {
    if (!isPlainObject(item) || !isPlainObject(item.range_ref)) invalid();
    const sourceUnitId = requireString(item.source_unit_id);
    if (sourceUnitId !== selectedSourceUnitIds[index] || unitRanges.has(sourceUnitId)) invalid();
    const range = rangesById.get(item.range_ref.range_id);
    if (!range
      || item.range_ref.range_key !== range.range_key
      || item.range_ref.scope_role !== range.scope_role) invalid();
    unitRanges.set(sourceUnitId, range);
    rangeUnitIds.get(range.range_id).push(sourceUnitId);
  });
  if ([...rangeUnitIds.values()].some((ids) => ids.length === 0)) invalid();

  const candidates = requireArray(snapshot.candidates);
  const candidateIds = new Set();
  const backgroundCandidateIds = [];
  const unknownCandidateIds = [];
  const outsideByRange = new Map(ranges
    .filter((range) => range.range_id !== backgroundRange.range_id)
    .map((range) => [range.range_id, []]));
  for (const candidate of candidates) {
    if (!isPlainObject(candidate)) invalid();
    const candidateId = requireString(candidate.candidate_id);
    if (candidateIds.has(candidateId)) invalid();
    candidateIds.add(candidateId);
    const range = candidate.document_id === document_id && typeof candidate.source_unit_id === 'string'
      ? unitRanges.get(candidate.source_unit_id)
      : null;
    if (!range) {
      unknownCandidateIds.push(candidateId);
    } else if (range.range_id === backgroundRange.range_id) {
      backgroundCandidateIds.push(candidateId);
    } else {
      outsideByRange.get(range.range_id).push(candidateId);
    }
  }

  const outsideBackgroundRanges = ranges
    .filter((range) => range.range_id !== backgroundRange.range_id)
    .map((range) => ({
      ...range,
      source_unit_ids: [...rangeUnitIds.get(range.range_id)],
      candidate_ids: [...outsideByRange.get(range.range_id)]
    }));
  const outsideBackgroundCandidateIds = outsideBackgroundRanges
    .flatMap((range) => range.candidate_ids);
  const body = {
    contract_version: CONTRACT_VERSION,
    analysis_snapshot_id,
    analysis_run_id,
    transaction_id,
    document_id,
    section_manifest_id,
    background_range: {
      ...backgroundRange,
      source_unit_ids: [...rangeUnitIds.get(backgroundRange.range_id)]
    },
    background_candidate_ids: backgroundCandidateIds,
    outside_background_ranges: outsideBackgroundRanges,
    outside_background_candidate_ids: outsideBackgroundCandidateIds,
    unknown_scope_candidate_ids: unknownCandidateIds,
    candidate_counts: {
      all: candidates.length,
      background: backgroundCandidateIds.length,
      outside_background: outsideBackgroundCandidateIds.length,
      unknown_scope: unknownCandidateIds.length
    },
    disclosure_chain_state: scopeRole === 'BACKGROUND' ? 'SELECTED_BASE_FILING_ONLY' : 'SELECTED_SUPPLEMENT_ONLY',
    latest_disclosure_complete: false,
    whole_filing_complete: false
  };
  return {
    ordinary_background_record_scope_id: contentId('ordinary-background-record-scope', body),
    ...body
  };
}

const classifyOrdinaryBackgroundRecordScope = input => classifyOrdinarySelectedRecordScope(input);
const classifyOrdinarySupplementRecordScope = input => classifyOrdinarySelectedRecordScope(input, 'SUPPLEMENT_UPDATE');

module.exports = {
  CONTRACT_VERSION,
  classifyOrdinaryBackgroundRecordScope,
  classifyOrdinarySupplementRecordScope
};
