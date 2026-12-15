const crypto = require('node:crypto');
const { contentId } = require('./phase0-analysis');
const { candidateSourceAuditValuePointers,
  validateCandidateSourceAuditOutput } = require('./phase1c-candidate-source-audit');
const { PROCESS_EXTRACTION_PROFILE } = require('./phase1c-process-profile');
const { getProcessProfileDefinition } = require('./process-profile-runtime');

const LEGACY_OUTPUT_CONTRACT_VERSION = 'storylines-codex-cli-candidate-source-audit-output/1.0.0';
const LEGACY_OUTPUT_CONTRACT_DIGEST = 'f42dca93cb0744476ffaa86c953f6c498889cb2532e509114c8c03157a68379f';
const HISTORICAL_OUTPUT_CONTRACT_VERSION = 'storylines-codex-cli-candidate-source-audit-output/1.1.0';
const HISTORICAL_OUTPUT_CONTRACT_DIGEST = '30add73707c298322210b283c7c9ae094272e556c588215e4a2822adc78ae65c';
const SOURCE_AUDIT_OUTPUT_CONTRACT_VERSION = 'storylines-codex-cli-candidate-source-audit-output/1.2.0';
const PHASE2_SOURCE_AUDIT_OUTPUT_CONTRACT_VERSION = 'storylines-codex-cli-candidate-source-audit-output/1.3.0';
const PHASE2_CONCEPT_FIT_SOURCE_AUDIT_OUTPUT_CONTRACT_VERSION = 'storylines-codex-cli-candidate-source-audit-output/1.4.0';
const PHASE2_OMISSION_SOURCE_AUDIT_OUTPUT_CONTRACT_VERSION = 'storylines-codex-cli-candidate-source-audit-output/1.5.0';
const NEGATIVE_DISCLOSURE_SOURCE_AUDIT_OUTPUT_CONTRACT_VERSION
  = 'storylines-codex-cli-candidate-source-audit-output/1.6.0';
const NORMALISATION_VERSION = 'storylines-candidate-source-audit-reference-pointer-normalisation/1.0.0';
const SOURCE_AUDIT_VALUE_SCHEMA_GUIDANCE = 'Follow TARGET_VALUE_SCHEMAS for that candidate. A string field must be a non-empty JSON string or null only when its schema says nullable. A reference field must be null when nullable or exactly {kind: SOURCE_ANCHOR, concept_id, quotation}, {kind: SOURCE_ANCHOR, concept_id, document_id, source_unit_id, evidence_span_id}, {kind: CANDIDATE, candidate_id, concept_id, evidence_span_id}, or {kind: PRIOR_CONTEXT, candidate_id, concept_id, evidence_span_id}, with no omitted or invented identifier. A reference_array contains only those reference objects. A string_array contains only non-empty strings. An enum uses only its listed values, or null when its schema says nullable. Every required field must be present. Every required_for_completeness field must be non-null, and only an array marked required_for_completeness must be non-empty. For UNKNOWN_CONCEPT_NO_SCHEMA, do not invent a known schema, fields or types.';
const SOURCE_AUDIT_ORIGIN_GUIDANCE = 'Every origin other than UNSUPPORTED requires at least one citation. CANDIDATE_QUOTATION requires every citation to be fully inside the candidate.evidence byte interval. SAME_UNIT_CONTEXT requires every citation to be in the candidate source unit and not fully inside the primary candidate.evidence interval. OTHER_UNIT_CONTEXT requires every citation to be in another source unit. MULTI_UNIT_COMPOSITION requires at least one citation fully inside the primary candidate.evidence interval and at least one citation from another source unit. UNSUPPORTED requires an empty citations array. Never guess support for a missing fact or emit a normalised field whose value is not proved by its citations.';

