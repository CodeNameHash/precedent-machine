'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { contentId } = require('../lib/storylines/phase0-analysis');
const { createStructuralGroupId } = require('../lib/storylines/background-section-source');
const { PHASE2_PROCESS_PROFILE } = require('../lib/storylines/phase2-process-profile');
const { STRUCTURAL_RANGE_COLLECTION_VERSION_V2 }
  = require('../lib/storylines/process-structural-range-profiles');
const { sha256 } = require('../lib/storylines/utf8-coordinates');
const { STRUCTURAL_GROUP_EXTRACTION_OUTPUT_CONTRACT, normaliseStructuralGroupExtraction }
  = require('../lib/storylines/process-structural-group-extraction');

const cited = (origin, sourceUnitId, quotation) => ({ support: [
  { origin, citations: [{ source_unit_id: sourceUnitId, quotation }] }
] });
const completed = (group, semanticCoverage = 'COMPLETE') => ({
  structural_group_id: group.structural_group_id, execution_state: 'COMPLETED',
  semantic_coverage: semanticCoverage
});

function fixture() {
  const texts = ['Party 1 increased its proposal to the proposal in the next cell.',
    'Party 1 proposed $50 for Target.', 'A later event.'];
  let cursor = 20;
  const sourceUnits = texts.map((text, index) => {
    const start = cursor;
    cursor += Buffer.byteLength(text, 'utf8');
    const unit = { source_unit_id: `source-unit:${index}`, document_id: 'document:1',
      start_byte: start, end_byte: cursor, text, text_sha256: sha256(text) };
    cursor += 1;
    return unit;
  });
  const provenance = sourceUnits.map((unit) => ({ source_unit_id: unit.source_unit_id,
    paragraph_ref: { paragraph_id: `paragraph:${unit.source_unit_id}`, start_byte: unit.start_byte,
      end_byte: unit.end_byte, fragment_index: 0, fragment_count: 1, text_kind: 'paragraph' } }));
  const makeGroup = (members, index) => {
    const rows = members.map((unit, memberIndex) => ({ source_unit_id: unit.source_unit_id,
      start_byte: unit.start_byte, end_byte: unit.end_byte, text_sha256: unit.text_sha256,
      paragraph_id: `paragraph:${unit.source_unit_id}`, paragraph_fragment_index: 0,
      paragraph_fragment_count: 1, group_member_index: memberIndex,
      group_member_count: members.length }));
    const body = { schema: 'storylines-source-unit-structural-group/1.0.0', document_id: 'document:1',
      group_kind: 'TABLE_ROW', group_tag_name: 'tr', group_raw_start_byte: 100 + index * 20,
      group_raw_end_byte: 110 + index * 20, group_structural_signature: `row-${index}`, members: rows };
    const group = { structural_group_id: createStructuralGroupId(body), ...body };
    rows.forEach(row => {
      const ref = provenance.find(item => item.source_unit_id === row.source_unit_id);
      ref.structural_group_ref = { structural_group_id: group.structural_group_id,
        group_member_index: row.group_member_index, group_member_count: row.group_member_count };
    });
    return group;
  };
  const groups = [makeGroup(sourceUnits.slice(0, 2), 0), makeGroup(sourceUnits.slice(2), 1)];
  const units = sourceUnits.map((unit, sequenceIndex) => {
    const { text, ...row } = unit;
    return { ...row, sequence_index: sequenceIndex };
  });
  const body = { collection_version: STRUCTURAL_RANGE_COLLECTION_VERSION_V2,
    document_id: 'document:1', source_unit_ids: units.map(unit => unit.source_unit_id),
    units, structural_groups: groups, unit_provenance: provenance };
  const sectionManifest = { section_manifest_id: contentId('ordered-section-manifest', body), ...body };
  return { sourceUnits, sectionManifest, groupId: groups[0].structural_group_id };
}

function threeGroupFixture() {
  const base = fixture();
  const groups = base.sourceUnits.map((unit, index) => {
    const paragraph = base.sectionManifest.unit_provenance[index].paragraph_ref;
    const members = [{ source_unit_id: unit.source_unit_id, start_byte: unit.start_byte,
      end_byte: unit.end_byte, text_sha256: unit.text_sha256,
      paragraph_id: paragraph.paragraph_id, paragraph_fragment_index: paragraph.fragment_index,
      paragraph_fragment_count: paragraph.fragment_count, group_member_index: 0,
      group_member_count: 1 }];
    const body = { schema: 'storylines-source-unit-structural-group/1.0.0',
      document_id: unit.document_id, group_kind: 'TABLE_ROW', group_tag_name: 'tr',
      group_raw_start_byte: 200 + index * 20, group_raw_end_byte: 210 + index * 20,
      group_structural_signature: `split-row-${index}`, members };
    return { structural_group_id: createStructuralGroupId(body), ...body };
  });
  base.sectionManifest.structural_groups = groups;
  base.sectionManifest.unit_provenance.forEach((row, index) => {
    row.structural_group_ref = { structural_group_id: groups[index].structural_group_id,
      group_member_index: 0, group_member_count: 1 };
  });
  const body = structuredClone(base.sectionManifest);
  delete body.section_manifest_id;
  base.sectionManifest.section_manifest_id = contentId('ordered-section-manifest', body);
  base.groupId = groups[2].structural_group_id;
  return base;
}

