'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { contentId } = require('../lib/storylines/phase0-analysis');
const { buildOrderedSectionManifest }
  = require('../lib/storylines/phase1a-section-context');
const { createMemoryPhase1AStore, verifyQuotation }
  = require('../lib/storylines/phase1a-analysis');
const { DISCLOSURE_PROCESS_PROFILE }
  = require('../lib/storylines/phase2-disclosure-profile');
const { STRUCTURAL_RANGE_COLLECTION_VERSION_V2,
  STRUCTURAL_RANGE_SELECTION_PROFILE_VERSION }
  = require('../lib/storylines/process-structural-range-profiles');
const { buildOrderedStructuralRangeCollection }
  = require('../lib/storylines/ordered-structural-range-source');
const { createStructuralRangeProjector }
  = require('../lib/storylines/background-section-source');
const { normaliseStructuralGroupExtraction }
  = require('../lib/storylines/process-structural-group-extraction');
const { createStorylineReadScopeReader }
  = require('../lib/storylines/read-scope');
const { projectOrdinaryChronologicalAccount }
  = require('../lib/client/ordinary-chronological-account');
const { sha256 } = require('../lib/storylines/utf8-coordinates');
const { importRecordedGroupAnalysis }
  = require('../lib/storylines/recorded-group-analysis');
const {compactBatchEvidence}=require('../lib/storylines/compact-group-evidence');
const { createBackgroundSourceFixture }
  = require('./helpers/background-section-structure-fixture');

function profile(source, projector) {
  const start = 99;
  const end = 292;
  const body = {
    schema: STRUCTURAL_RANGE_SELECTION_PROFILE_VERSION,
    profile_id: 'recorded-group-test-selection',
    version: '1.0.0',
    document_id: source.document.document_id,
    ranges: [{
      range_key: 'BACKGROUND',
      scope_role: 'BACKGROUND',
      start_byte: start,
      end_byte: end,
      text_sha256: sha256(source.canonicalBytes.subarray(start, end)),
      start_boundary: projector.rangeBoundaryAt(start),
      end_boundary: projector.rangeBoundaryAt(end)
    }],
    exclusions: []
  };
  return { ...body, profile_digest: contentId('structural-range-selection-profile', body) };
}

function currentEvidence(unit) {
  return {
    support: [{
      origin: 'CURRENT_UNIT',
      citations: [{ source_unit_id: unit.source_unit_id, quotation: unit.text }]
    }]
  };
}

function candidate(unit, ref) {
  const value = {
    contact_date: null,
    relative_time: unit.text,
    actors: [unit.text.split(/\s+/u)[0]],
    contact_form: null,
    subject: unit.text,
    conditions: [],
    related_event_references: []
  };
  return {
    candidate_ref: ref,
    source_unit_id: unit.source_unit_id,
    concept_id: 'contact.event',
    value,
    quotation: unit.text,
    field_evidence: Object.fromEntries(Object.keys(value)
      .map(field => [field, currentEvidence(unit)]))
  };
}

function groupOutput(group, units, groupIndex) {
  const unit = units.find(row => row.source_unit_id === group.members[0].source_unit_id);
  const proposal = candidate(unit, `candidate-${groupIndex}`);
  return {
    candidates: [proposal],
    unresolved_references: groupIndex === 2 ? [{
      source_unit_id: unit.source_unit_id,
      reference_text: 'later relationship endpoint',
      quotation: unit.text,
      candidate_ref: proposal.candidate_ref
    }] : [],
    member_coverage: group.members.map(member => ({
      source_unit_id: member.source_unit_id,
      state: 'COMPLETE',
      concept_ids: ['contact.event']
    }))
  };
}

function priorContext(manifest, groupIndex) {
  return {
    schema: 'storylines-validated-prior-context/1.0.0',
    section_manifest_id: manifest.section_manifest_id,
    completed_structural_groups: manifest.structural_groups.slice(0, groupIndex).map(group => ({
      structural_group_id: group.structural_group_id,
      execution_state: 'COMPLETED',
      semantic_coverage: 'COMPLETE'
    })),
    source_units: [],
    candidates: [],
    prior_source_evidence: []
  };
}

