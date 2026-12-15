'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { contentId } = require('../lib/storylines/phase0-analysis');
const { PHASE2_PROCESS_PROFILE } = require('../lib/storylines/phase2-process-profile');
const { STRUCTURAL_RANGE_COLLECTION_VERSION_V2 }
  = require('../lib/storylines/process-structural-range-profiles');
const { normaliseStructuralGroupExtraction }
  = require('../lib/storylines/process-structural-group-extraction');
const { sha256 } = require('../lib/storylines/utf8-coordinates');
const recordedList = require('./fixtures/phase2-recorded-metsera-list-audit-window.json');
const recordedCvr = require('./fixtures/phase2-recorded-metsera-cvr-continuation.json');
const supplement = require('./fixtures/phase2-recorded-metsera-prior-source-groups.json');

const bySequence = (rows, sequence) => rows.find(row => row.sequence_index === sequence);
const groupAt = index => {
  const { ordered_group_index: ignored, ...group } = supplement.structural_groups
    .find(row => row.ordered_group_index === index);
  return group;
};

function paragraphRef(unit) {
  return unit.paragraph_ref || supplement.paragraph_refs_45_to_49
    .find(row => row.source_unit_id === unit.source_unit_id).paragraph_ref;
}

function derivedCollection(groups, sourceUnits) {
  const units = sourceUnits.map(unit => {
    const { text: ignoredText, paragraph_ref: ignoredParagraph, ...row } = unit;
    return row;
  });
  const unitProvenance = sourceUnits.map(unit => {
    const group = groups.find(item => item.members
      .some(member => member.source_unit_id === unit.source_unit_id));
    const member = group.members.find(item => item.source_unit_id === unit.source_unit_id);
    return { source_unit_id: unit.source_unit_id, paragraph_ref: paragraphRef(unit),
      structural_group_ref: { structural_group_id: group.structural_group_id,
        group_member_index: member.group_member_index,
        group_member_count: member.group_member_count } };
  });
  const body = { collection_version: STRUCTURAL_RANGE_COLLECTION_VERSION_V2,
    document_id: sourceUnits[0].document_id,
    source_unit_ids: sourceUnits.map(unit => unit.source_unit_id), units,
    structural_groups: groups, unit_provenance: unitProvenance };
  return { section_manifest_id: contentId('ordered-section-manifest', body), ...body };
}

function exactEvidence(unit, quotation) {
  const offset = Buffer.from(unit.text, 'utf8').indexOf(Buffer.from(quotation, 'utf8'));
  assert.notEqual(offset, -1);
  const body = { document_id: unit.document_id, source_unit_id: unit.source_unit_id,
    start_byte: unit.start_byte + offset,
    end_byte: unit.start_byte + offset + Buffer.byteLength(quotation, 'utf8'),
    quotation, quotation_sha256: sha256(quotation), verification_state: 'EXACT_UNIQUE_MATCH' };
  return { evidence_span_id: contentId('evidence-span', body), ...body };
}

function carrier(manifest, group, evidence) {
  const body = { schema: 'storylines-prior-source-evidence/2.0.0',
    section_manifest_id: manifest.section_manifest_id,
    structural_group_id: group.structural_group_id, source_unit_id: evidence.source_unit_id,
    evidence_role: 'SOURCE_CONTEXT', evidence };
  return { prior_source_evidence_id: contentId('prior-source-evidence', body), ...body };
}

const completed = group => ({ structural_group_id: group.structural_group_id,
  execution_state: 'COMPLETED', semantic_coverage: 'COMPLETE' });
const current = (sourceUnitId, quotation) => ({ support: [{ origin: 'CURRENT_UNIT',
  citations: [{ source_unit_id: sourceUnitId, quotation }] }] });
const prior = evidence => ({ support: [{ origin: 'PRIOR_CONTEXT',
  evidence_span_ids: [evidence.evidence_span_id] }] });
const combined = (evidence, sourceUnitId, quotation) => ({ support: [
  { origin: 'PRIOR_CONTEXT', evidence_span_ids: [evidence.evidence_span_id] },
  { origin: 'CURRENT_UNIT', citations: [{ source_unit_id: sourceUnitId, quotation }] }
] });

function normalise({ manifest, sourceUnits, group, priorUnits, priorEvidence, candidate, coverage }) {
  return normaliseStructuralGroupExtraction({ section_manifest: manifest,
    source_units: sourceUnits, structural_group_id: group.structural_group_id,
    extraction_profile: PHASE2_PROCESS_PROFILE,
    producer_model_run_id: 'model-run:recorded-context-fixture',
    prior_context: { schema: 'storylines-validated-prior-context/1.0.0',
      section_manifest_id: manifest.section_manifest_id,
      completed_structural_groups: manifest.structural_groups
        .slice(0, manifest.structural_groups.indexOf(group)).map(completed),
      source_units: priorUnits, candidates: [], prior_source_evidence: priorEvidence },
    output: { candidates: [candidate], unresolved_references: [], member_coverage: coverage } });
}