const SOURCE_AUDIT_OUTPUT_CONTRACT = Object.freeze({
  audit_batch_id: 'exact REQUEST_JSON.audit_batch_id',
  findings: [{
    candidate_id: 'exact candidate_id from REQUEST_JSON.candidates; emit exactly one finding per target candidate',
    field_support: `one row for every pointer in FIELD_SUPPORT_JSON_POINTERS[candidate_id]. A typed reference object is one atomic leaf and uses only its parent pointer. Each row is {json_pointer, origin, citations}; origin is CANDIDATE_QUOTATION, SAME_UNIT_CONTEXT, OTHER_UNIT_CONTEXT, MULTI_UNIT_COMPOSITION, or UNSUPPORTED. Otherwise each citation is {source_unit_id, quotation} using an exact unique quotation from that supplied source unit. ${SOURCE_AUDIT_ORIGIN_GUIDANCE}`,
    source_findings: 'For each bid.proposal emit exactly one of every singleton kind: PROPOSAL_BASIS with BIDDER_COMMUNICATION, SOURCE_LABELLED_RESULT, NONE, or UNKNOWN; DOCUMENT_ORIGIN with BIDDER_SIDE, TARGET_SIDE, JOINT, or UNKNOWN; COMMUNICATION_FORM with CONCRETE_PROPOSAL, NEGOTIATING_POSITION, TARGET_TERM_SHEET, JOINTLY_AGREED_ADJUSTMENT, or UNKNOWN; and COMPOSITION with SELF_CONTAINED, BASE_PLUS_ADJUSTMENTS, or UNKNOWN. Each finding is {kind, value, citations}. Also emit each supported ATTRIBUTED_LATER_NEGATIVE only from a later source unit as {kind, value: SOURCE_REPORTS_NO_CONCRETE_PROPOSAL or OTHER, attribution, temporal_wording, citations}'
  }],
  audit_proposals: [{
    proposal_kind: 'NORMALISED_CANDIDATE_VALUE',
    candidate_id: 'exact target candidate_id',
    proposed_value: `complete typed candidate value proposed only when source-supported normalisation is needed. ${SOURCE_AUDIT_VALUE_SCHEMA_GUIDANCE}`,
    field_support: `one row for every leaf value JSON Pointer in proposed_value. A typed reference object is one atomic leaf and uses only its parent pointer. ${SOURCE_AUDIT_ORIGIN_GUIDANCE}`,
    consideration_components: 'array of {component_key, economic_chain_id, counting_role: COUNT_ONCE or DESCRIPTIVE_STEP, citations}; use one COUNT_ONCE row per economic chain and exact supplied-source citations'
  }]
});
const SOURCE_AUDIT_OUTPUT_CONTRACT_DIGEST = crypto.createHash('sha256')
  .update(JSON.stringify(SOURCE_AUDIT_OUTPUT_CONTRACT)).digest('hex');
const PHASE2_SOURCE_AUDIT_OUTPUT_CONTRACT = Object.freeze({
  ...clone(SOURCE_AUDIT_OUTPUT_CONTRACT),
  target_process_profile_binding: 'exact REQUEST_JSON.target_process_profile_binding; validate every normalised value against this bound schema',
  audit_proposals: [{ ...clone(SOURCE_AUDIT_OUTPUT_CONTRACT.audit_proposals[0]),
    proposed_value: `${SOURCE_AUDIT_OUTPUT_CONTRACT.audit_proposals[0].proposed_value} For money_component_array and conversion_input_array, follow the exact item_schema for every record, preserving nulls and decimal_string fields. positive_integer means an integer JSON number greater than zero. Follow completeness_rules for opinion states, calculation input roles and units. A source-reported calculation is not verified arithmetic.` }]
});
const PHASE2_SOURCE_AUDIT_OUTPUT_CONTRACT_DIGEST = crypto.createHash('sha256')
  .update(JSON.stringify(PHASE2_SOURCE_AUDIT_OUTPUT_CONTRACT)).digest('hex');
const PHASE2_CONCEPT_FIT_SOURCE_AUDIT_OUTPUT_CONTRACT = Object.freeze({
  ...clone(PHASE2_SOURCE_AUDIT_OUTPUT_CONTRACT),
  findings: [{ ...clone(PHASE2_SOURCE_AUDIT_OUTPUT_CONTRACT.findings[0]),
    concept_fit: 'required {state, reason, citations}. state is SUPPORTED, UNSUPPORTED, or UNCERTAIN. reason is a non-empty explanation of at most 2048 UTF-8 bytes. citations is a non-empty array of exact supplied-source citations. Judge fit against TARGET_CONCEPT_SEMANTICS only. UNKNOWN_CONCEPT_NO_SEMANTICS cannot be SUPPORTED.' }]
});
const PHASE2_CONCEPT_FIT_SOURCE_AUDIT_OUTPUT_CONTRACT_DIGEST = crypto.createHash('sha256')
  .update(JSON.stringify(PHASE2_CONCEPT_FIT_SOURCE_AUDIT_OUTPUT_CONTRACT)).digest('hex');