function callManifest(manifest, groupIndexes) {
  const structuralGroups = groupIndexes.map(index => manifest.structural_groups[index]);
  const ids = structuralGroups.flatMap(group => group.members.map(member => member.source_unit_id));
  const selected = new Set(ids);
  const body = {
    collection_version: manifest.collection_version,
    document_id: manifest.document_id,
    source_unit_ids: ids,
    units: manifest.units.filter(unit => selected.has(unit.source_unit_id)),
    structural_groups: structuralGroups,
    unit_provenance: manifest.unit_provenance.filter(row => selected.has(row.source_unit_id))
  };
  return { section_manifest_id: contentId('ordered-section-manifest', body), ...body };
}

function contextOnlyOutput(group) {
  return {
    candidates: [],
    unresolved_references: [],
    member_coverage: group.members.map(member => ({
      source_unit_id: member.source_unit_id,
      state: 'PARTIAL',
      concept_ids: []
    }))
  };
}

async function fixture() {
  const source = await createBackgroundSourceFixture();
  const projector = createStructuralRangeProjector({
    document: source.document,
    canonicalBytes: source.canonicalBytes,
    rawBytes: source.rawBytes
  });
  const collection = buildOrderedStructuralRangeCollection({
    document: source.document,
    canonicalBytes: source.canonicalBytes,
    rawBytes: source.rawBytes,
    selectionProfile: profile(source, projector),
    collectionVersion: STRUCTURAL_RANGE_COLLECTION_VERSION_V2
  });
  const admission = {
    documents: [source.document],
    sourceUnits: collection.source_units,
    sourceGaps: [],
    documentBytes: new Map([[source.document.document_id, source.canonicalBytes]])
  };
  const manifest = buildOrderedSectionManifest({
    admission,
    admissionSetId: source.admissionSetId,
    orderedSection: collection.ordered_section
  });
  const outsideText = 'Material after the selected section.';
  const outsideStart = source.canonicalBytes.indexOf(Buffer.from(outsideText));
  const outside = {
    source_unit_id: `source-unit:${sha256(outsideText)}`,
    document_id: source.document.document_id,
    start_byte: outsideStart,
    end_byte: outsideStart + Buffer.byteLength(outsideText),
    text_sha256: sha256(outsideText),
    text: outsideText
  };
  const outputs = manifest.structural_groups.map((group, index) =>
    groupOutput(group, collection.source_units, index));
  const partitions = [
    [{ index: 0, role: 'OWNED' }, { index: 1, role: 'OWNED' }],
    [{ index: 1, role: 'CONTEXT_ONLY' }, { index: 2, role: 'OWNED' }]
  ];
  const recordedCalls = partitions.map((entries, callIndex) => {
    const indexes = entries.map(entry => entry.index);
    const groups = indexes.map(index => manifest.structural_groups[index]);
    const normalisationManifest = callManifest(manifest, indexes);
    const normalisationInput = {
      group_outputs: entries.map((entry, offset) => ({
        structural_group_id: groups[offset].structural_group_id,
        output: entry.role === 'OWNED' ? outputs[entry.index]
          : contextOnlyOutput(groups[offset])
      }))
    };
    const request = {
      purpose: 'isolated-chronological-batch-extraction',
      instructions: 'Synthetic source-only grouped extraction.',
      extraction_profile: DISCLOSURE_PROCESS_PROFILE,
      group_output_contract: { version: 'test' },
      groups: groups.map((group, index) => ({
        structural_group: group,
        source_units: group.members.map(member => collection.source_units
          .find(unit => unit.source_unit_id === member.source_unit_id)),
        available_earlier_source_evidence: [],
        extraction_role: entries[index].role
      }))
    };
    return {
      diagnostic_id: `diagnostic-output:${String(callIndex + 1).repeat(64)}`,
      request,
      response: {
        provider: 'recorded-test',
        model: 'grouped-test-model',
        parameters: { output_contract_version: 'grouped-test/1' },
        output: structuredClone(normalisationInput),
        usage: {
          input_tokens: 100 + callIndex,
          output_tokens: 20 + callIndex,
          cost_usd: null,
          cost_basis: 'NOT_REPORTED_BY_CLI'
        }
      },
      normalisation_manifest: normalisationManifest,
      normalisation_input: normalisationInput,
      owned_source_unit_ids: entries.filter(entry => entry.role === 'OWNED')
        .flatMap(entry => manifest.structural_groups[entry.index].members
          .map(member => member.source_unit_id)),
      group_contexts: entries.map((entry, index) => ({ entry, index }))
        .filter(row => row.entry.role === 'OWNED')
        .map(row => ({
          structural_group_id: groups[row.index].structural_group_id,
          prior_context: priorContext(normalisationManifest, row.index)
        })),
      started_at_ms: 1000 + callIndex * 100,
      completed_at_ms: 1050 + callIndex * 100
    };
  });
  return {
    source,
    manifest,
    collection,
    outside,
    outputs,
    input: {
      store: createMemoryPhase1AStore(),
      idempotency_key: 'recorded-group-analysis-test',
      extraction_profile: DISCLOSURE_PROCESS_PROFILE,
      source_document: source.document,
      source_bundle: {
        bundle_id: contentId('local-source-bundle', { test: 'recorded-group-analysis' }),
        transaction_id: source.transactionId,
        admission_set_id: source.admissionSetId,
        package_document: source.document,
        source_units: [...collection.source_units, outside],
        source_gaps: [],
        ordered_section: collection.ordered_section
      },
      canonical_bytes: source.canonicalBytes,
      section_manifest: manifest,
      recorded_calls: recordedCalls
    }
  };
}

