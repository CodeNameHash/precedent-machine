'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');

const { contentId } = require('../lib/storylines/phase0-analysis');
const { buildOrderedSectionManifest }
  = require('../lib/storylines/phase1a-section-context');
const { createCompletedModelRunRecord, createMemoryPhase1AStore }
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
const { createStorylineReadScopeReader }
  = require('../lib/storylines/read-scope');
const { importRecordedGroupAnalysis }
  = require('../lib/storylines/recorded-group-analysis');
const { projectOrdinaryChronologicalAccount }
  = require('../lib/client/ordinary-chronological-account');
const { sha256 } = require('../lib/storylines/utf8-coordinates');
const { appendAutomatedSourceCorrections, createAutomatedDraftRevisionSelections }
  = require('../lib/storylines/automated-source-correction');
const { createBackgroundSourceFixture }
  = require('./helpers/background-section-structure-fixture');

const jsonSha = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');

function selectionProfile(source, projector) {
  const body = {
    schema: STRUCTURAL_RANGE_SELECTION_PROFILE_VERSION,
    profile_id: 'automated-source-correction-test',
    version: '1.0.0',
    document_id: source.document.document_id,
    ranges: [{
      range_key: 'BACKGROUND', scope_role: 'BACKGROUND', start_byte: 99, end_byte: 292,
      text_sha256: sha256(source.canonicalBytes.subarray(99, 292)),
      start_boundary: projector.rangeBoundaryAt(99),
      end_boundary: projector.rangeBoundaryAt(292)
    }],
    exclusions: []
  };
  return { ...body, profile_digest: contentId('structural-range-selection-profile', body) };
}

function context(manifest, index) {
  return {
    schema: 'storylines-validated-prior-context/1.0.0',
    section_manifest_id: manifest.section_manifest_id,
    completed_structural_groups: manifest.structural_groups.slice(0, index).map(group => ({
      structural_group_id: group.structural_group_id,
      execution_state: 'COMPLETED', semantic_coverage: 'COMPLETE'
    })),
    source_units: [], candidates: [], prior_source_evidence: []
  };
}

function rawCandidate(unit, ref, relativeTime) {
  const value = { contact_date: null, relative_time: relativeTime,
    actors: ['Metsera', 'Party 3'], contact_form: null,
    subject: 'Potential transaction discussions', conditions: [],
    related_event_references: [] };
  const support = { support: [{ origin: 'CURRENT_UNIT',
    citations: [{ source_unit_id: unit.source_unit_id, quotation: unit.text }] }] };
  return { candidate_ref: ref, source_unit_id: unit.source_unit_id,
    concept_id: 'contact.event', value, quotation: unit.text,
    field_evidence: Object.fromEntries(Object.keys(value).map(field =>
      [field, structuredClone(support)])) };
}

function groupOutput(group, units, index) {
  const unit = units.find(row => row.source_unit_id === group.members[0].source_unit_id);
  return { candidates: [rawCandidate(unit, `candidate-${index}`,
    index === 0 ? 'From May 16, 2025 through August 17, 2025' : `Later period ${index}`)],
  unresolved_references: [], member_coverage: group.members.map(member => ({
    source_unit_id: member.source_unit_id, state: 'COMPLETE', concept_ids: ['contact.event']
  })) };
}