const PHASE2_OMISSION_SOURCE_AUDIT_OUTPUT_CONTRACT = Object.freeze({
  ...clone(PHASE2_CONCEPT_FIT_SOURCE_AUDIT_OUTPUT_CONTRACT),
  omission_assessments: [{
    target_source_unit_id: 'exact ID from REQUEST_JSON.omission_target_source_unit_ids; emit exactly one assessment for every target',
    state: 'NO_ADDITIONAL_MATERIAL_CANDIDATE_PROPOSED, ADDITIONAL_CANDIDATES_PROPOSED, or UNRESOLVED',
    reason: 'non-empty source-grounded explanation of at most 2048 UTF-8 bytes; this is a machine processing outcome, not a completeness or absence claim',
    citations: 'array of exact supplied {source_unit_id, quotation} citations',
    candidate_proposals: [{
      proposal_ref: 'response-local unique string; never invent a durable ID',
      concept_id: 'exact known concept from PROCESS_CONCEPT_CATALOGUE, or a precise supported unknown concept',
      value: `complete typed value following PROCESS_CONCEPT_CATALOGUE. ${SOURCE_AUDIT_VALUE_SCHEMA_GUIDANCE}`,
      primary_source_unit_id: 'exact target_source_unit_id owning the primary quotation',
      quotation: 'exact unique quotation from primary_source_unit_id',
      field_support: `one row for every non-null leaf JSON Pointer in value, using the existing {json_pointer, origin, citations} shape. ${SOURCE_AUDIT_ORIGIN_GUIDANCE}`
    }]
  }]
});
const PHASE2_OMISSION_SOURCE_AUDIT_OUTPUT_CONTRACT_DIGEST = crypto.createHash('sha256')
  .update(JSON.stringify(PHASE2_OMISSION_SOURCE_AUDIT_OUTPUT_CONTRACT)).digest('hex');
const NEGATIVE_DISCLOSURE_SOURCE_AUDIT_OUTPUT_CONTRACT = Object.freeze({
  audit_batch_id: 'exact REQUEST_JSON.audit_batch_id',
  negative_disclosure_claim: 'exact REQUEST_JSON.negative_disclosure_claim',
  negative_disclosure_assessments: [{
    target_source_unit_id: 'exact ID from REQUEST_JSON.negative_disclosure_target_source_unit_ids; emit exactly one assessment for every target',
    state: 'NO_ARRANGEMENT_DISCLOSURE, ARRANGEMENT_DISCLOSURE, AMBIGUOUS, or FAILED',
    reason: 'non-empty explanation of at most 2048 UTF-8 bytes which answers only the exact proposition for this target unit',
    citations: 'empty for NO_ARRANGEMENT_DISCLOSURE and FAILED; for ARRANGEMENT_DISCLOSURE or AMBIGUOUS, one or more exact supplied {source_unit_id, quotation} citations including one from the target unit'
  }]
});
const NEGATIVE_DISCLOSURE_SOURCE_AUDIT_OUTPUT_CONTRACT_DIGEST = crypto.createHash('sha256')
  .update(JSON.stringify(NEGATIVE_DISCLOSURE_SOURCE_AUDIT_OUTPUT_CONTRACT)).digest('hex');

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function escapePointer(value) {
  return String(value).replaceAll('~', '~0').replaceAll('/', '~1');
}

function isReference(value) {
  return value && typeof value === 'object' && !Array.isArray(value) && typeof value.kind === 'string'
    && Boolean(value.candidate_id || value.evidence_span_id || value.quotation);
}