test('imports genuine grouped outputs with one durable model run per recorded call', async () => {
  const f = await fixture();
  const before = structuredClone({
    calls: f.input.recorded_calls,
    manifest: f.input.section_manifest
  });
  const result = importRecordedGroupAnalysis(f.input);
  const run = f.input.store.getRun(result.analysis_run_id);
  const snapshot = f.input.store.getSnapshot(result.analysis_snapshot_id);
  const modelRuns = f.input.store.listModelRuns(result.analysis_run_id);
  assert.equal(modelRuns.length, f.input.recorded_calls.length);
  assert.deepEqual(modelRuns.map(row => row.request),
    f.input.recorded_calls.map(row => row.request));
  assert.deepEqual(modelRuns.map(row => row.response),
    f.input.recorded_calls.map(row => row.response));
  assert.deepEqual(modelRuns.map(row => row.response.usage),
    f.input.recorded_calls.map(row => row.response.usage));
  assert.deepEqual(snapshot.recorded_group_import.diagnostic_model_run_map,
    result.diagnostic_model_run_map);
  assert.deepEqual(result.diagnostic_model_run_map.map(row => row.diagnostic_id),
    f.input.recorded_calls.map(row => row.diagnostic_id));
  assert.equal(new Set(result.diagnostic_model_run_map.map(row => row.model_run_id)).size,
    f.input.recorded_calls.length);
  assert.equal(snapshot.source_units.length, f.collection.source_units.length);
  assert(!snapshot.source_units.some(row => row.source_unit_id === f.outside.source_unit_id));
  assert.deepEqual(snapshot.source_scope.selected_source_unit_ids,
    f.collection.source_units.map(row => row.source_unit_id));
  assert.equal(snapshot.source_scope.selected_ranges.length, 1);
  assert.equal(snapshot.source_scope.selected_ranges[0].range_key, 'BACKGROUND');
  assert.equal(snapshot.source_scope.selected_ranges[0].scope_role, 'BACKGROUND');
  assert.deepEqual(run.completed_source_unit_ids,
    f.collection.source_units.map(row => row.source_unit_id));
  assert.equal(snapshot.candidates.length, f.collection.source_units.length);
  assert(snapshot.candidates.every(row => row.review_state === 'PROPOSED'
    && row.route_provenance.router === 'BOUNDED_STRUCTURAL_GROUP/V1'));
  assert(snapshot.occurrences.every(row => row.review_state === 'PROPOSED'));
  assert(snapshot.revisions.every(row => row.review_state === 'PROPOSED'));
  assert.equal(snapshot.unresolved_references.length, 1);
  const expectedUnitResults = {};
  for (const [callIndex, call] of f.input.recorded_calls.entries()) {
    for (const [groupIndex, requested] of call.request.groups.entries()) {
      if (requested.extraction_role !== 'OWNED') continue;
      const normalised = normaliseStructuralGroupExtraction({
        section_manifest: call.normalisation_manifest,
        source_units: requested.source_units,
        structural_group_id: requested.structural_group.structural_group_id,
        extraction_profile: DISCLOSURE_PROCESS_PROFILE,
        producer_model_run_id: result.diagnostic_model_run_map[callIndex].model_run_id,
        prior_context: call.group_contexts.find(row => row.structural_group_id
          === requested.structural_group.structural_group_id).prior_context,
        output: call.normalisation_input.group_outputs[groupIndex].output
      });
      Object.assign(expectedUnitResults, normalised.member_results);
    }
  }
  assert.deepEqual(run.unit_results, expectedUnitResults);
  assert.equal(Object.hasOwn(snapshot, 'review_overlays'), false);
  assert.equal(Object.hasOwn(snapshot, 'releases'), false);
  assert.deepEqual({
    calls: f.input.recorded_calls,
    manifest: f.input.section_manifest
  }, before);
});