async function fixture(status = 'CHECKED_CHANGE', targetCount = 1, withReference = false) {
  const source = await createBackgroundSourceFixture();
  const projector = createStructuralRangeProjector({ document: source.document,
    canonicalBytes: source.canonicalBytes, rawBytes: source.rawBytes });
  const collection = buildOrderedStructuralRangeCollection({ document: source.document,
    canonicalBytes: source.canonicalBytes, rawBytes: source.rawBytes,
    selectionProfile: selectionProfile(source, projector),
    collectionVersion: STRUCTURAL_RANGE_COLLECTION_VERSION_V2 });
  const admission = { documents: [source.document], sourceUnits: collection.source_units,
    sourceGaps: [], documentBytes: new Map([[source.document.document_id,
      source.canonicalBytes]]) };
  const manifest = buildOrderedSectionManifest({ admission,
    admissionSetId: source.admissionSetId, orderedSection: collection.ordered_section });
  const outputs = manifest.structural_groups.map((group, index) =>
    groupOutput(group, collection.source_units, index));
  if (withReference) {
    const owner = outputs[0].candidates[0];
    const unit = collection.source_units.find(row => row.source_unit_id === owner.source_unit_id);
    const target = rawCandidate(unit, 'referenced-candidate', 'Earlier');
    target.quotation = 'initial approach';
    owner.value.related_event_references = [{ kind: 'GROUP_CANDIDATE',
      candidate_ref: target.candidate_ref, concept_id: target.concept_id }];
    owner.field_evidence.related_event_references.support[0].citations.push({
      source_unit_id: unit.source_unit_id, quotation: target.quotation });
    outputs[0].candidates.push(target);
  }
  const callManifestBody = {
    collection_version: manifest.collection_version, document_id: manifest.document_id,
    source_unit_ids: manifest.units.map(row => row.source_unit_id), units: manifest.units,
    structural_groups: manifest.structural_groups, unit_provenance: manifest.unit_provenance
  };
  const callManifest = { section_manifest_id: contentId('ordered-section-manifest',
    callManifestBody), ...callManifestBody };
  const normalisationInput = { group_outputs: manifest.structural_groups.map((group, index) => ({
    structural_group_id: group.structural_group_id, output: outputs[index]
  })) };
  const request = { purpose: 'isolated-chronological-batch-extraction',
    instructions: 'Synthetic grouped extraction.', extraction_profile: DISCLOSURE_PROCESS_PROFILE,
    group_output_contract: { version: 'test' }, groups: manifest.structural_groups.map(group => ({
      structural_group: group,
      source_units: group.members.map(member => collection.source_units.find(unit =>
        unit.source_unit_id === member.source_unit_id)),
      available_earlier_source_evidence: [], extraction_role: 'OWNED'
    })) };
  const store = createMemoryPhase1AStore();
  const imported = importRecordedGroupAnalysis({ store,
    idempotency_key: 'automated-source-correction-test',
    extraction_profile: DISCLOSURE_PROCESS_PROFILE,
    source_document: source.document,
    source_bundle: { bundle_id: contentId('local-source-bundle', { test: 'correction' }),
      transaction_id: source.transactionId, admission_set_id: source.admissionSetId,
      package_document: source.document, source_units: collection.source_units,
      source_gaps: [], ordered_section: collection.ordered_section },
    canonical_bytes: source.canonicalBytes, section_manifest: manifest,
    recorded_calls: [{ diagnostic_id: `diagnostic-output:${'d'.repeat(64)}`,
      request, response: { provider: 'recorded-test', model: 'grouped-model',
        parameters: {}, output: normalisationInput,
        usage: { input_tokens: 100, output_tokens: 20, cost_usd: 0 } },
      normalisation_manifest: callManifest, normalisation_input: normalisationInput,
      owned_source_unit_ids: collection.source_units.map(row => row.source_unit_id),
      group_contexts: manifest.structural_groups.map((group, index) => ({
        structural_group_id: group.structural_group_id, prior_context: context(callManifest, index)
      })), started_at_ms: 1000, completed_at_ms: 1100 }] });
  const base = store.getSnapshot(imported.analysis_snapshot_id);
  const candidates = manifest.structural_groups.slice(0, targetCount).map(group =>
    base.candidates.find(row => row.route_provenance.structural_group_id
      === group.structural_group_id && row.value.relative_time !== 'Earlier'));
  const baseRevisions = candidates.map(candidate =>
    base.revisions.find(row => row.candidate_id === candidate.candidate_id));
  const targets = manifest.structural_groups.slice(0, targetCount).map((group, index) => ({
    structural_group_id: group.structural_group_id,
    candidate_ref: `candidate-${index}`, field: 'relative_time'
  }));
  const originalOutput = {
    group_outputs: normalisationInput.group_outputs.slice(0, targetCount)
  };
  const sourceRequest = {
    purpose: request.purpose, groups: request.groups.slice(0, targetCount)
  };
  const repairRequest = { purpose: 'targeted-source-meaning-repair',
    instructions: 'Recorded targeted source repair.', original_sha256: jsonSha(originalOutput),
    original_output: originalOutput, source_request: sourceRequest,
    allowed_targets: targets, review_issues: ['Check the disclosed start date.'],
    fact_acceptance: false, human: { state: 'NOT_REVIEWED' } };
  const operations = targets.map((target, index) => {
    const expected = outputs[index].candidates[0].value.relative_time;
    const replacement = status === 'CHECKED_CHANGE'
      ? `Through August ${17 + index}, 2025` : status === 'NO_CHANGE' ? expected : null;
    return { ...target, status, expected_value: expected,
      replacement_value: replacement, source_unit_ids: [candidates[index].source_unit_id],
      reason: status === 'UNRESOLVED'
        ? 'The supplied source does not resolve the start date.'
        : 'The exact source supports this recorded result.' };
  });
  const repairOutput = { operations };
  const expanded = structuredClone(originalOutput);
  if (status === 'CHECKED_CHANGE') operations.forEach((operation, index) => {
    expanded.group_outputs[index].output.candidates[0].value.relative_time
      = operation.replacement_value;
  });
  const repairResult = { expanded,
    audit: { schema: 'targeted-source-repair-audit/1',
      original_sha256: jsonSha(originalOutput), source_request_sha256: jsonSha(sourceRequest),
      allowed_targets: targets, review_issues: repairRequest.review_issues,
      operations }, fact_acceptance: false, human: { state: 'NOT_REVIEWED' } };
  const repairModelRun = createCompletedModelRunRecord({
    analysis_run_id: imported.analysis_run_id, purpose: repairRequest.purpose,
    request: repairRequest, response: { provider: 'recorded-test', model: 'repair-model',
      parameters: {}, output: repairOutput,
      usage: { input_tokens: 30, output_tokens: 10, cost_usd: 0 } },
    prompt_template_digest: contentId('repair-prompt', repairRequest.instructions),
    extraction_profile_version: DISCLOSURE_PROCESS_PROFILE.version,
    source_unit_digest: contentId('repair-source',
      operations.flatMap(row => row.source_unit_ids)),
    started_at_ms: 1200, completed_at_ms: 1250 });
  const originalModelRunId = imported.diagnostic_model_run_map[0].model_run_id;
  const appendInput = { base_snapshot: base, current_snapshot: base,
    repair_model_run: repairModelRun, repair_result: repairResult,
    normalisation_groups: targets.map((target, index) => ({
      structural_group_id: target.structural_group_id,
      normalisation_manifest: callManifest, source_units: request.groups[index].source_units,
      prior_context: context(callManifest, index), original_model_run_id: originalModelRunId })),
    target_bindings: targets.map((target, index) => ({ ...target,
      candidate_id: candidates[index].candidate_id,
      selected_revision_id: baseRevisions[index].revision_id })) };
  return { source, store, imported, base, candidate: candidates[0],
    baseRevision: baseRevisions[0], candidates, baseRevisions, appendInput,
    repairModelRun, operation: operations[0], operations };
}