test('source-only September 8 lead-in supports a controlled Party 1 proposal across the Pfizer group', () => {
  assert.equal(supplement.accuracy_claim, 'NONE');
  assert.equal(supplement.qualification_claim, 'NONE');
  assert.equal(supplement.acceptance_state, 'NOT_ACCEPTED');
  const sourceUnits = [45, 46, 47, 48, 49].map(sequence => bySequence(recordedList.source_units, sequence));
  const groups = [43, 44, 45].map(groupAt);
  const manifest = derivedCollection(groups, sourceUnits);
  assert.notEqual(manifest.section_manifest_id, supplement.base_section_manifest_id);
  const lead = sourceUnits[0];
  const partyUnit = sourceUnits[4];
  const leadEvidence = exactEvidence(lead,
    'On September 8, 2025, both Pfizer and Party 1 sent revised non-binding proposals to acquire Metsera');
  const leadCarrier = carrier(manifest, groups[0], leadEvidence);
  const candidate = { candidate_ref: 'party-1-proposal', source_unit_id: partyUnit.source_unit_id,
    concept_id: 'bid.proposal',
    value: { bidder: 'Party 1', target: 'Metsera', proposal_date: '2025-09-08',
      consideration: 'up to $91.00 per share of Metsera common stock' },
    quotation: partyUnit.text,
    field_evidence: { bidder: current(partyUnit.source_unit_id, 'Party 1 proposed'),
      target: combined(leadEvidence, partyUnit.source_unit_id, 'acquire Metsera for up to $91.00'),
      proposal_date: prior(leadEvidence),
      consideration: current(partyUnit.source_unit_id,
        'up to $91.00 per share of Metsera common stock') } };
  const result = normalise({ manifest, sourceUnits: sourceUnits.slice(3), group: groups[2],
    priorUnits: [lead], priorEvidence: [leadCarrier], candidate,
    coverage: sourceUnits.slice(3).map(unit => ({ source_unit_id: unit.source_unit_id,
      state: 'COMPLETE', concept_ids: unit === partyUnit ? ['bid.proposal'] : [] })) });
  const saved = result.member_results[partyUnit.source_unit_id].candidates[0];
  assert.equal(saved.value.proposal_date, '2025-09-08');
  assert.ok(saved.supporting_evidence_span_ids.includes(leadEvidence.evidence_span_id));
  assert.equal(Object.values(result.member_results).flatMap(row => row.candidates).length, 1);
  assert.equal(JSON.stringify(result).includes(leadCarrier.prior_source_evidence_id), false);
  assert.equal(JSON.stringify(result).includes('reviewer_id'), false);
  assert.equal(JSON.stringify(result).includes('ACCEPTED'), false);
  assert.equal(JSON.stringify(result).includes('occurrence_id'), false);
  assert.equal(result.runtime_ready, false);
});

test('source-only unit 110 supplies exact continuation context to controlled unit 111 output', () => {
  const sourceUnits = [supplement.source_unit_109, ...recordedCvr.source_units];
  const groups = [100, 101].map(groupAt);
  const manifest = derivedCollection(groups, sourceUnits);
  assert.notEqual(manifest.section_manifest_id, supplement.base_section_manifest_id);
  const lead = sourceUnits[1];
  const continuation = sourceUnits[2];
  const leadEvidence = exactEvidence(lead,
    'the increase in the aggregate amount payable in cash under the CVRs from');
  const leadCarrier = carrier(manifest, groups[0], leadEvidence);
  const candidate = { candidate_ref: 'controlled-cvr-continuation',
    source_unit_id: continuation.source_unit_id, concept_id: 'process.material_event',
    value: { event_date: null, relative_time: 'at the end of negotiations', actors: ['Pfizer'],
      subject: 'increase in the aggregate amount payable in cash under the CVRs from $5.00 to $22.50',
      description: 'aggregate amount payable in cash under the CVRs increased from $5.00 to $22.50',
      conditions: [], related_event_references: [] },
    quotation: continuation.text,
    field_evidence: { event_date: current(continuation.source_unit_id, '$5.00'),
      relative_time: current(continuation.source_unit_id, 'at the end of negotiations'),
      actors: current(continuation.source_unit_id, 'August 11 Pfizer Proposal'),
      subject: combined(leadEvidence, continuation.source_unit_id,
        '$5.00 in the August 11 Pfizer Proposal to $22.50'),
      description: combined(leadEvidence, continuation.source_unit_id,
        '$5.00 in the August 11 Pfizer Proposal to $22.50'),
      conditions: current(continuation.source_unit_id, 'as more fully described'),
      related_event_references: current(continuation.source_unit_id, 'August 11 Pfizer Proposal') } };
  const args = { manifest, sourceUnits: [continuation], group: groups[1], priorUnits: [lead],
    priorEvidence: [leadCarrier], candidate,
    coverage: [{ source_unit_id: continuation.source_unit_id, state: 'COMPLETE',
      concept_ids: ['process.material_event'] }] };
  const result = normalise(args);
  const saved = result.member_results[continuation.source_unit_id].candidates[0];
  assert.ok(saved.supporting_evidence_span_ids.includes(leadEvidence.evidence_span_id));
  assert.equal(JSON.stringify(result).includes(leadCarrier.prior_source_evidence_id), false);
  assert.equal(JSON.stringify(result).includes('ACCEPTED'), false);
  assert.equal(result.runtime_ready, false);

  assert.throws(() => normalise({ ...args, priorUnits: [], priorEvidence: [] }),
    /STRUCTURAL_GROUP_FIELD_EVIDENCE_INVALID/);
});
