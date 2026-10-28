'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path');
const { contentId } = require('../lib/storylines/phase0-analysis');
const { createFilePhase1AStore } = require('../lib/storylines/phase1a-store');
const { loadLocalSourceBundle } = require('../lib/storylines/local-source-bundle');
const { createSelectedReferenceResolver } = require('../lib/storylines/selected-reference-resolver');
const { dedicatedMeetingPolicyFromSnapshot, hasDedicatedMeetingOwner,
  resolveMeetingOwnerReferences, VERIFIED_MEETING_REFERENCE_POLICY } = require('../lib/storylines/meeting-reference-policy');
const directory = path.resolve(__dirname, '../.extract-runs/qts-ordinary-profile214-parser12-20261020-v1');
const ownerId = 'candidate:f6c15677012b11bf799a87ce1ff5c28084d60546bd7191d16c4041886f32431f';
const historicalId = 'candidate:794058bbd0bd7968b6d512a6a1eb22f1d5d55e204bf5d520f5e810e17e7df036';
const updateId = 'candidate:092b51387d5301a67369af93f3274f009b2f4020e64fea8dc06681c76e8a82aa';

function saved() {
  const frozen = JSON.parse(fs.readFileSync(path.join(directory, 'frozen.json')));
  const sourceDirectory = path.join(directory, 'registry', frozen.selection_key, 'source');
  const store = createFilePhase1AStore({ directory: path.join(sourceDirectory, 'analysis'), readOnly: true });
  const run = store.listRuns()[0], snapshot = store.getSnapshot(run.analysis_snapshot_id);
  const { bundle } = loadLocalSourceBundle({ directory: sourceDirectory });
  assert.equal(bundle.source_units[33].text_sha256, 'cdc267dcb2c4089e718f6fd4d31121be2ebc2c10ec507d442a154c1eac47e68e');
  assert.equal(bundle.source_units[34].text_sha256, 'ed8c0419b60a51fdb859edc5ceeaaeacde1f835acad8fb767662fd53768a7216');
  const sourceIds = new Set([bundle.source_units[33].source_unit_id, bundle.source_units[34].source_unit_id]);
  return { snapshot, candidates: snapshot.candidates.filter(row => sourceIds.has(row.source_unit_id)) };
}

function index(snapshot) {
  const proof = dedicatedMeetingPolicyFromSnapshot(snapshot), evidence = new Map();
  const records = [], held_records = [];
  for (const candidate of snapshot.candidates) {
    for (const span of [candidate.evidence, ...(candidate.supporting_evidence || [])]) {
      if (span?.evidence_span_id) evidence.set(span.evidence_span_id, span);
    }
    const record_ref = { record_id: candidate.candidate_id, concept_id: candidate.concept_id,
      selected_revision_id: null };
    if (candidate.disposition !== 'resolved') {
      held_records.push({ record_ref, original_disposition: candidate.disposition,
        original_reason: candidate.disposition_reason });
      continue;
    }
    // This is only a reference-index fixture. NOT_CHECKED does not manufacture a source audit or a reader account.
    records.push({ record_ref, selected_evidence_span_ids: [candidate.evidence.evidence_span_id],
      record: { record_id: candidate.candidate_id, concept_id: candidate.concept_id,
        selected_revision_id: null, value: candidate.value, evidence_span_ids: [candidate.evidence.evidence_span_id] },
      checks: { structural: { state: 'PASS' }, model: { state: 'NOT_CHECKED' } } });
  }
  const body = { source_binding: { meeting_reference_policy: { version: proof.version, proof_id: proof.proof_id } },
    meeting_owner_policy_proof: proof, records, held_records, evidence_catalog: [...evidence.values()] };
  return { account_id: contentId('combined-fact-account', body), ...body };
}
function reseal(account) {
  const { account_id, ...body } = account;
  return { account_id: contentId('combined-fact-account', body), ...body };
}

test('saved QTS sources33/34 keep the dedicated May12 owner and untouched review holds', {
  skip: !fs.existsSync(path.join(directory, 'frozen.json'))
}, () => {
  const { snapshot, candidates } = saved(), before = structuredClone(snapshot);
  const facts = index(snapshot), resolve = createSelectedReferenceResolver(facts);
  const details = candidates.filter(row => row.concept_id === 'process.material_event');
  assert.equal(details.length, 5);
  assert.equal(snapshot.candidates.find(row => row.candidate_id === ownerId).value.meeting_date, 'May 12, 2021');
  assert.equal(snapshot.candidates.find(row => row.candidate_id === historicalId).value.meeting_date, 'May 5, 2021');
  const update = details.find(row => row.candidate_id === updateId);
  assert(update.value.related_event_references.some(ref => ref.concept_id === 'meeting.occurrence'
    && ref.kind === 'SOURCE_ANCHOR'
    && ref.evidence_span_id === 'evidence-span:e1f9ff7dcd0581736b4c29ee20f10f791b04b65cd5f79b5494b91f73ddd7ad8b'));
  for (const detail of details) {
    assert.equal(detail.value.occurrence_scope, 'MEETING_DETAIL');
    const record = facts.records.find(row => row.record_ref.record_id === detail.candidate_id).record;
    assert(hasDedicatedMeetingOwner(facts, record));
    const result = resolveMeetingOwnerReferences(detail.value, VERIFIED_MEETING_REFERENCE_POLICY, [], resolve);
    assert.deepEqual(result.target_record_ids, [ownerId]);
    assert.equal(result.conflict, false);
    assert.deepEqual(result.references, [detail.value.meeting_reference]);
    assert(!result.target_record_ids.includes(historicalId));
  }
  const advice = candidates.filter(row => row.concept_id === 'adviser.advice');
  assert.equal(advice.length, 2);
  for (const row of advice) {
    assert.equal(row.disposition, 'review_queue');
    assert(facts.held_records.some(held => held.record_ref.record_id === row.candidate_id
      && held.original_reason === row.disposition_reason));
    assert(!facts.records.some(selected => selected.record_ref.record_id === row.candidate_id));
  }
  assert(facts.records.every(row => row.checks.model.state === 'NOT_CHECKED'));
  assert.deepEqual(snapshot, before);
});

test('saved dedicated owner proof refuses substitution of May5 and never falls back when May12 is held', {
  skip: !fs.existsSync(path.join(directory, 'frozen.json'))
}, () => {
  const { snapshot } = saved(), facts = index(snapshot);
  const detail = facts.records.find(row => row.record_ref.record_id === updateId).record;
  const historical = facts.records.find(row => row.record_ref.record_id === historicalId);
  const changed = structuredClone(detail);
  changed.value.meeting_reference = { kind: 'CANDIDATE', concept_id: 'meeting.occurrence',
    candidate_id: historicalId, evidence_span_id: historical.selected_evidence_span_ids[0] };
  assert.throws(() => hasDedicatedMeetingOwner(facts, changed), /DEDICATED_MEETING_POLICY_RECORD_CHANGED/);
  const held = structuredClone(facts);
  held.records.find(row => row.record_ref.record_id === ownerId).checks.model.state = 'UNRESOLVED';
  const result = resolveMeetingOwnerReferences(detail.value, VERIFIED_MEETING_REFERENCE_POLICY,
    [], createSelectedReferenceResolver(reseal(held)));
  assert.equal(result.conflict, true);
  assert.equal(result.reason, 'TARGET_HELD');
  assert.deepEqual(result.target_record_ids, []);
});