async function readCorrected(f, appended) {
  f.store.putModelRun(f.repairModelRun);
  f.store.putSnapshot(appended.snapshot);
  f.store.updateRun(f.imported.analysis_run_id, 'ready', {
    analysis_snapshot_id: appended.snapshot.analysis_snapshot_id
  });
  const reader = createStorylineReadScopeReader({ analysisStore: {
    getRun: async id => f.store.getRun(id), getSnapshot: async id => f.store.getSnapshot(id),
    listModelRuns: async id => f.store.listModelRuns(id)
  }, reviewStore: { readByStorylineReleaseId: async () => null },
  loadCanonicalSource: async () => ({ document: structuredClone(f.source.document),
    canonicalBytes: Buffer.from(f.source.canonicalBytes) }) });
  return { reader, scope: await reader.read({ analysis_run_id: f.imported.analysis_run_id }) };
}

test('records a checked repair as a proposed successor and requires explicit selection', async () => {
  const f = await fixture();
  const before = structuredClone(f.base);
  const appended = appendAutomatedSourceCorrections(f.appendInput);
  assert.deepEqual(f.base, before);
  assert.equal(appended.corrections.length, 1);
  assert.equal(appended.corrections[0].status, 'CHECKED_CHANGE');
  assert.equal(appended.snapshot.candidates.find(row =>
    row.candidate_id === f.candidate.candidate_id).value.relative_time,
  f.operation.expected_value);
  const successor = appended.snapshot.revisions.find(row =>
    row.automated_source_correction_id === appended.corrections[0].automated_source_correction_id);
  assert(successor);
  assert.equal(successor.prior_revision_id, f.baseRevision.revision_id);
  assert.equal(successor.proposed_value.relative_time, f.operation.replacement_value);
  assert.equal(successor.producer_model_run_id, f.repairModelRun.model_run_id);
  assert.equal(successor.review_state, 'PROPOSED');
  assert.equal(appended.snapshot.model_runs.at(-1).model_run_id, f.repairModelRun.model_run_id);
  const { reader, scope } = await readCorrected(f, appended);
  const defaultAccount = projectOrdinaryChronologicalAccount(scope);
  const defaultRecord = defaultAccount.uncertain_occurrences[0].records[0];
  assert.equal(defaultRecord.selected_revision_id, f.baseRevision.revision_id);
  assert.equal(defaultRecord.value.relative_time, f.operation.expected_value);
  assert.deepEqual(defaultRecord.evidence_span_ids,
    [f.candidate.evidence.evidence_span_id,
      ...(f.candidate.supporting_evidence || []).map(row => row.evidence_span_id)].sort());
  const selections = createAutomatedDraftRevisionSelections({ base_snapshot: f.base,
    current_snapshot: appended.snapshot, selections: [{ candidate_id: f.candidate.candidate_id,
      prior_revision_id: f.baseRevision.revision_id,
      selected_revision_id: successor.revision_id,
      automated_source_correction_id: appended.corrections[0].automated_source_correction_id }] });
  const selectedAccount = projectOrdinaryChronologicalAccount(scope,
    { automated_source_correction_selections: selections });
  const selectedRecord = selectedAccount.uncertain_occurrences[0].records[0];
  assert.equal(selectedRecord.record_id, defaultRecord.record_id);
  assert.equal(selectedRecord.occurrence_id, defaultRecord.occurrence_id);
  assert.equal(selectedRecord.selected_revision_id, successor.revision_id);
  assert.equal(selectedRecord.value.relative_time, f.operation.replacement_value);
  assert.equal(selectedAccount.uncertain_occurrences[0].timing.label,
    f.operation.replacement_value);
  assert(selectedRecord.evidence_span_ids.length >= defaultRecord.evidence_span_ids.length);
  const correctionEvidence = appended.corrections[0].evidence[0];
  assert.equal((await reader.readEvidence({ analysis_run_id: f.imported.analysis_run_id },
    correctionEvidence.evidence_span_id)).quotation, correctionEvidence.quotation);
});