function exactEvidence(unit, quotation) {
  const relative = Buffer.from(unit.text, 'utf8').indexOf(Buffer.from(quotation, 'utf8'));
  const body = { document_id: unit.document_id, source_unit_id: unit.source_unit_id,
    start_byte: unit.start_byte + relative,
    end_byte: unit.start_byte + relative + Buffer.byteLength(quotation, 'utf8'),
    quotation, quotation_sha256: sha256(quotation), verification_state: 'EXACT_UNIQUE_MATCH' };
  return { evidence_span_id: contentId('evidence-span', body), ...body };
}

function sourceCarrier(manifest, group, evidence) {
  const body = { schema: 'storylines-prior-source-evidence/2.0.0',
    section_manifest_id: manifest.section_manifest_id,
    structural_group_id: group.structural_group_id, source_unit_id: evidence.source_unit_id,
    evidence_role: 'SOURCE_CONTEXT', evidence };
  return { prior_source_evidence_id: contentId('prior-source-evidence', body), ...body };
}

function proposal(ref = 'proposal') {
  return { candidate_ref: ref, source_unit_id: 'source-unit:1', concept_id: 'bid.proposal',
    value: { bidder: 'Party 1', target: 'Target', proposal_date: null, consideration: '$50' },
    quotation: 'Party 1 proposed $50 for Target.', field_evidence: {
      bidder: cited('CURRENT_GROUP', 'source-unit:0', 'Party 1'),
      target: cited('CURRENT_UNIT', 'source-unit:1', 'Target'),
      proposal_date: cited('CURRENT_UNIT', 'source-unit:1', 'proposed'),
      consideration: cited('CURRENT_UNIT', 'source-unit:1', '$50')
    } };
}

function coverage() {
  return ['source-unit:0', 'source-unit:1'].map(sourceUnitId => ({ source_unit_id: sourceUnitId,
    state: 'COMPLETE', concept_ids: sourceUnitId === 'source-unit:1' ? ['bid.proposal'] : [] }));
}

function run(output, overrides = {}) {
  const base = fixture();
  return normaliseStructuralGroupExtraction({ section_manifest: base.sectionManifest,
    source_units: base.sourceUnits.slice(0, 2), structural_group_id: base.groupId,
    extraction_profile: PHASE2_PROCESS_PROFILE, producer_model_run_id: 'model-run:1',
    prior_context: { schema: 'storylines-validated-prior-context/1.0.0',
      section_manifest_id: base.sectionManifest.section_manifest_id,
      completed_structural_groups: [], source_units: [], candidates: [],
      prior_source_evidence: [] },
    output, ...overrides });
}

function bindRecordedNormalisation(snapshot, result) {
  const rows=Object.values(result.member_results);
  snapshot.candidate_exclusions=rows.flatMap(row=>row.candidate_exclusions||[]);
  snapshot.coverage_records=rows.map(row=>row.coverage_record);
  snapshot.unresolved_references=rows.flatMap(row=>row.unresolved_references);
  const mapping={model_run_id:result.producer_model_run_id,request_digest:'request:test',response_digest:'response:test',
    normalisation_manifest_id:result.section_manifest_id,structural_group_normalisation_ids:[result.structural_group_normalisation_id],
    owned_source_unit_ids:Object.keys(result.member_results)};
  snapshot.model_runs=[{model_run_id:result.producer_model_run_id,request_digest:mapping.request_digest,response_digest:mapping.response_digest}];
  const body={diagnostic_model_run_map:[mapping]};
  snapshot.recorded_group_import={...body,recorded_group_import_id:contentId('recorded-group-analysis-import',body)};
  return snapshot;
}

test('normalises complete first-group evidence and empty-member coverage without later text', () => {
  const result = run({ candidates: [proposal()], unresolved_references: [], member_coverage: coverage() });
  assert.equal(result.legacy_unit_results_compatible, false);
  assert.equal(result.runtime_ready, false);
  assert.equal(result.prior_candidate_references_supported, false);
  assert.equal(Object.hasOwn(result, 'unit_results'), false);
  assert.deepEqual(Object.keys(result.member_results), ['source-unit:0', 'source-unit:1']);
  assert.equal(result.member_results['source-unit:0'].candidates.length, 0);
  const candidate = result.member_results['source-unit:1'].candidates[0];
  assert.equal(candidate.source_unit_id, 'source-unit:1');
  assert.equal(candidate.field_evidence.bidder.support[0].origin, 'CURRENT_GROUP');
  assert.equal(candidate.field_evidence.bidder.support[0].structural_group_id, result.structural_group_id);
  assert.equal(result.legacy_unit_results_compatible, false);
  assert.match(result.structural_group_normalisation_id, /^structural-group-normalisation:/);
  assert.ok(candidate.supporting_evidence.some(row => row.source_unit_id === 'source-unit:0'));
  assert.deepEqual(candidate.current_group_field_support.bidder,
    { structural_group_id: result.structural_group_id,
      evidence_span_ids: candidate.field_evidence.bidder.support[0].evidence_span_ids });
  assert.equal(result.contract_version, 'storylines-process-structural-group-extraction-output/2.0.0');
  assert.equal(run({ candidates: [proposal()], unresolved_references: [], member_coverage: coverage() })
    .member_results['source-unit:1'].candidates[0].field_evidence.bidder.support[0]
    .evidence_span_ids.length, 1);
  assert.doesNotMatch(JSON.stringify(result), /A later event/);
  assert.equal(Object.isFrozen(STRUCTURAL_GROUP_EXTRACTION_OUTPUT_CONTRACT.candidates[0]), true);
});