function referenceGroups(value, prefix = '') {
  if (value == null || typeof value !== 'object') return [];
  if (isReference(value)) {
    return [{ parent_pointer: prefix || '/', child_pointers: structuralPointers(value, prefix) }];
  }
  if (Array.isArray(value)) {
    return value.flatMap((item, index) => referenceGroups(item, `${prefix}/${index}`));
  }
  return Object.entries(value)
    .flatMap(([key, item]) => referenceGroups(item, `${prefix}/${escapePointer(key)}`));
}

function structuralPointers(value, prefix = '') {
  if (value == null) return [];
  if (Array.isArray(value)) return value.flatMap((item, index) => structuralPointers(item, `${prefix}/${index}`));
  if (typeof value !== 'object') return [prefix || '/'];
  return Object.entries(value)
    .flatMap(([key, item]) => structuralPointers(item, `${prefix}/${escapePointer(key)}`));
}

function fieldSupportPointerGuidance(candidates) {
  return Object.fromEntries(candidates.map(candidate =>
    [candidate.candidate_id, candidateSourceAuditValuePointers(candidate.value)]));
}

function targetValueSchemaGuidance(candidates, profile) {
  const selectedProfile = profile === undefined ? PROCESS_EXTRACTION_PROFILE
    : getProcessProfileDefinition(profile);
  return Object.fromEntries(candidates.map(candidate => {
    const concept = Object.hasOwn(selectedProfile.concepts, candidate.concept_id)
      ? selectedProfile.concepts[candidate.concept_id] : null;
    return [candidate.candidate_id, concept ? {
      concept_id: candidate.concept_id,
      schema_status: 'KNOWN_PROCESS_CONCEPT',
      required_value_fields: clone(concept.required_value_fields),
      value_schema: clone(concept.value_schema),
      ...(profile !== undefined && concept.completeness_rules
        ? { completeness_rules: clone(concept.completeness_rules) } : {})
    } : {
      concept_id: candidate.concept_id,
      schema_status: 'UNKNOWN_CONCEPT_NO_SCHEMA',
      value_schema: null,
      rule: 'Do not invent a known schema, fields or types.'
    }];
  }));
}

function targetConceptSemanticsGuidance(candidates, profile) {
  const selectedProfile = getProcessProfileDefinition(profile);
  return Object.fromEntries(candidates.map(candidate => {
    const definition = Object.hasOwn(selectedProfile.concepts, candidate.concept_id)
      ? selectedProfile.concepts[candidate.concept_id] : null;
    return [candidate.candidate_id, definition ? { concept_id: candidate.concept_id,
      semantics_status: 'KNOWN_PROCESS_CONCEPT', semantics: definition.semantics }
      : { concept_id: candidate.concept_id, semantics_status: 'UNKNOWN_CONCEPT_NO_SEMANTICS',
        semantics: null, rule: 'Do not invent a concept definition or mark concept fit SUPPORTED.' }];
  }));
}

function processConceptCatalogue(profile) {
  const selected = getProcessProfileDefinition(profile);
  return Object.fromEntries(Object.entries(selected.concepts).map(([conceptId, definition]) => [conceptId, {
    semantics: definition.semantics, required_value_fields: clone(definition.required_value_fields),
    value_schema: clone(definition.value_schema), completeness_rules: clone(definition.completeness_rules || [])
  }]));
}

function aggregateOrigin({ rows, candidate, sources }) {
  if (rows.every(row => row.origin === 'UNSUPPORTED')) return 'UNSUPPORTED';
  if (rows.some(row => row.origin === 'UNSUPPORTED')) throw new Error('SOURCE_AUDIT_LEGACY_REFERENCE_NOT_LOSSLESS');
  const evidence = rows.flatMap(row => row.citations).map(citation => {
    const source = sources.get(citation.source_unit_id);
    const bytes = Buffer.from(source.text, 'utf8');
    const quotation = Buffer.from(citation.quotation, 'utf8');
    const relativeStart = bytes.indexOf(quotation);
    return { source_unit_id: source.source_unit_id, start_byte: source.start_byte + relativeStart,
      end_byte: source.start_byte + relativeStart + quotation.length };
  });
  const inside = item => item.source_unit_id === candidate.source_unit_id
    && item.start_byte >= candidate.evidence.start_byte && item.end_byte <= candidate.evidence.end_byte;
  if (evidence.every(inside)) return 'CANDIDATE_QUOTATION';
  if (evidence.every(item => item.source_unit_id === candidate.source_unit_id && !inside(item))) {
    return 'SAME_UNIT_CONTEXT';
  }
  if (evidence.every(item => item.source_unit_id !== candidate.source_unit_id)) return 'OTHER_UNIT_CONTEXT';
  if (evidence.some(inside) && evidence.some(item => item.source_unit_id !== candidate.source_unit_id)) {
    return 'MULTI_UNIT_COMPOSITION';
  }
  throw new Error('SOURCE_AUDIT_LEGACY_REFERENCE_NOT_LOSSLESS');
}