test('records no-change and unresolved checks without successors or selections', async () => {
  for (const status of ['NO_CHANGE', 'UNRESOLVED']) {
    const f = await fixture(status);
    const appended = appendAutomatedSourceCorrections(f.appendInput);
    assert.equal(appended.corrections[0].status, status);
    assert.equal(appended.snapshot.revisions.length, f.base.revisions.length);
    assert.throws(() => createAutomatedDraftRevisionSelections({ base_snapshot: f.base,
      current_snapshot: appended.snapshot, selections: [{ candidate_id: f.candidate.candidate_id,
        prior_revision_id: f.baseRevision.revision_id,
        selected_revision_id: f.baseRevision.revision_id,
        automated_source_correction_id: appended.corrections[0].automated_source_correction_id }] }),
    /AUTOMATED_SOURCE_CORRECTION_SELECTION_INVALID/);
  }
});

test('one recorded repair call keeps two target candidates separate', async () => {
  const f = await fixture('CHECKED_CHANGE', 2);
  const appended = appendAutomatedSourceCorrections(f.appendInput);
  assert.equal(appended.corrections.length, 2);
  assert.equal(appended.successors.length, 2);
  assert.equal(new Set(appended.corrections.map(row => row.candidate_id)).size, 2);
  const requests = appended.successors.map((revision, index) => ({
    candidate_id: f.candidates[index].candidate_id,
    prior_revision_id: f.baseRevisions[index].revision_id,
    selected_revision_id: revision.revision_id,
    automated_source_correction_id: appended.corrections[index].automated_source_correction_id
  }));
  const selections = createAutomatedDraftRevisionSelections({ base_snapshot: f.base,
    current_snapshot: appended.snapshot, selections: requests });
  assert.equal(selections.length, 2);
  assert.deepEqual(selections.map(row => row.candidate_id),
    f.candidates.map(row => row.candidate_id));
});

test('rejects changed recorded output, stale parents, branches and source or group drift', async t => {
  const cases = [
    ['recorded output', f => { f.appendInput.repair_model_run.response.output.operations[0].reason = 'Other'; }],
    ['old value', f => { f.appendInput.repair_result.audit.operations[0].expected_value = 'Other'; }],
    ['source', f => { f.appendInput.repair_result.audit.operations[0].source_unit_ids = ['source-unit:outside']; }],
    ['candidate', f => { f.appendInput.target_bindings[0].candidate_id = `candidate:${'f'.repeat(64)}`; }],
    ['parent', f => { f.appendInput.target_bindings[0].selected_revision_id = `revision:${'e'.repeat(64)}`; }],
    ['group', f => { f.appendInput.normalisation_groups[0].normalisation_manifest.structural_groups[0]
      .group_kind = 'TABLE_ROW'; }],
    ['branch', f => {
      const body = { ...f.baseRevision, revision_id: undefined,
        prior_revision_id: f.baseRevision.revision_id, proposed_value: {
          ...f.baseRevision.proposed_value, subject: 'Competing branch' } };
      delete body.revision_id;
      f.appendInput.current_snapshot.revisions.push({ revision_id: contentId('revision', body), ...body });
      const { analysis_snapshot_id: omitted, ...snapshotBody } = f.appendInput.current_snapshot;
      f.appendInput.current_snapshot.analysis_snapshot_id = contentId('analysis-snapshot', snapshotBody);
    }]
  ];
  for (const [name, mutate] of cases) await t.test(name, async () => {
    const f = await fixture();
    mutate(f);
    assert.throws(() => appendAutomatedSourceCorrections(f.appendInput),
      /AUTOMATED_SOURCE_CORRECTION_/);
  });
});

test('rejects stale or implicit draft selections', async () => {
  const f = await fixture();
  const appended = appendAutomatedSourceCorrections(f.appendInput);
  const successor = appended.snapshot.revisions.find(row =>
    row.automated_source_correction_id === appended.corrections[0].automated_source_correction_id);
  const requested = { candidate_id: f.candidate.candidate_id,
    prior_revision_id: f.baseRevision.revision_id, selected_revision_id: successor.revision_id,
    automated_source_correction_id: appended.corrections[0].automated_source_correction_id };
  const selections = createAutomatedDraftRevisionSelections({ base_snapshot: f.base,
    current_snapshot: appended.snapshot, selections: [requested] });
  const { scope } = await readCorrected(f, appended);
  const stale = structuredClone(selections);
  stale[0].current_analysis_snapshot_id = `analysis-snapshot:${'f'.repeat(64)}`;
  delete stale[0].automated_draft_revision_selection_id;
  const { automated_draft_revision_selection_id: omitted, ...body } = stale[0];
  stale[0].automated_draft_revision_selection_id
    = contentId('automated-draft-revision-selection', body);
  assert.throws(() => projectOrdinaryChronologicalAccount(scope,
    { automated_source_correction_selections: stale }),
  /ORDINARY_CHRONOLOGICAL_ACCOUNT_INPUT_INVALID/);
  const withoutSelection = projectOrdinaryChronologicalAccount(scope);
  assert.equal(withoutSelection.uncertain_occurrences[0].records[0].selected_revision_id,
    f.baseRevision.revision_id);
});