test('refuses wrong ownership, unsupplied units and ambiguous quotations', () => {
  const wrongOwner = proposal();
  wrongOwner.source_unit_id = 'source-unit:0';
  assert.throws(() => run({ candidates: [wrongOwner], unresolved_references: [], member_coverage: [
    { source_unit_id: 'source-unit:0', state: 'COMPLETE', concept_ids: ['bid.proposal'] },
    { source_unit_id: 'source-unit:1', state: 'COMPLETE', concept_ids: [] }] }),
    /STRUCTURAL_GROUP_PRIMARY_EVIDENCE_INVALID/);
  const outside = proposal();
  outside.field_evidence.bidder.support[0].citations[0].source_unit_id = 'source-unit:2';
  assert.throws(() => run({ candidates: [outside], unresolved_references: [], member_coverage: coverage() }),
    /STRUCTURAL_GROUP_FIELD_EVIDENCE_INVALID/);
  const ambiguous = proposal();
  ambiguous.source_unit_id = 'source-unit:0';
  ambiguous.quotation = 'proposal';
  assert.throws(() => run({ candidates: [ambiguous], unresolved_references: [],
    member_coverage: [{ source_unit_id: 'source-unit:0', state: 'COMPLETE',
      concept_ids: ['bid.proposal'] },
    { source_unit_id: 'source-unit:1', state: 'COMPLETE', concept_ids: [] }] }),
  /STRUCTURAL_GROUP_PRIMARY_EVIDENCE_INVALID/);
});

test('refuses missing member coverage', () => {
  assert.throws(() => run({ candidates: [proposal()], unresolved_references: [],
    member_coverage: coverage().slice(1) }), /STRUCTURAL_GROUP_COVERAGE_INVALID/);
});

test('requires exact member coverage and keeps CURRENT_GROUP distinct from its owner', () => {
  const sameUnitGroup = proposal();
  sameUnitGroup.field_evidence.target = cited('CURRENT_GROUP', 'source-unit:1', 'Target');
  assert.throws(() => run({ candidates: [sameUnitGroup], unresolved_references: [],
    member_coverage: coverage() }), /STRUCTURAL_GROUP_FIELD_EVIDENCE_INVALID/);
  assert.throws(() => run({ candidates: [proposal()], unresolved_references: [], member_coverage: [
    ...coverage(), { source_unit_id: 'source-unit:1', state: 'COMPLETE', concept_ids: ['bid.proposal'] }
  ] }), /STRUCTURAL_GROUP_COVERAGE_INVALID/);
  const wrongConcepts = coverage();
  wrongConcepts[1].concept_ids = [];
  assert.throws(() => run({ candidates: [proposal()], unresolved_references: [],
    member_coverage: wrongConcepts }), /STRUCTURAL_GROUP_COVERAGE_INVALID/);
});

test('accepts exact prior evidence and refuses an unavailable later evidence ID', () => {
  const base = fixture();
  const priorUnit = base.sourceUnits[0];
  const evidenceBody = { document_id: priorUnit.document_id, source_unit_id: priorUnit.source_unit_id,
    start_byte: priorUnit.start_byte, end_byte: priorUnit.start_byte + 7,
    quotation: 'Party 1', quotation_sha256: sha256('Party 1'),
    verification_state: 'EXACT_UNIQUE_MATCH' };
  const evidence = { evidence_span_id: contentId('evidence-span', evidenceBody), ...evidenceBody };
  const row = proposal();
  row.source_unit_id = 'source-unit:2';
  row.quotation = 'A later event.';
  row.value = { bidder: 'Party 1', target: 'event', proposal_date: null, consideration: null };
  row.field_evidence = {
    bidder: { support: [
      { origin: 'PRIOR_CONTEXT', evidence_span_ids: [evidence.evidence_span_id] }] },
    target: cited('CURRENT_UNIT', 'source-unit:2', 'event'),
    proposal_date: cited('CURRENT_UNIT', 'source-unit:2', 'later'),
    consideration: cited('CURRENT_UNIT', 'source-unit:2', 'event')
  };
  const priorContext = { schema: 'storylines-validated-prior-context/1.0.0',
    section_manifest_id: base.sectionManifest.section_manifest_id,
    completed_structural_groups: [completed(base.sectionManifest.structural_groups[0])],
    source_units: [structuredClone(priorUnit)],
    prior_source_evidence: [],
    candidates: [{
    candidate_id: contentId('candidate', { prior: true }), document_id: evidence.document_id,
    source_unit_id: evidence.source_unit_id, evidence, supporting_evidence: [] }] };
  const laterCoverage = [{ source_unit_id: 'source-unit:2', state: 'COMPLETE',
    concept_ids: ['bid.proposal'] }];
  const later = output => normaliseStructuralGroupExtraction({ section_manifest: base.sectionManifest,
    source_units: base.sourceUnits.slice(2),
    structural_group_id: base.sectionManifest.structural_groups[1].structural_group_id,
    extraction_profile: PHASE2_PROCESS_PROFILE, producer_model_run_id: 'model-run:1',
    prior_context: priorContext, output });
  const result = later({ candidates: [row], unresolved_references: [], member_coverage: laterCoverage });
  assert.deepEqual(result.member_results['source-unit:2'].candidates[0].field_evidence.bidder,
    { support: [{ origin: 'PRIOR_CONTEXT', evidence_span_ids: [evidence.evidence_span_id] }] });
  row.field_evidence.bidder.support[0].evidence_span_ids = ['evidence-span:later'];
  assert.throws(() => later({ candidates: [row], unresolved_references: [],
    member_coverage: laterCoverage }), /STRUCTURAL_GROUP_FIELD_EVIDENCE_INVALID/);
});