function collapseReferences({ rows, value, candidate, acceptedPointers, sources, owner }) {
  const receipts = [];
  const replacements = new Map();
  const removed = new Set();
  for (const group of referenceGroups(value)) {
    const descendantIndexes = rows.map((row, index) => row?.json_pointer.startsWith(`${group.parent_pointer}/`)
      ? index : -1).filter(index => index >= 0);
    const indexes = rows.map((row, index) => group.child_pointers.includes(row?.json_pointer) ? index : -1)
      .filter(index => index >= 0);
    if (descendantIndexes.length === 0) continue;
    const childRows = indexes.map(index => rows[index]);
    const suppliedPointers = childRows.map(row => row.json_pointer);
    if (rows.some(row => row?.json_pointer === group.parent_pointer)
      || new Set(suppliedPointers).size !== suppliedPointers.length
      || descendantIndexes.length !== indexes.length
      || JSON.stringify([...suppliedPointers].sort()) !== JSON.stringify([...group.child_pointers].sort())
      || suppliedPointers.some(pointer => !acceptedPointers.has(pointer))) {
      throw new Error('SOURCE_AUDIT_LEGACY_REFERENCE_NOT_LOSSLESS');
    }
    const origin = aggregateOrigin({ rows: childRows, candidate, sources });
    const citations = origin === 'UNSUPPORTED' ? [] : [...new Map(childRows.flatMap(row => row.citations)
      .map(citation => [JSON.stringify([citation.source_unit_id, citation.quotation]), clone(citation)])).values()];
    const derivedRow = { json_pointer: group.parent_pointer, origin, citations };
    replacements.set(indexes[0], derivedRow);
    indexes.forEach(index => removed.add(index));
    receipts.push({ owner, candidate_id: candidate.candidate_id, parent_pointer: group.parent_pointer,
      derived_row: clone(derivedRow), raw_rows: childRows.map(row => ({
        raw_row_digest: contentId('candidate-source-audit-raw-field-support-row', row), row: clone(row) })) });
  }
  return { rows: rows.flatMap((row, index) => replacements.has(index)
    ? [replacements.get(index)] : removed.has(index) ? [] : [clone(row)]), receipts };
}

function normaliseLegacyOutput(batch, rawOutput) {
  const structural = validateCandidateSourceAuditOutput({ batch, output: rawOutput,
    reference_pointer_mode: 'structural' });
  const candidates = new Map(batch.candidates.map(candidate => [candidate.candidate_id, candidate]));
  const sources = new Map(batch.source_units.map(source => [source.source_unit_id, source]));
  const output = clone(rawOutput);
  const referenceNormalisations = [];
  output.findings.forEach((finding, index) => {
    const candidate = candidates.get(finding.candidate_id);
    const accepted = new Set(structural.findings[index].field_support.map(row => row.json_pointer));
    const collapsed = collapseReferences({ rows: finding.field_support, value: candidate.value, candidate,
      acceptedPointers: accepted, sources, owner: 'FINDING' });
    finding.field_support = collapsed.rows;
    referenceNormalisations.push(...collapsed.receipts);
  });
  output.audit_proposals.forEach((proposal, index) => {
    const candidate = candidates.get(proposal.candidate_id);
    const accepted = new Set(structural.audit_proposals[index].field_support.map(row => row.json_pointer));
    const collapsed = collapseReferences({ rows: proposal.field_support, value: proposal.proposed_value, candidate,
      acceptedPointers: accepted, sources, owner: 'AUDIT_PROPOSAL' });
    proposal.field_support = collapsed.rows;
    referenceNormalisations.push(...collapsed.receipts);
  });
  validateCandidateSourceAuditOutput({ batch, output });
  return { output, referenceNormalisations };
}