function replaceRepairRequest(f, request) {
  rebuildRepairRun(f, request, f.appendInput.repair_model_run.response.output);
  f.appendInput.repair_result.audit.source_request_sha256 = jsonSha(request.source_request);
}

function rebuildRepairRun(f, request, output) {
  const old = f.appendInput.repair_model_run;
  delete request.request_digest;
  f.appendInput.repair_model_run = createCompletedModelRunRecord({ ...old, request,
    response: { ...old.response, output } });
  f.repairModelRun = f.appendInput.repair_model_run;
}

async function multiFieldFixture(secondStatus = 'CHECKED_CHANGE', withReference = false) {
  const f = await fixture('CHECKED_CHANGE', 1, withReference);
  const request = structuredClone(f.repairModelRun.request);
  const target = { ...request.allowed_targets[0], field: 'conditions' };
  const operation = { ...f.operation, ...target, status: secondStatus,
    expected_value: [], replacement_value: secondStatus === 'CHECKED_CHANGE'
      ? ['Subject to the disclosed condition.'] : secondStatus === 'NO_CHANGE' ? [] : null };
  request.allowed_targets.push(target);
  f.operations = [...f.operations, operation];
  const result = f.appendInput.repair_result;
  result.audit.allowed_targets = structuredClone(request.allowed_targets);
  result.audit.operations = structuredClone(f.operations);
  if (secondStatus === 'CHECKED_CHANGE') {
    result.expanded.group_outputs[0].output.candidates[0].value.conditions
      = structuredClone(operation.replacement_value);
  }
  f.appendInput.target_bindings.push({ ...f.appendInput.target_bindings[0], ...target });
  rebuildRepairRun(f, request, { operations: f.operations });
  return f;
}

function rehash(value, key, kind) {
  delete value[key];
  value[key] = contentId(kind, value);
}

test('one recorded two-field repair creates one explicitly selected successor', async () => {
  const f = await multiFieldFixture();
  const before = structuredClone(f.base);
  const appended = appendAutomatedSourceCorrections(f.appendInput);
  assert.deepEqual(f.base, before);
  assert.equal(appended.corrections.length, 2);
  assert.equal(appended.successors.length, 1);
  const revision = appended.successors[0];
  const provenance = revision.automated_source_correction_provenance;
  assert.equal(provenance.schema, 'storylines-automated-source-correction-provenance/2.0.0');
  assert.deepEqual(provenance.fields, ['conditions', 'relative_time']);
  assert.deepEqual(new Set(provenance.automated_source_correction_ids),
    new Set(appended.corrections.map(row => row.automated_source_correction_id)));
  assert.equal(revision.automated_source_correction_id, provenance.automated_source_correction_ids[0]);
  assert.deepEqual(revision.proposed_value, { ...f.candidate.value,
    relative_time: f.operations[0].replacement_value, conditions: f.operations[1].replacement_value });
  const { scope } = await readCorrected(f, appended);
  const original = projectOrdinaryChronologicalAccount(scope).uncertain_occurrences[0].records[0];
  assert.equal(original.selected_revision_id, f.baseRevision.revision_id);
  assert.deepEqual(original.value, f.candidate.value);
  const selections = createAutomatedDraftRevisionSelections({ base_snapshot: f.base,
    current_snapshot: appended.snapshot, selections: [{ candidate_id: f.candidate.candidate_id,
      prior_revision_id: f.baseRevision.revision_id, selected_revision_id: revision.revision_id,
      automated_source_correction_id: revision.automated_source_correction_id }] });
  const selected = projectOrdinaryChronologicalAccount(scope,
    { automated_source_correction_selections: selections }).uncertain_occurrences[0].records[0];
  assert.deepEqual(selected.value, revision.proposed_value);
  assert.equal(selected.record_id, original.record_id);
  assert.equal(selected.occurrence_id, original.occurrence_id);
  assert.equal(selected.selected_revision_id, revision.revision_id);
  assert.equal(provenance.human_review_state, 'NOT_REVIEWED');
  assert(appended.corrections.every(row => row.fact_acceptance === false));
});

test('same-candidate bindings require the same explicit parent and repaired candidate', async () => {
  const f = await multiFieldFixture();
  f.appendInput.target_bindings[1].selected_revision_id = `revision:${'f'.repeat(64)}`;
  assert.throws(() => appendAutomatedSourceCorrections(f.appendInput), /CANDIDATE_BINDING_INVALID/);
  const g = await multiFieldFixture();
  g.appendInput.repair_result.expanded.group_outputs[0].output.candidates[0].value.conditions = [];
  assert.throws(() => appendAutomatedSourceCorrections(g.appendInput), /RECORDED_OUTPUT_INVALID/);
});