test('refuses malformed, context-only and duplicate prior evidence deliveries', () => {
  const base = fixture();
  const priorUnit = base.sourceUnits[0];
  const evidenceBody = { document_id: priorUnit.document_id, source_unit_id: priorUnit.source_unit_id,
    start_byte: priorUnit.start_byte, end_byte: priorUnit.start_byte + 7,
    quotation: 'Party 1', quotation_sha256: sha256('Party 1'),
    verification_state: 'EXACT_UNIQUE_MATCH' };
  const evidence = { evidence_span_id: contentId('evidence-span', evidenceBody), ...evidenceBody };
  const packet = () => ({ schema: 'storylines-validated-prior-context/1.0.0',
    section_manifest_id: base.sectionManifest.section_manifest_id,
    completed_structural_groups: [completed(base.sectionManifest.structural_groups[0])],
    source_units: [structuredClone(priorUnit)],
    prior_source_evidence: [],
    candidates: [{
    candidate_id: contentId('candidate', { prior: true }), document_id: evidence.document_id,
    source_unit_id: evidence.source_unit_id, evidence: structuredClone(evidence), supporting_evidence: [] }] });
  const row = { ...proposal(), source_unit_id: 'source-unit:2', quotation: 'A later event.',
    value: { bidder: 'later', target: 'event', proposal_date: null, consideration: null },
    field_evidence: {
      bidder: cited('CURRENT_UNIT', 'source-unit:2', 'later'),
      target: cited('CURRENT_UNIT', 'source-unit:2', 'event'),
      proposal_date: cited('CURRENT_UNIT', 'source-unit:2', 'later'),
      consideration: cited('CURRENT_UNIT', 'source-unit:2', 'event') } };
  const output = { candidates: [row], unresolved_references: [], member_coverage: [
    { source_unit_id: 'source-unit:2', state: 'COMPLETE', concept_ids: ['bid.proposal'] }] };
  const runLater = priorContext => normaliseStructuralGroupExtraction({
    section_manifest: base.sectionManifest, source_units: base.sourceUnits.slice(2),
    structural_group_id: base.sectionManifest.structural_groups[1].structural_group_id,
    extraction_profile: PHASE2_PROCESS_PROFILE, producer_model_run_id: 'model-run:1',
    prior_context: priorContext, output });
  assert.doesNotThrow(() => runLater(packet()));
  const shared = packet();
  shared.candidates.push({ ...structuredClone(shared.candidates[0]),
    candidate_id: contentId('candidate', { prior: 'second' }),
    evidence: Object.fromEntries(Object.entries(shared.candidates[0].evidence).reverse()) });
  assert.doesNotThrow(() => runLater(shared));
  for (const mutate of [
    prior => { prior.candidates[0].evidence.quotation_sha256 = '0'.repeat(64); },
    prior => { prior.candidates[0].evidence.end_byte += 1; },
    prior => { prior.candidates[0].document_id = 'document:other'; },
    prior => { prior.candidates[0].evidence.evidence_role = 'CONTEXT_ONLY'; },
    prior => { prior.candidates[0].supporting_evidence.push(
      structuredClone(prior.candidates[0].evidence)); }
  ]) {
    const prior = packet();
    mutate(prior);
    assert.throws(() => runLater(prior),
      /STRUCTURAL_GROUP_PRIOR_CONTEXT_INVALID/);
  }
});

test('refuses exact current-group, future-group and wrong-document spans as prior context', () => {
  const base = fixture();
  const exactSpan = (unit, quotation, documentId = unit.document_id) => {
    const relative = Buffer.from(unit.text, 'utf8').indexOf(Buffer.from(quotation, 'utf8'));
    const body = { document_id: documentId, source_unit_id: unit.source_unit_id,
      start_byte: unit.start_byte + relative,
      end_byte: unit.start_byte + relative + Buffer.byteLength(quotation, 'utf8'),
      quotation, quotation_sha256: sha256(quotation), verification_state: 'EXACT_UNIQUE_MATCH' };
    return { evidence_span_id: contentId('evidence-span', body), ...body };
  };
  for (const evidence of [exactSpan(base.sourceUnits[0], 'Party 1'),
    exactSpan(base.sourceUnits[2], 'A later event.'),
    exactSpan(base.sourceUnits[2], 'A later event.', 'document:other')]) {
    const packet = { schema: 'storylines-validated-prior-context/1.0.0',
      section_manifest_id: base.sectionManifest.section_manifest_id,
      completed_structural_groups: [], source_units: [structuredClone(
        base.sourceUnits.find(unit => unit.source_unit_id === evidence.source_unit_id))],
      prior_source_evidence: [], candidates: [{
      candidate_id: contentId('candidate', { evidence_span_id: evidence.evidence_span_id }),
      document_id: evidence.document_id, source_unit_id: evidence.source_unit_id,
      evidence, supporting_evidence: [] }] };
    assert.throws(() => run({ candidates: [proposal()], unresolved_references: [],
      member_coverage: coverage() }, { prior_context: packet }),
    /STRUCTURAL_GROUP_PRIOR_CONTEXT_INVALID/);
  }
});