test('derives candidate identities from the recorded model run without prefix replacement', async () => {
  const f = await fixture();
  const result = importRecordedGroupAnalysis(f.input);
  const snapshot = f.input.store.getSnapshot(result.analysis_snapshot_id);
  const firstCall = f.input.recorded_calls[0];
  const firstGroup = f.manifest.structural_groups[0];
  const modelRunId = result.diagnostic_model_run_map[0].model_run_id;
  const expected = normaliseStructuralGroupExtraction({
    section_manifest: firstCall.normalisation_manifest,
    source_units: firstGroup.members.map(member => f.collection.source_units
      .find(unit => unit.source_unit_id === member.source_unit_id)),
    structural_group_id: firstGroup.structural_group_id,
    extraction_profile: DISCLOSURE_PROCESS_PROFILE,
    producer_model_run_id: modelRunId,
    prior_context: firstCall.group_contexts[0].prior_context,
    output: firstCall.normalisation_input.group_outputs[0].output
  }).member_results[firstGroup.members[0].source_unit_id].candidates[0];
  assert.deepEqual(snapshot.candidates.find(row => row.candidate_id === expected.candidate_id),
    expected);
  assert(!JSON.stringify(snapshot.candidates).includes(firstCall.diagnostic_id));
  assert.deepEqual(importRecordedGroupAnalysis(f.input), result);
  assert.equal(f.input.store.listModelRuns(result.analysis_run_id).length,
    f.input.recorded_calls.length);
  const again = await fixture();
  const repeated = importRecordedGroupAnalysis(again.input);
  assert.deepEqual(again.input.store.getSnapshot(repeated.analysis_snapshot_id), snapshot);
});

test('the imported snapshot reads as a stable chronological account', async () => {
  const f = await fixture();
  const result = importRecordedGroupAnalysis(f.input);
  const reader = createStorylineReadScopeReader({
    analysisStore: {
      getRun: async id => f.input.store.getRun(id),
      getSnapshot: async id => f.input.store.getSnapshot(id)
    },
    reviewStore: { readByStorylineReleaseId: async () => null },
    loadCanonicalSource: async () => ({
      document: structuredClone(f.source.document),
      canonicalBytes: Buffer.from(f.source.canonicalBytes)
    })
  });
  const scope = await reader.read({ analysis_run_id: result.analysis_run_id });
  const account = projectOrdinaryChronologicalAccount(scope);
  const snapshot = f.input.store.getSnapshot(result.analysis_snapshot_id);
  assert.equal(scope.scope_kind, 'ANALYSIS_RUN');
  assert.equal(scope.proposals.length, f.collection.source_units.length);
  assert.equal(account.uncertain_occurrences.length, f.collection.source_units.length);
  for (const proposal of scope.proposals) {
    const candidate = snapshot.candidates.find(row => row.candidate_id === proposal.candidate_id);
    const unit = f.collection.source_units.find(row => row.source_unit_id
      === candidate.source_unit_id);
    const evidence = await reader.readEvidence({ analysis_run_id: result.analysis_run_id },
      proposal.evidence_span_ids[0]);
    assert.equal(evidence.quotation, unit.text);
    assert.equal(evidence.evidence_span_id, verifyQuotation(unit, unit.text).evidence_span_id);
  }
});