test('a second unchanged or unresolved field remains an audit record, not another successor', async () => {
  for (const status of ['NO_CHANGE', 'UNRESOLVED']) {
    const f = await multiFieldFixture(status);
    const appended = appendAutomatedSourceCorrections(f.appendInput);
    assert.equal(appended.corrections.length, 2);
    assert.equal(appended.successors.length, 1);
    assert.deepEqual(appended.successors[0].proposed_value.conditions, []);
    assert.equal(appended.successors[0].automated_source_correction_provenance.schema,
      'storylines-automated-source-correction-provenance/1.0.0');
    await readCorrected(f, appended);
  }
});

async function sequentialFixture() {
  const f = await multiFieldFixture();
  const first = appendAutomatedSourceCorrections(f.appendInput);
  const firstRun = f.repairModelRun;
  const request = structuredClone(firstRun.request);
  const target = { ...request.allowed_targets[0], field: 'subject' };
  const raw = request.original_output.group_outputs[0].output.candidates[0];
  const operation = { ...f.operation, ...target, expected_value: raw.value.subject,
    replacement_value: 'Disclosed transaction discussions.' };
  request.allowed_targets = [target];
  const result = f.appendInput.repair_result;
  result.audit.allowed_targets = [target];
  result.audit.operations = [operation];
  result.expanded = structuredClone(request.original_output);
  result.expanded.group_outputs[0].output.candidates[0].value.subject = operation.replacement_value;
  f.appendInput.current_snapshot = first.snapshot;
  f.appendInput.recorded_model_runs = [firstRun];
  f.appendInput.target_bindings = [{ ...f.appendInput.target_bindings[0], ...target,
    selected_revision_id: first.successors[0].revision_id }];
  rebuildRepairRun(f, request, { operations: [operation] });
  return { f, first, firstRun, operation };
}

test('sequential repair preserves two earlier fields and requires explicit complete-chain selection', async () => {
  const { f, first, firstRun, operation } = await sequentialFixture();
  const before = structuredClone(first.snapshot);
  const second = appendAutomatedSourceCorrections(f.appendInput);
  assert.deepEqual(first.snapshot, before);
  assert.equal(second.successors.length, 1);
  const revision = second.successors[0];
  assert.equal(revision.prior_revision_id, first.successors[0].revision_id);
  assert.deepEqual(revision.proposed_value, {
    ...first.successors[0].proposed_value, subject: operation.replacement_value });
  assert(first.successors[0].evidence_span_ids.every(id => revision.evidence_span_ids.includes(id)));
  f.store.putModelRun(firstRun);
  const { scope } = await readCorrected(f, second);
  const plain = projectOrdinaryChronologicalAccount(scope).uncertain_occurrences[0].records[0];
  assert.equal(plain.selected_revision_id, f.baseRevision.revision_id);
  assert.deepEqual(plain.value, f.candidate.value);
  const request = { candidate_id: f.candidate.candidate_id,
    prior_revision_id: revision.prior_revision_id, selected_revision_id: revision.revision_id,
    automated_source_correction_id: revision.automated_source_correction_id };
  const selections = createAutomatedDraftRevisionSelections({ base_snapshot: f.base,
    current_snapshot: second.snapshot, selections: [request] });
  const selected = projectOrdinaryChronologicalAccount(scope,
    { automated_source_correction_selections: selections }).uncertain_occurrences[0].records[0];
  assert.deepEqual(selected.value, revision.proposed_value);
  assert.equal(selected.record_id, plain.record_id);
  assert.equal(selected.occurrence_id, plain.occurrence_id);
  assert.throws(() => createAutomatedDraftRevisionSelections({ base_snapshot: f.base,
    current_snapshot: second.snapshot, selections: [{ ...request,
      prior_revision_id: f.baseRevision.revision_id }] }), /SELECTION_INVALID/);
});

test('sequential append refuses a wrong parent or missing recorded prior call', async () => {
  const { f } = await sequentialFixture();
  const parent = f.appendInput.target_bindings[0].selected_revision_id;
  f.appendInput.target_bindings[0].selected_revision_id = f.baseRevision.revision_id;
  assert.throws(() => appendAutomatedSourceCorrections(f.appendInput), /CANDIDATE_BINDING_INVALID/);
  f.appendInput.target_bindings[0].selected_revision_id = parent;
  delete f.appendInput.recorded_model_runs;
  assert.throws(() => appendAutomatedSourceCorrections(f.appendInput), /MODEL_RUN_INVALID/);
  f.appendInput.recorded_model_runs = [];
  assert.throws(() => appendAutomatedSourceCorrections(f.appendInput), /MODEL_RUN_INVALID/);
});