test('uses source-only evidence from two completed groups without creating prior candidates', () => {
  const base = threeGroupFixture();
  const evidence = [exactEvidence(base.sourceUnits[0], 'Party 1'),
    exactEvidence(base.sourceUnits[1], 'Party 1')];
  const carriers = evidence.map((span, index) => sourceCarrier(base.sectionManifest,
    base.sectionManifest.structural_groups[index], span));
  const priorContext = { schema: 'storylines-validated-prior-context/1.0.0',
    section_manifest_id: base.sectionManifest.section_manifest_id,
    completed_structural_groups: [completed(base.sectionManifest.structural_groups[0], 'PARTIAL'),
      completed(base.sectionManifest.structural_groups[1])],
    source_units: base.sourceUnits.slice(0, 2), candidates: [], prior_source_evidence: carriers };
  const row = { ...proposal(), source_unit_id: 'source-unit:2', quotation: 'A later event.',
    value: { bidder: 'Party 1', target: 'event', proposal_date: null, consideration: null },
    field_evidence: {
      bidder: { support: [{ origin: 'PRIOR_CONTEXT',
        evidence_span_ids: evidence.map(span => span.evidence_span_id).reverse() }] },
      target: cited('CURRENT_UNIT', 'source-unit:2', 'event'),
      proposal_date: cited('CURRENT_UNIT', 'source-unit:2', 'later'),
      consideration: cited('CURRENT_UNIT', 'source-unit:2', 'event') } };
  const output = { candidates: [row], unresolved_references: [], member_coverage: [{
    source_unit_id: 'source-unit:2', state: 'COMPLETE', concept_ids: ['bid.proposal'] }] };
  const runSourceOnly = prior => normaliseStructuralGroupExtraction({
    section_manifest: base.sectionManifest, source_units: base.sourceUnits.slice(2),
    structural_group_id: base.groupId, extraction_profile: PHASE2_PROCESS_PROFILE,
    producer_model_run_id: 'model-run:source-only', prior_context: prior, output });
  const result = runSourceOnly(priorContext);
  assert.equal(result.member_results['source-unit:2'].candidates.length, 1);
  assert.equal(JSON.stringify(result).includes('prior_source_evidence_id'), false);
  assert.equal(result.member_results['source-unit:2'].candidates
    .some(candidate => carriers.some(carrier => candidate.candidate_id === carrier.prior_source_evidence_id)), false);

  const forged = structuredClone(priorContext);
  forged.prior_source_evidence[0].prior_source_evidence_id = 'prior-source-evidence:forged';
  assert.throws(() => runSourceOnly(forged), /STRUCTURAL_GROUP_PRIOR_SOURCE_EVIDENCE_INVALID/);
  const incomplete = structuredClone(priorContext);
  incomplete.completed_structural_groups.pop();
  assert.throws(() => runSourceOnly(incomplete), /STRUCTURAL_GROUP_PRIOR_CONTEXT_INVALID/);
  const inFlight = structuredClone(priorContext);
  inFlight.completed_structural_groups[0].execution_state = 'RUNNING';
  assert.throws(() => runSourceOnly(inFlight), /STRUCTURAL_GROUP_PRIOR_CONTEXT_INVALID/);
  const current = structuredClone(priorContext);
  current.prior_source_evidence[0] = sourceCarrier(base.sectionManifest,
    base.sectionManifest.structural_groups[2], exactEvidence(base.sourceUnits[2], 'A later event.'));
  current.source_units.push(base.sourceUnits[2]);
  assert.throws(() => runSourceOnly(current), /STRUCTURAL_GROUP_PRIOR_CONTEXT_INVALID/);

  const futureBase = fixture();
  const futureEvidence = exactEvidence(futureBase.sourceUnits[2], 'A later event.');
  const futurePacket = { schema: 'storylines-validated-prior-context/1.0.0',
    section_manifest_id: futureBase.sectionManifest.section_manifest_id,
    completed_structural_groups: [], source_units: [futureBase.sourceUnits[2]], candidates: [],
    prior_source_evidence: [sourceCarrier(futureBase.sectionManifest,
      futureBase.sectionManifest.structural_groups[1], futureEvidence)] };
  assert.throws(() => run({ candidates: [proposal()], unresolved_references: [],
    member_coverage: coverage() }, { prior_context: futurePacket }),
  /STRUCTURAL_GROUP_PRIOR_CONTEXT_INVALID/);
});

test('resolves response-local cross-member candidates and rejects invalid dependency graphs', () => {
  const target = proposal('target');
  const change = { candidate_ref: 'change', source_unit_id: 'source-unit:0', concept_id: 'bid.change',
    value: { change_date: null, prior_bid_reference: null,
      revised_bid_reference: { kind: 'GROUP_CANDIDATE', candidate_ref: 'target', concept_id: 'bid.proposal' },
      change_type: 'INCREASE', description: null },
    quotation: 'Party 1 increased its proposal to the proposal in the next cell.', field_evidence: {
      change_date: cited('CURRENT_UNIT', 'source-unit:0', 'increased'),
      prior_bid_reference: cited('CURRENT_UNIT', 'source-unit:0', 'increased its proposal'),
      revised_bid_reference: { support: [
        { origin: 'CURRENT_UNIT', citations: [{ source_unit_id: 'source-unit:0',
          quotation: 'increased its proposal to the proposal in the next cell' }] },
        { origin: 'CURRENT_GROUP', citations: [{ source_unit_id: 'source-unit:1',
          quotation: 'Party 1 proposed $50 for Target.' }] }] },
      change_type: cited('CURRENT_UNIT', 'source-unit:0', 'increased'),
      description: cited('CURRENT_UNIT', 'source-unit:0', 'increased its proposal to the proposal in the next cell')
    } };
  const result = run({ candidates: [change, target], unresolved_references: [], member_coverage: [
    { source_unit_id: 'source-unit:0', state: 'COMPLETE', concept_ids: ['bid.change'] },
    { source_unit_id: 'source-unit:1', state: 'COMPLETE', concept_ids: ['bid.proposal'] }] });
  const saved = result.member_results['source-unit:0'].candidates[0].value.revised_bid_reference;
  assert.equal(saved.kind, 'CANDIDATE');
  assert.match(saved.candidate_id, /^candidate:/);
  const reorderedChange = structuredClone(change);
  reorderedChange.field_evidence.revised_bid_reference.support.reverse();
  reorderedChange.field_evidence.revised_bid_reference.support
    .forEach(item => item.citations.reverse());
  const reordered = run({ candidates: [reorderedChange, target], unresolved_references: [],
    member_coverage: [
      { source_unit_id: 'source-unit:0', state: 'COMPLETE', concept_ids: ['bid.change'] },
      { source_unit_id: 'source-unit:1', state: 'COMPLETE', concept_ids: ['bid.proposal'] }] });
  assert.deepEqual(reordered, result);

  for (const mutate of [
    rows => { rows.push(structuredClone(rows[0])); },
    rows => { rows[0].value.revised_bid_reference.candidate_ref = 'change'; },
    rows => { rows[0].value.revised_bid_reference.candidate_ref = 'missing'; },
    rows => { rows[0].value.revised_bid_reference.concept_id = 'meeting.occurrence'; }
  ]) {
    const rows = [structuredClone(change), structuredClone(target)];
    mutate(rows);
    assert.throws(() => run({ candidates: rows, unresolved_references: [], member_coverage: [
      { source_unit_id: 'source-unit:0', state: 'COMPLETE', concept_ids: ['bid.change'] },
      { source_unit_id: 'source-unit:1', state: 'COMPLETE', concept_ids: ['bid.proposal'] }] }),
    /STRUCTURAL_GROUP_(CANDIDATE_REF|REFERENCE)/);
  }
  const duplicateTarget = proposal('duplicate-target');
  assert.throws(() => run({ candidates: [target, duplicateTarget], unresolved_references: [],
    member_coverage: coverage() }), /STRUCTURAL_GROUP_DUPLICATE_CANDIDATE/);
});

