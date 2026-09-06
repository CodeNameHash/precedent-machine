const crypto = require('node:crypto');
const { contentId } = require('./phase0-analysis');
const { candidateSourceAuditValuePointers,
  validateCandidateSourceAuditOutput } = require('./phase1c-candidate-source-audit');

const LEGACY_OUTPUT_CONTRACT_VERSION = 'storylines-codex-cli-candidate-source-audit-output/1.0.0';
const LEGACY_OUTPUT_CONTRACT_DIGEST = 'f42dca93cb0744476ffaa86c953f6c498889cb2532e509114c8c03157a68379f';
const SOURCE_AUDIT_OUTPUT_CONTRACT_VERSION = 'storylines-codex-cli-candidate-source-audit-output/1.1.0';
const NORMALISATION_VERSION = 'storylines-candidate-source-audit-reference-pointer-normalisation/1.0.0';

const SOURCE_AUDIT_OUTPUT_CONTRACT = Object.freeze({
  audit_batch_id: 'exact REQUEST_JSON.audit_batch_id',
  findings: [{
    candidate_id: 'exact candidate_id from REQUEST_JSON.candidates; emit exactly one finding per target candidate',
    field_support: 'one row for every pointer in FIELD_SUPPORT_JSON_POINTERS[candidate_id]. A typed reference object is one atomic leaf and uses only its parent pointer. Each row is {json_pointer, origin, citations}; origin is CANDIDATE_QUOTATION, SAME_UNIT_CONTEXT, OTHER_UNIT_CONTEXT, MULTI_UNIT_COMPOSITION, or UNSUPPORTED. Citations are [] only for UNSUPPORTED; otherwise each citation is {source_unit_id, quotation} using an exact unique quotation from that supplied source unit',
    source_findings: 'For each bid.proposal emit exactly one of every singleton kind: PROPOSAL_BASIS with BIDDER_COMMUNICATION, SOURCE_LABELLED_RESULT, NONE, or UNKNOWN; DOCUMENT_ORIGIN with BIDDER_SIDE, TARGET_SIDE, JOINT, or UNKNOWN; COMMUNICATION_FORM with CONCRETE_PROPOSAL, NEGOTIATING_POSITION, TARGET_TERM_SHEET, JOINTLY_AGREED_ADJUSTMENT, or UNKNOWN; and COMPOSITION with SELF_CONTAINED, BASE_PLUS_ADJUSTMENTS, or UNKNOWN. Each finding is {kind, value, citations}. Also emit each supported ATTRIBUTED_LATER_NEGATIVE only from a later source unit as {kind, value: SOURCE_REPORTS_NO_CONCRETE_PROPOSAL or OTHER, attribution, temporal_wording, citations}'
  }],
  audit_proposals: [{
    proposal_kind: 'NORMALISED_CANDIDATE_VALUE',
    candidate_id: 'exact target candidate_id',
    proposed_value: 'complete typed candidate value proposed only when source-supported normalisation is needed',
    field_support: 'one row for every leaf value JSON Pointer in proposed_value, using the same origin and exact citation rules as findings. A typed reference object is one atomic leaf and uses only its parent pointer',
    consideration_components: 'array of {component_key, economic_chain_id, counting_role: COUNT_ONCE or DESCRIPTIVE_STEP, citations}; use one COUNT_ONCE row per economic chain and exact supplied-source citations'
  }]
});
const SOURCE_AUDIT_OUTPUT_CONTRACT_DIGEST = crypto.createHash('sha256')
  .update(JSON.stringify(SOURCE_AUDIT_OUTPUT_CONTRACT)).digest('hex');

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
  let output;
  let mode;
  let referenceNormalisations = [];
  if (contractVersion === LEGACY_OUTPUT_CONTRACT_VERSION && contractDigest === LEGACY_OUTPUT_CONTRACT_DIGEST) {
    ({ output, referenceNormalisations } = normaliseLegacyOutput(batch, rawOutput));
    mode = referenceNormalisations.length > 0 ? 'LEGACY_REFERENCE_POINTER_COLLAPSE' : 'PASSTHROUGH';
  } else if (contractVersion === SOURCE_AUDIT_OUTPUT_CONTRACT_VERSION
    && contractDigest === SOURCE_AUDIT_OUTPUT_CONTRACT_DIGEST) {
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
  NORMALISATION_VERSION,
  SOURCE_AUDIT_OUTPUT_CONTRACT,
  SOURCE_AUDIT_OUTPUT_CONTRACT_DIGEST,
  SOURCE_AUDIT_OUTPUT_CONTRACT_VERSION,
  deriveCandidateSourceAuditOutput,
  fieldSupportPointerGuidance
};