test('structural exclusions remain excluded in saved reads and source audit, with exact evidence', async () => {
  const f = await fixture();
  const call = f.input.recorded_calls[0];
  call.normalisation_input.group_outputs[0].output.candidates[0].value.contact_form = 123;
  call.response.output = structuredClone(call.normalisation_input);
  const result = importRecordedGroupAnalysis(f.input);
  const snapshot = f.input.store.getSnapshot(result.analysis_snapshot_id);
  const exclusion = snapshot.candidate_exclusions[0];
  const { assertRecordedCandidateExclusion, candidateExclusionEvidenceSpanIds }
    = require('../lib/storylines/recorded-candidate-exclusion');
  const { assertCandidateSourceAuditSnapshot }
    = require('../lib/storylines/phase1c-candidate-source-audit');
  const reader = createStorylineReadScopeReader({ analysisStore: f.input.store,
    reviewStore: { readByStorylineReleaseId: async () => null },
    loadCanonicalSource: async () => ({ document: f.source.document, canonicalBytes: f.source.canonicalBytes }) });
  const readScope = { analysis_run_id: result.analysis_run_id };
  const view = await reader.read(readScope);
  assert.equal(view.proposals.length, snapshot.candidates.length);
  assert.equal(view.candidate_exclusions.length, 1);
  assert.equal(view.candidate_exclusions[0].candidate_identity_state, 'NOT_MINTED');
  assert.equal(view.candidate_exclusions[0].occurrence_identity_state, 'NOT_MINTED');
  assert.equal(view.candidate_exclusions[0].source_audit_scope, 'NOT_AUDITED');
  assert.equal(view.semantic_coverage.state, 'PARTIAL');
  assert(!view.proposals.some(row => row.value.contact_form === 123));
  assert.doesNotThrow(() => assertCandidateSourceAuditSnapshot(snapshot));
  for (const id of candidateExclusionEvidenceSpanIds(exclusion, snapshot)) {
    const evidence = await reader.readEvidence(readScope, id);
    assert.equal(evidence.evidence_span_id, id);
  }
  const rewrite = (mutate, { rehashRaw = true } = {}) => {
    const changed = structuredClone(snapshot);
    const row = changed.candidate_exclusions[0];
    mutate(row, changed);
    if (rehashRaw) row.raw_candidate_digest = contentId('structural-group-raw-candidate', row.raw_candidate);
    const { candidate_exclusion_id: oldId, ...body } = row;
    row.candidate_exclusion_id = contentId('structural-group-candidate-exclusion', body);
    return { exclusion: row, snapshot: changed };
  };
  for (const mutation of [
    row => { row.raw_candidate.value.contact_form = null; },
    row => { row.raw_candidate.quotation = 'Absent words'; },
    row => { row.primary_evidence.start_byte += 1; },
    row => { row.extraction_profile_version = '1.0.0'; },
    row => { row.producer_model_run_id = 'model-run:missing'; },
    row => { row.validation_error = 'PROCESS_VALUE_INVALID:contact.event'; },
    row => { row.raw_candidate.field_evidence.contact_form.support[0].origin = 'CURRENT_GROUP'; },
    row => { row.raw_candidate.field_evidence.contact_form.support = [
      { origin: 'PRIOR_CONTEXT', evidence_span_ids: ['evidence-span:missing'] }]; },
    row => { row.raw_candidate.field_evidence.contact_form.support[0].citations[0].quotation = 'Absent'; },
    (row, changed) => { changed.recorded_group_import.diagnostic_model_run_map[0].owned_source_unit_ids = []; }
  ]) assert.throws(() => assertRecordedCandidateExclusion(rewrite(mutation)), /STRUCTURAL_CANDIDATE_EXCLUSION_INVALID/);
  assert.throws(() => assertRecordedCandidateExclusion(rewrite(row => {
    row.raw_candidate.value.contact_form = 124;
  }, { rehashRaw: false })), /STRUCTURAL_CANDIDATE_EXCLUSION_INVALID/);
});