test('refuses cyclic and excluded response-local reference targets', () => {
  const event = (ref, owner, target, quotation) => ({ candidate_ref: ref, source_unit_id: owner,
    concept_id: 'process.material_event', value: { event_date: null, relative_time: 'then',
      actors: ['Board'], subject: 'event', description: 'event', conditions: [],
      related_event_references: [{ kind: 'GROUP_CANDIDATE', candidate_ref: target,
        concept_id: 'process.material_event' }] }, quotation,
    field_evidence: Object.fromEntries(['event_date', 'relative_time', 'actors', 'subject',
      'description', 'conditions'].map(field => [field, cited('CURRENT_UNIT', owner, quotation)])) });
  const first = event('a', 'source-unit:0', 'b', 'Party 1 increased its proposal to the proposal in the next cell.');
  const second = event('b', 'source-unit:1', 'a', 'Party 1 proposed $50 for Target.');
  first.field_evidence.related_event_references = { support: [
    { origin: 'CURRENT_UNIT', citations: [{ source_unit_id: 'source-unit:0', quotation: first.quotation }] },
    { origin: 'CURRENT_GROUP', citations: [{ source_unit_id: 'source-unit:1', quotation: second.quotation }] }] };
  second.field_evidence.related_event_references = { support: [
    { origin: 'CURRENT_UNIT', citations: [{ source_unit_id: 'source-unit:1', quotation: second.quotation }] },
    { origin: 'CURRENT_GROUP', citations: [{ source_unit_id: 'source-unit:0', quotation: first.quotation }] }] };
  assert.throws(() => run({ candidates: [first, second
  ], unresolved_references: [], member_coverage: [
    { source_unit_id: 'source-unit:0', state: 'COMPLETE', concept_ids: ['process.material_event'] },
    { source_unit_id: 'source-unit:1', state: 'COMPLETE', concept_ids: ['process.material_event'] }
  ] }), /STRUCTURAL_GROUP_REFERENCE_CYCLE/);

  const target = proposal('target');
  target.value.consideration = 50;
  const owner = { candidate_ref: 'owner', source_unit_id: 'source-unit:0', concept_id: 'bid.change',
    value: { change_date: null, prior_bid_reference: null,
      revised_bid_reference: { kind: 'GROUP_CANDIDATE', candidate_ref: 'target', concept_id: 'bid.proposal' },
      change_type: 'INCREASE', description: null },
    quotation: 'Party 1 increased its proposal to the proposal in the next cell.',
    field_evidence: Object.fromEntries(['change_date', 'prior_bid_reference', 'change_type', 'description']
      .map(field => [field, cited('CURRENT_UNIT', 'source-unit:0', 'increased')])) };
  owner.field_evidence.revised_bid_reference = { support: [
    { origin: 'CURRENT_UNIT', citations: [{ source_unit_id: 'source-unit:0',
      quotation: 'increased its proposal to the proposal in the next cell' }] },
    { origin: 'CURRENT_GROUP', citations: [{ source_unit_id: 'source-unit:1',
      quotation: 'Party 1 proposed $50 for Target.' }] }] };
  assert.throws(() => run({ candidates: [owner, target], unresolved_references: [], member_coverage: [
    { source_unit_id: 'source-unit:0', state: 'COMPLETE', concept_ids: ['bid.change'] },
    { source_unit_id: 'source-unit:1', state: 'COMPLETE', concept_ids: ['bid.proposal'] }
  ] }), /STRUCTURAL_GROUP_REFERENCE_EXCLUDED/);

  const excluded = run({ candidates: [target], unresolved_references: [], member_coverage: coverage() });
  const exclusion = excluded.member_results['source-unit:1'].candidate_exclusions[0];
  assert.match(exclusion.candidate_exclusion_id, /^structural-group-candidate-exclusion:/);
  assert.deepEqual(exclusion.raw_candidate, target);
  assert.equal(exclusion.validation_stage, 'PROFILE_VALUE_VALIDATION');
  assert.equal(exclusion.validation_error, 'PROCESS_VALUE_INVALID:bid.proposal');
  assert.equal(excluded.member_results['source-unit:1'].coverage_record.state, 'PARTIAL');
  assert.deepEqual(Object.keys(excluded.member_results['source-unit:1'].coverage_record).sort(), [
    'candidate_exclusion_ids', 'concept_ids', 'coverage_record_id', 'declared_state',
    'producer_model_run_id', 'schema', 'source_unit_id', 'state', 'structural_group_id'
  ]);
  assert.deepEqual(excluded.member_results['source-unit:1'].coverage_record.candidate_exclusion_ids,
    [exclusion.candidate_exclusion_id]);
});