test('sequential append refuses a previously changed field from a stale original request', async () => {
  const f = await multiFieldFixture();
  const first = appendAutomatedSourceCorrections(f.appendInput);
  const firstRun = f.repairModelRun;
  const request = structuredClone(firstRun.request);
  request.instructions += ' A separately recorded retry.';
  f.appendInput.current_snapshot = first.snapshot;
  f.appendInput.recorded_model_runs = [firstRun];
  f.appendInput.target_bindings.forEach(row => { row.selected_revision_id = first.successors[0].revision_id; });
  rebuildRepairRun(f, request, firstRun.response.output);
  assert.throws(() => appendAutomatedSourceCorrections(f.appendInput), /CURRENT_FIELD_MISMATCH/);
});

test('sequential append refuses a rehashed prior repair with one recorded operation removed', async () => {
  const { f, first } = await sequentialFixture();
  const snapshot = f.appendInput.current_snapshot;
  const kept = snapshot.automated_source_corrections[0];
  snapshot.automated_source_corrections = [kept];
  const prior = snapshot.revisions.find(row => row.revision_id === first.successors[0].revision_id);
  prior.proposed_value = { ...f.candidate.value, [kept.field]: kept.replacement_value };
  prior.automated_source_correction_id = kept.automated_source_correction_id;
  prior.automated_source_correction_provenance = {
    schema: 'storylines-automated-source-correction-provenance/1.0.0',
    automated_source_correction_id: kept.automated_source_correction_id,
    base_analysis_snapshot_id: kept.base_analysis_snapshot_id,
    parent_analysis_snapshot_id: kept.parent_analysis_snapshot_id,
    field: kept.field, evidence: kept.evidence, human_review_state: 'NOT_REVIEWED' };
  rehash(prior, 'revision_id', 'revision');
  rehash(snapshot, 'analysis_snapshot_id', 'analysis-snapshot');
  f.appendInput.target_bindings[0].selected_revision_id = prior.revision_id;
  assert.throws(() => appendAutomatedSourceCorrections(f.appendInput), /RECORDED_OUTPUT_MISMATCH/);
});

test('two repaired fields retain the proven original intra-group reference identity', async () => {
  const f = await multiFieldFixture('CHECKED_CHANGE', true);
  const originalReference = f.candidate.value.related_event_references[0];
  const appended = appendAutomatedSourceCorrections(f.appendInput);
  assert.equal(appended.successors.length, 1);
  const revision = appended.successors[0];
  assert.deepEqual(revision.proposed_value.related_event_references, [originalReference]);
  assert(f.base.candidates.some(row => row.candidate_id === originalReference.candidate_id));
  assert(appended.corrections.every(row => row.repaired_candidate_id !== f.candidate.candidate_id));
  await readCorrected(f, appended);
});

test('reference rebinding refuses an actual recorded reference-field change', async () => {
  const f = await fixture('CHECKED_CHANGE', 1, true);
  const request = structuredClone(f.repairModelRun.request);
  const target = { ...request.allowed_targets[0], field: 'related_event_references' };
  const expected = request.original_output.group_outputs[0].output.candidates[0]
    .value.related_event_references;
  const operation = { ...f.operation, ...target, expected_value: expected, replacement_value: [] };
  request.allowed_targets = [target];
  const result = f.appendInput.repair_result;
  result.audit.allowed_targets = [target];
  result.audit.operations = [operation];
  result.expanded = structuredClone(request.original_output);
  result.expanded.group_outputs[0].output.candidates[0].value.related_event_references = [];
  f.appendInput.target_bindings = [{ ...f.appendInput.target_bindings[0], ...target }];
  rebuildRepairRun(f, request, { operations: [operation] });
  assert.throws(() => appendAutomatedSourceCorrections(f.appendInput), /NORMALISATION_DRIFT/);
});

test('reference rebinding refuses an original target absent from the selected snapshot', async () => {
  const f = await multiFieldFixture('CHECKED_CHANGE', true);
  const targetId = f.candidate.value.related_event_references[0].candidate_id;
  f.base.candidates = f.base.candidates.filter(row => row.candidate_id !== targetId);
  f.base.revisions = f.base.revisions.filter(row => row.candidate_id !== targetId);
  rehash(f.base, 'analysis_snapshot_id', 'analysis-snapshot');
  assert.throws(() => appendAutomatedSourceCorrections(f.appendInput), /CANDIDATE_BINDING_INVALID/);
});

test('replay rejects one missing operation even after downgrading and rehashing the successor', async () => {
  const f = await multiFieldFixture();
  const appended = appendAutomatedSourceCorrections(f.appendInput);
  const snapshot = appended.snapshot;
  const kept = snapshot.automated_source_corrections[0];
  snapshot.automated_source_corrections = [kept];
  const revision = snapshot.revisions.find(row => row.prior_revision_id === f.baseRevision.revision_id);
  revision.proposed_value = { ...f.candidate.value, [kept.field]: kept.replacement_value };
  revision.automated_source_correction_id = kept.automated_source_correction_id;
  revision.automated_source_correction_provenance = {
    schema: 'storylines-automated-source-correction-provenance/1.0.0',
    automated_source_correction_id: kept.automated_source_correction_id,
    base_analysis_snapshot_id: kept.base_analysis_snapshot_id,
    parent_analysis_snapshot_id: kept.parent_analysis_snapshot_id,
    field: kept.field, evidence: kept.evidence, human_review_state: 'NOT_REVIEWED' };
  rehash(revision, 'revision_id', 'revision');
  rehash(snapshot, 'analysis_snapshot_id', 'analysis-snapshot');
  await assert.rejects(() => readCorrected(f, appended), /RECORDED_OUTPUT_MISMATCH/);
});