function deriveCandidateSourceAuditOutput({ batch, raw_output: rawOutput,
  output_contract_version: contractVersion, output_contract_digest: contractDigest }) {
  const negativeDisclosureBatch
    = batch.contract_version === 'storylines-candidate-source-audit/2.4.0';
  const omissionBatch = ['storylines-candidate-source-audit/2.2.0',
    'storylines-candidate-source-audit/2.3.0'].includes(batch.contract_version);
  const conceptFitBatch = batch.contract_version === 'storylines-candidate-source-audit/2.1.0'
    || omissionBatch;
  if (negativeDisclosureBatch && (contractVersion
      !== NEGATIVE_DISCLOSURE_SOURCE_AUDIT_OUTPUT_CONTRACT_VERSION
    || contractDigest !== NEGATIVE_DISCLOSURE_SOURCE_AUDIT_OUTPUT_CONTRACT_DIGEST)) {
    throw new Error('SOURCE_AUDIT_OUTPUT_CONTRACT_PROVENANCE_INVALID');
  }
  if (!negativeDisclosureBatch
    && contractVersion === NEGATIVE_DISCLOSURE_SOURCE_AUDIT_OUTPUT_CONTRACT_VERSION) {
    throw new Error('SOURCE_AUDIT_OUTPUT_CONTRACT_PROVENANCE_INVALID');
  }
  if (batch.target_process_profile_binding && (conceptFitBatch
    ? contractVersion !== (omissionBatch ? PHASE2_OMISSION_SOURCE_AUDIT_OUTPUT_CONTRACT_VERSION
      : PHASE2_CONCEPT_FIT_SOURCE_AUDIT_OUTPUT_CONTRACT_VERSION)
      || contractDigest !== (omissionBatch ? PHASE2_OMISSION_SOURCE_AUDIT_OUTPUT_CONTRACT_DIGEST
        : PHASE2_CONCEPT_FIT_SOURCE_AUDIT_OUTPUT_CONTRACT_DIGEST)
    : contractVersion !== PHASE2_SOURCE_AUDIT_OUTPUT_CONTRACT_VERSION
      || contractDigest !== PHASE2_SOURCE_AUDIT_OUTPUT_CONTRACT_DIGEST)) {
    throw new Error('SOURCE_AUDIT_OUTPUT_CONTRACT_PROVENANCE_INVALID');
  }
  let output;
  let mode;
  let referenceNormalisations = [];
  if (contractVersion === LEGACY_OUTPUT_CONTRACT_VERSION && contractDigest === LEGACY_OUTPUT_CONTRACT_DIGEST) {
    ({ output, referenceNormalisations } = normaliseLegacyOutput(batch, rawOutput));
    mode = referenceNormalisations.length > 0 ? 'LEGACY_REFERENCE_POINTER_COLLAPSE' : 'PASSTHROUGH';
  } else if ((contractVersion === HISTORICAL_OUTPUT_CONTRACT_VERSION
    && contractDigest === HISTORICAL_OUTPUT_CONTRACT_DIGEST)
    || (contractVersion === SOURCE_AUDIT_OUTPUT_CONTRACT_VERSION
      && contractDigest === SOURCE_AUDIT_OUTPUT_CONTRACT_DIGEST)
    || (contractVersion === PHASE2_SOURCE_AUDIT_OUTPUT_CONTRACT_VERSION
      && contractDigest === PHASE2_SOURCE_AUDIT_OUTPUT_CONTRACT_DIGEST)
    || (contractVersion === PHASE2_CONCEPT_FIT_SOURCE_AUDIT_OUTPUT_CONTRACT_VERSION
      && contractDigest === PHASE2_CONCEPT_FIT_SOURCE_AUDIT_OUTPUT_CONTRACT_DIGEST)
    || (contractVersion === PHASE2_OMISSION_SOURCE_AUDIT_OUTPUT_CONTRACT_VERSION
      && contractDigest === PHASE2_OMISSION_SOURCE_AUDIT_OUTPUT_CONTRACT_DIGEST)
    || (contractVersion === NEGATIVE_DISCLOSURE_SOURCE_AUDIT_OUTPUT_CONTRACT_VERSION
      && contractDigest === NEGATIVE_DISCLOSURE_SOURCE_AUDIT_OUTPUT_CONTRACT_DIGEST)) {
    if ([PHASE2_SOURCE_AUDIT_OUTPUT_CONTRACT_VERSION,
      PHASE2_CONCEPT_FIT_SOURCE_AUDIT_OUTPUT_CONTRACT_VERSION,
      PHASE2_OMISSION_SOURCE_AUDIT_OUTPUT_CONTRACT_VERSION].includes(contractVersion)
      && !batch.target_process_profile_binding) {
      throw new Error('SOURCE_AUDIT_OUTPUT_CONTRACT_PROVENANCE_INVALID');
    }
    validateCandidateSourceAuditOutput({ batch, output: rawOutput });
    output = clone(rawOutput);
    mode = 'PASSTHROUGH';
  } else {
    throw new Error('SOURCE_AUDIT_OUTPUT_CONTRACT_PROVENANCE_INVALID');
  }
  const receiptBody = { normalisation_version: NORMALISATION_VERSION, mode,
    source_output_contract_version: contractVersion, source_output_contract_digest: contractDigest,
    raw_output_digest: contentId('candidate-source-audit-raw-output', rawOutput),
    derived_output_digest: contentId('candidate-source-audit-derived-output', output),
    reference_normalisations: referenceNormalisations };
  return { output, receipt: { derivation_id: contentId('candidate-source-audit-output-derivation', receiptBody),
    ...receiptBody } };
}