test('resolves a same-unit candidate reference without CURRENT_GROUP evidence', () => {
  const eventValue = related => ({ event_date: null, relative_time: 'then', actors: ['Board'],
    subject: 'proposal', description: 'proposal', conditions: [], related_event_references: related });
  const target = { candidate_ref: 'same-target', source_unit_id: 'source-unit:0',
    concept_id: 'process.material_event', value: eventValue([]), quotation: 'proposal in the next cell',
    field_evidence: Object.fromEntries(['event_date', 'relative_time', 'actors', 'subject',
      'description', 'conditions', 'related_event_references'].map(field => [field,
      cited('CURRENT_UNIT', 'source-unit:0', 'proposal in the next cell')])) };
  const owner = { candidate_ref: 'same-owner', source_unit_id: 'source-unit:0',
    concept_id: 'process.material_event',
    value: eventValue([{ kind: 'GROUP_CANDIDATE', candidate_ref: 'same-target',
      concept_id: 'process.material_event' }]),
    quotation: 'Party 1 increased its proposal to the proposal in the next cell.',
    field_evidence: Object.fromEntries(['event_date', 'relative_time', 'actors', 'subject',
      'description', 'conditions'].map(field => [field, cited('CURRENT_UNIT', 'source-unit:0', 'Party 1')])) };
  owner.field_evidence.related_event_references = { support: [{ origin: 'CURRENT_UNIT', citations: [
    { source_unit_id: 'source-unit:0', quotation: 'increased its proposal' },
    { source_unit_id: 'source-unit:0', quotation: 'proposal in the next cell' }] }] };
  const result = run({ candidates: [owner, target], unresolved_references: [], member_coverage: [
    { source_unit_id: 'source-unit:0', state: 'COMPLETE', concept_ids: ['process.material_event'] },
    { source_unit_id: 'source-unit:1', state: 'COMPLETE', concept_ids: [] }] });
  assert.equal(result.member_results['source-unit:0'].candidates.length, 2);
  owner.value.description = 12;
  const excluded = run({ candidates: [owner, target], unresolved_references: [], member_coverage: [
    { source_unit_id: 'source-unit:0', state: 'COMPLETE', concept_ids: ['process.material_event'] },
    { source_unit_id: 'source-unit:1', state: 'COMPLETE', concept_ids: [] }] });
  const f = fixture();
  const snapshot = { extraction_profile: PHASE2_PROCESS_PROFILE, source_units: f.sourceUnits,
    section_manifest: f.sectionManifest, candidates: excluded.member_results['source-unit:0'].candidates,
    model_runs: [{ model_run_id: 'model-run:1' }] };
  const exclusion = excluded.member_results['source-unit:0'].candidate_exclusions[0];
  bindRecordedNormalisation(snapshot, excluded);
  const { assertRecordedCandidateExclusion } = require('../lib/storylines/recorded-candidate-exclusion');
  assert.doesNotThrow(() => assertRecordedCandidateExclusion({ snapshot, exclusion }));
  for (const candidates of [[], [...snapshot.candidates, structuredClone(snapshot.candidates[0])]]) {
    assert.throws(() => assertRecordedCandidateExclusion({ snapshot: { ...snapshot, candidates }, exclusion }),
      /STRUCTURAL_CANDIDATE_EXCLUSION_INVALID/);
  }
  const wrongReference = structuredClone(exclusion);
  wrongReference.raw_candidate.value.related_event_references[0].concept_id = 'bid.proposal';
  wrongReference.raw_candidate_digest = contentId('structural-group-raw-candidate', wrongReference.raw_candidate);
  const { candidate_exclusion_id: ignored, ...body } = wrongReference;
  wrongReference.candidate_exclusion_id = contentId('structural-group-candidate-exclusion', body);
  assert.throws(() => assertRecordedCandidateExclusion({ snapshot, exclusion: wrongReference }),
    /STRUCTURAL_CANDIDATE_EXCLUSION_INVALID/);
  const absentReference=structuredClone(snapshot),changed=absentReference.candidate_exclusions[0];
  changed.raw_candidate.value.related_event_references[0].candidate_ref='not-in-the-recorded-response';
  changed.raw_candidate_digest=contentId('structural-group-raw-candidate',changed.raw_candidate);
  const {candidate_exclusion_id:oldId,...changedBody}=changed;
  changed.candidate_exclusion_id=contentId('structural-group-candidate-exclusion',changedBody);
  assert.throws(()=>assertRecordedCandidateExclusion({snapshot:absentReference,exclusion:changed}),/STRUCTURAL_CANDIDATE_EXCLUSION_INVALID/);
});