test('replay rejects one tampered field even if all operation and revision IDs are rehashed', async () => {
  const f = await multiFieldFixture();
  const appended = appendAutomatedSourceCorrections(f.appendInput);
  const snapshot = appended.snapshot;
  const revision = snapshot.revisions.find(row => row.prior_revision_id === f.baseRevision.revision_id);
  const correction = snapshot.automated_source_corrections.find(row => row.field === 'conditions');
  const oldId = correction.automated_source_correction_id;
  correction.replacement_value = ['A condition not returned by this recorded call.'];
  rehash(correction, 'automated_source_correction_id', 'automated-source-correction');
  const provenance = revision.automated_source_correction_provenance;
  provenance.automated_source_correction_ids = provenance.automated_source_correction_ids.map(id =>
    id === oldId ? correction.automated_source_correction_id : id);
  provenance.automated_source_correction_id = provenance.automated_source_correction_ids[0];
  revision.automated_source_correction_id = provenance.automated_source_correction_id;
  revision.proposed_value.conditions = correction.replacement_value;
  rehash(revision, 'revision_id', 'revision');
  rehash(snapshot, 'analysis_snapshot_id', 'analysis-snapshot');
  await assert.rejects(() => readCorrected(f, appended), /RECORDED_OUTPUT_MISMATCH/);
});

test('rejects model-visible source substitution despite valid model and audit hashes', async () => {
  const f = await fixture();
  const request = structuredClone(f.appendInput.repair_model_run.request);
  request.source_request.groups[0].source_units[0].text = 'Fabricated source visible to the model.';
  replaceRepairRequest(f, request);
  assert.throws(() => appendAutomatedSourceCorrections(f.appendInput), /REQUEST_SOURCE_MISMATCH/);
});

test('preserves recorded optional repair metadata without allowing arbitrary fields', async () => {
  const f = await fixture();
  const request = structuredClone(f.appendInput.repair_model_run.request);
  request.window_id = 'source-8-13';
  request.original_result_sha256 = 'a'.repeat(64);
  replaceRepairRequest(f, request);
  const result = appendAutomatedSourceCorrections(f.appendInput);
  assert.equal(result.repair_model_run.request.window_id, 'source-8-13');
  assert.equal(result.repair_model_run.request.original_result_sha256, 'a'.repeat(64));
  for (const metadata of [{ window_id: '' }, { original_result_sha256: 'invalid' }, { extra: true }]) {
    const g = await fixture();
    replaceRepairRequest(g, { ...g.appendInput.repair_model_run.request, ...metadata });
    assert.throws(() => appendAutomatedSourceCorrections(g.appendInput), /RECORDED_OUTPUT_INVALID/);
  }
});

test('replay rejects a rehashed successor that differs from the saved model operation', async () => {
  const f = await fixture();
  const appended = appendAutomatedSourceCorrections(f.appendInput);
  const correction = appended.snapshot.automated_source_corrections[0];
  const revision = appended.snapshot.revisions.find(row =>
    row.automated_source_correction_id === correction.automated_source_correction_id);
  correction.replacement_value = 'A replacement the recorded model never returned.';
  delete correction.automated_source_correction_id;
  correction.automated_source_correction_id = contentId('automated-source-correction', correction);
  revision.automated_source_correction_id = correction.automated_source_correction_id;
  revision.automated_source_correction_provenance.automated_source_correction_id
    = correction.automated_source_correction_id;
  revision.proposed_value[correction.field] = correction.replacement_value;
  delete revision.revision_id;
  revision.revision_id = contentId('revision', revision);
  delete appended.snapshot.analysis_snapshot_id;
  appended.snapshot.analysis_snapshot_id = contentId('analysis-snapshot', appended.snapshot);
  await assert.rejects(() => readCorrected(f, appended), /RECORDED_OUTPUT_MISMATCH/);
});

test('replay requires the actual saved repair run rather than its snapshot projection', async () => {
  const f = await fixture();
  const appended = appendAutomatedSourceCorrections(f.appendInput);
  const { verifyAutomatedSourceCorrectionModelRuns } = require('../lib/storylines/automated-source-correction');
  assert.throws(() => verifyAutomatedSourceCorrectionModelRuns(appended.snapshot, []), /MODEL_RUN_INVALID/);
  assert.throws(() => verifyAutomatedSourceCorrectionModelRuns(appended.snapshot,
    appended.snapshot.model_runs), /MODEL_RUN_INVALID/);
  assert.equal(verifyAutomatedSourceCorrectionModelRuns(appended.snapshot, [f.repairModelRun]), true);
});