module.exports = {
  LEGACY_OUTPUT_CONTRACT_DIGEST,
  LEGACY_OUTPUT_CONTRACT_VERSION,
  HISTORICAL_OUTPUT_CONTRACT_DIGEST,
  HISTORICAL_OUTPUT_CONTRACT_VERSION,
  NORMALISATION_VERSION,
  PHASE2_SOURCE_AUDIT_OUTPUT_CONTRACT,
  PHASE2_SOURCE_AUDIT_OUTPUT_CONTRACT_DIGEST,
  PHASE2_SOURCE_AUDIT_OUTPUT_CONTRACT_VERSION,
  PHASE2_CONCEPT_FIT_SOURCE_AUDIT_OUTPUT_CONTRACT,
  PHASE2_CONCEPT_FIT_SOURCE_AUDIT_OUTPUT_CONTRACT_DIGEST,
  PHASE2_CONCEPT_FIT_SOURCE_AUDIT_OUTPUT_CONTRACT_VERSION,
  PHASE2_OMISSION_SOURCE_AUDIT_OUTPUT_CONTRACT,
  PHASE2_OMISSION_SOURCE_AUDIT_OUTPUT_CONTRACT_DIGEST,
  PHASE2_OMISSION_SOURCE_AUDIT_OUTPUT_CONTRACT_VERSION,
  NEGATIVE_DISCLOSURE_SOURCE_AUDIT_OUTPUT_CONTRACT,
  NEGATIVE_DISCLOSURE_SOURCE_AUDIT_OUTPUT_CONTRACT_DIGEST,
  NEGATIVE_DISCLOSURE_SOURCE_AUDIT_OUTPUT_CONTRACT_VERSION,
  SOURCE_AUDIT_OUTPUT_CONTRACT,
  SOURCE_AUDIT_OUTPUT_CONTRACT_DIGEST,
  SOURCE_AUDIT_OUTPUT_CONTRACT_VERSION,
  SOURCE_AUDIT_ORIGIN_GUIDANCE,
  SOURCE_AUDIT_VALUE_SCHEMA_GUIDANCE,
  deriveCandidateSourceAuditOutput,
  fieldSupportPointerGuidance,
  processConceptCatalogue,
  targetConceptSemanticsGuidance,
  targetValueSchemaGuidance
};