test('refuses wrong, missing and duplicate ownership before storing any run', async t => {
  for (const [name, mutate, code] of [
    ['wrong', f => {
      f.input.recorded_calls[0].owned_source_unit_ids[0] = f.outside.source_unit_id;
    }, /RECORDED_GROUP_SOURCE_OUTSIDE_BACKGROUND/],
    ['missing', f => {
      f.input.recorded_calls.pop();
    }, /RECORDED_GROUP_SOURCE_OWNERSHIP_INCOMPLETE/],
    ['duplicate', f => {
      f.input.recorded_calls[1].owned_source_unit_ids.push(
        f.input.recorded_calls[0].owned_source_unit_ids[0]);
    }, /RECORDED_GROUP_SOURCE_OWNERSHIP_DUPLICATE/]
  ]) {
    await t.test(name, async () => {
      const f = await fixture();
      mutate(f);
      assert.throws(() => importRecordedGroupAnalysis(f.input), code);
      assert.deepEqual(f.input.store.listRuns(), []);
    });
  }
});

test('normalisation cannot attach unrecorded values to an original model response', async()=>{
  const f=await fixture();
  f.input.recorded_calls[0].normalisation_input.group_outputs[0].output.candidates[0].value.subject='Injected unsupported value';
  assert.throws(()=>importRecordedGroupAnalysis(f.input),/RECORDED_OUTPUT_MISMATCH/);
  assert.deepEqual(f.input.store.listRuns(),[]);
});

test('uses the decoded document while binding its length and hash to the saved package',async()=>{
  const f=await fixture();
  f.input.source_bundle.package_document={document_id:f.source.document.document_id,
    canonical_sha256:f.source.document.canonical_sha256,canonical_byte_length:f.source.canonicalBytes.length};
  const result=importRecordedGroupAnalysis(f.input);
  const snapshot=f.input.store.getSnapshot(result.analysis_snapshot_id);
  assert.deepEqual(snapshot.documents[0],f.source.document);
  const invalid=await fixture();
  invalid.input.source_document={...invalid.source.document,canonical_sha256:'0'.repeat(64)};
  assert.throws(()=>importRecordedGroupAnalysis(invalid.input),/SOURCE_BUNDLE_INVALID/);
});

test('recorded compact output is expanded only through the lossless shared decoder',async()=>{
  const f=await fixture();
  for(const call of f.input.recorded_calls) {
    call.request.wire_format='shared-evidence/1';
    call.response.output=compactBatchEvidence(call.response.output);
  }
  const result=importRecordedGroupAnalysis(f.input);
  assert.equal(f.input.store.getSnapshot(result.analysis_snapshot_id).candidates.length,f.collection.source_units.length);
  const changed=await fixture();
  changed.input.recorded_calls[0].request.wire_format='shared-evidence/1';
  assert.throws(()=>importRecordedGroupAnalysis(changed.input),/RECORDED_OUTPUT_CONVERSION_INVALID/);
});

test('selected units must stay inside the exact declared Background range',async()=>{
  const f=await fixture();
  f.input.source_bundle=structuredClone(f.input.source_bundle);
  f.input.section_manifest=structuredClone(f.input.section_manifest);
  for(const range of [f.input.source_bundle.ordered_section.ranges[0],f.input.section_manifest.ranges[0]]) {
    range.end_byte=177;
    range.text_sha256=sha256(f.input.canonical_bytes.subarray(range.start_byte,range.end_byte));
  }
  delete f.input.section_manifest.section_manifest_id;
  f.input.section_manifest.section_manifest_id=contentId('ordered-section-manifest',f.input.section_manifest);
  assert.throws(()=>importRecordedGroupAnalysis(f.input),/BACKGROUND_SELECTION_INVALID/);
  assert.deepEqual(f.input.store.listRuns(),[]);
});