test('structural exclusion evidence retains exact earlier source-only context, never future evidence', () => {
  const f = threeGroupFixture(), unit = f.sourceUnits[2], earlier = f.sourceUnits[0];
  const prior = exactEvidence(earlier, earlier.text);
  const value = { bidder: 'Party 1', target: 'Target', proposal_date: null, consideration: 50 };
  const raw = { candidate_ref: 'excluded', source_unit_id: unit.source_unit_id, concept_id: 'bid.proposal',
    value, quotation: unit.text, field_evidence: Object.fromEntries(Object.keys(value)
      .map(field => [field, cited('CURRENT_UNIT', unit.source_unit_id, unit.text)])) };
  raw.field_evidence.bidder.support.push({ origin: 'PRIOR_CONTEXT', evidence_span_ids: [prior.evidence_span_id] });
  const result = normaliseStructuralGroupExtraction({ section_manifest: f.sectionManifest,
    source_units: [unit], structural_group_id: f.groupId, extraction_profile: PHASE2_PROCESS_PROFILE,
    producer_model_run_id: 'model-run:1', prior_context: {
      schema: 'storylines-validated-prior-context/1.0.0', section_manifest_id: f.sectionManifest.section_manifest_id,
      completed_structural_groups: f.sectionManifest.structural_groups.slice(0, 2).map(group => completed(group)),
      source_units: [earlier], candidates: [],
      prior_source_evidence: [sourceCarrier(f.sectionManifest, f.sectionManifest.structural_groups[0], prior)] },
    output: { candidates: [raw], unresolved_references: [], member_coverage: [
      { source_unit_id: unit.source_unit_id, state: 'COMPLETE', concept_ids: ['bid.proposal'] }] } });
  const exclusion = result.member_results[unit.source_unit_id].candidate_exclusions[0];
  const snapshot = { extraction_profile: PHASE2_PROCESS_PROFILE, source_units: f.sourceUnits,
    section_manifest: f.sectionManifest, candidates: [], model_runs: [{ model_run_id: 'model-run:1' }] };
  bindRecordedNormalisation(snapshot, result);
  const { assertRecordedCandidateExclusion, candidateExclusionEvidenceRecords }
    = require('../lib/storylines/recorded-candidate-exclusion');
  assert.deepEqual(candidateExclusionEvidenceRecords(exclusion, snapshot).find(row =>
    row.evidence_span_id === prior.evidence_span_id), prior);
  const changed = structuredClone(exclusion);
  changed.raw_candidate.field_evidence.bidder.support[1].evidence_span_ids = [exactEvidence(unit, unit.text).evidence_span_id];
  changed.raw_candidate_digest = contentId('structural-group-raw-candidate', changed.raw_candidate);
  const { candidate_exclusion_id: ignored, ...body } = changed;
  changed.candidate_exclusion_id = contentId('structural-group-candidate-exclusion', body);
  assert.throws(() => assertRecordedCandidateExclusion({ snapshot, exclusion: changed }), /STRUCTURAL_CANDIDATE_EXCLUSION_INVALID/);
});

test('binds unresolved references to one exact owner and refuses duplicates', () => {
  const output = { candidates: [proposal()], member_coverage: coverage(), unresolved_references: [{
    source_unit_id: 'source-unit:1', reference_text: 'proposal reference',
    quotation: 'proposed', candidate_ref: 'proposal' }] };
  const result = run(output);
  assert.equal(result.member_results['source-unit:1'].unresolved_references.length, 1);
  assert.throws(() => run({ ...output, unresolved_references: [
    output.unresolved_references[0], structuredClone(output.unresolved_references[0])
  ] }), /STRUCTURAL_GROUP_UNRESOLVED_REFERENCE_INVALID/);
  const rebound = structuredClone(output);
  rebound.unresolved_references[0].source_unit_id = 'source-unit:0';
  rebound.unresolved_references[0].quotation = 'Party 1';
  assert.throws(() => run(rebound), /STRUCTURAL_GROUP_UNRESOLVED_REFERENCE_INVALID/);
});

test('does not alter the legacy Phase 1A public call surface', () => {
  const legacy = require('../lib/storylines/phase1a-analysis');
  assert.equal(Object.hasOwn(legacy, 'normaliseStructuralGroupExtraction'), false);
  assert.equal(typeof legacy.createPhase1AAnalysis, 'function');
  assert.equal(typeof legacy.verifyQuotation, 'function');
});

test('retains an exact open-world candidate without weakening its evidence checks', () => {
  const row = { candidate_ref: 'open', source_unit_id: 'source-unit:0',
    concept_id: 'custom.disclosed_event', value: { detail: 'increased' },
    quotation: 'increased', field_evidence: {
      detail: cited('CURRENT_UNIT', 'source-unit:0', 'increased') } };
  const result = run({ candidates: [row], unresolved_references: [], member_coverage: [
    { source_unit_id: 'source-unit:0', state: 'COMPLETE', concept_ids: ['custom.disclosed_event'] },
    { source_unit_id: 'source-unit:1', state: 'COMPLETE', concept_ids: [] }] });
  assert.equal(result.member_results['source-unit:0'].candidates[0].concept_id,
    'custom.disclosed_event');
  const nested = structuredClone(row);
  nested.value.detail = { hidden: { kind: 'GROUP_CANDIDATE', candidate_ref: 'missing',
    concept_id: 'bid.proposal' } };
  assert.throws(() => run({ candidates: [nested], unresolved_references: [], member_coverage: [
    { source_unit_id: 'source-unit:0', state: 'COMPLETE', concept_ids: ['custom.disclosed_event'] },
    { source_unit_id: 'source-unit:1', state: 'COMPLETE', concept_ids: [] }] }),
  /STRUCTURAL_GROUP_REFERENCE_INVALID/);
});
