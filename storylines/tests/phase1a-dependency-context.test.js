const test = require('node:test');
const assert = require('node:assert/strict');
const { reconstructSectionContext } = require('../lib/storylines/phase1a-section-context');
const { sha256 } = require('../lib/storylines/utf8-coordinates');

function fixture() {
  const candidate = (id, concept, value) => ({ candidate_id: id, concept_id: concept, value,
    source_unit_id: 'prior', evidence: { evidence_span_id: `e:${id}`, source_unit_id: 'prior',
      document_id: 'document', quotation: id, verification_state: 'EXACT_UNIQUE_MATCH' } });
  const ref = { kind: 'CANDIDATE', candidate_id: 'owner', concept_id: 'meeting.occurrence', evidence_span_id: 'e:owner' };
  const candidates = [candidate('owner', 'meeting.occurrence', { label: 'meeting' }),
    candidate('dependent', 'meeting.attendance', { attendee_name: 'Company Board', meeting_reference: ref }),
    candidate('noise', 'section.fact', { label: 'Board' })];
  const currentUnit = { source_unit_id: 'current', text: 'Company Board met.' };
  return { manifest: { section_manifest_id: 'manifest', units: [{ source_unit_id: 'prior', sequence_index: 0 },
    { source_unit_id: 'current', sequence_index: 1, text_sha256: sha256(Buffer.from(currentUnit.text)) }] },
    unitResults: { prior: { candidates } }, nextSequenceIndex: 1, currentUnit,
    selectorVersion: 'ordered-section-context/3.0.0', limits: { max_context_items: 2, max_context_bytes: 10000 } };
}

test('dependency selector keeps exact owner with selected attendance under the same tight cap', () => {
  const input = fixture();
  assert.deepEqual(reconstructSectionContext({ ...input, selectorVersion: 'ordered-section-context/2.0.0' }).packet.candidates.map(x => x.candidate_id), ['dependent', 'noise']);
  assert.deepEqual(reconstructSectionContext(input).packet.candidates.map(x => x.candidate_id), ['owner', 'dependent']);
});

test('dependency selector does not guess missing, ambiguous, wrong-concept or wrong-evidence targets', () => {
  for (const change of [x => x.unitResults.prior.candidates.shift(),
    x => x.unitResults.prior.candidates.push(structuredClone(x.unitResults.prior.candidates[0])),
    x => { x.unitResults.prior.candidates[0].concept_id = 'meeting.attendance'; },
    x => { x.unitResults.prior.candidates[0].evidence.evidence_span_id = 'wrong'; }]) {
    const input = fixture(); change(input);
    const result = reconstructSectionContext(input);
    assert.ok(!result.packet.candidates.some(x => x.candidate_id === 'dependent'));
    assert.ok(result.dependency_group_refusals.length);
  }
});

test('dependency closure is transitive, atomic and cycle safe', () => {
  const input = fixture();
  input.unitResults.prior.candidates[0].value.parent = { kind: 'CANDIDATE', candidate_id: 'noise', concept_id: 'section.fact', evidence_span_id: 'e:noise' };
  assert.ok(!reconstructSectionContext(input).packet.candidates.some(x => x.candidate_id === 'dependent'));
  input.limits.max_context_items = 3;
  assert.equal(reconstructSectionContext(input).packet.candidates.length, 3);
  input.unitResults.prior.candidates[2].value.parent = { kind: 'CANDIDATE', candidate_id: 'owner', concept_id: 'meeting.occurrence', evidence_span_id: 'e:owner' };
  assert.equal(reconstructSectionContext(input).packet.candidates.length, 0);
});

test('source anchors require exact unique concept, document, source and evidence', () => {
  const input = fixture();
  const ref = { kind: 'SOURCE_ANCHOR', concept_id: 'meeting.occurrence', document_id: 'document', source_unit_id: 'prior', evidence_span_id: 'e:owner' };
  input.unitResults.prior.candidates[1].value.meeting_reference = ref;
  assert.deepEqual(reconstructSectionContext(input).packet.candidates.map(x => x.candidate_id), ['owner', 'dependent']);
  for (const key of ['document_id', 'source_unit_id', 'evidence_span_id', 'concept_id']) {
    const changed = structuredClone(input); changed.unitResults.prior.candidates[1].value.meeting_reference[key] = 'foreign';
    assert.ok(!reconstructSectionContext(changed).packet.candidates.some(x => x.candidate_id === 'dependent'));
  }
  const duplicate = structuredClone(input.unitResults.prior.candidates[0]); duplicate.candidate_id = 'another-owner';
  input.unitResults.prior.candidates.push(duplicate);
  assert.ok(!reconstructSectionContext(input).packet.candidates.some(x => x.candidate_id === 'dependent'));
});

test('byte budget does not split a dependency group and diagnostics stay outside the packet', () => {
  const input = fixture();
  input.unitResults.prior.candidates[0].value.large = 'x'.repeat(5000);
  input.limits.max_context_bytes = 2000;
  const result = reconstructSectionContext(input);
  assert.ok(!result.packet.candidates.some(x => x.candidate_id === 'dependent'));
  assert.ok(Buffer.byteLength(JSON.stringify(result.packet)) <= 2000);
  assert.equal(result.packet.dependency_group_refusals, undefined);
  assert.equal(result.checkpoint.dependency_group_refusal_count, result.dependency_group_refusals.length);
});

test('a matching target in the current unit cannot repair missing prior context', () => {
  const input = fixture();
  const owner = input.unitResults.prior.candidates.shift();
  input.unitResults.current = { candidates: [owner] };
  const result = reconstructSectionContext(input);
  assert.ok(!result.packet.candidates.some(x => ['owner', 'dependent'].includes(x.candidate_id)));
  assert.ok(result.dependency_group_refusals.some(x => x.reason === 'DEPENDENCY_UNAVAILABLE'));
});

test('coverage floor retrieves one relevant offer without asserting ownership or replacing mandatory context', () => {
  const input = fixture(); input.selectorVersion = 'ordered-section-context/3.1.0';
  const offer = structuredClone(input.unitResults.prior.candidates[2]);
  Object.assign(offer, { candidate_id: 'offer', concept_id: 'bid.proposal', value: { bidder: 'Board' } });
  input.unitResults.prior.candidates.push(offer);
  const result = reconstructSectionContext(input);
  assert.equal(result.packet.candidates[0].candidate_id, 'offer');
  assert.deepEqual(result.packet.candidates[0].value, offer.value);
  input.unitResults.prior.unresolved_references = [{ unresolved_reference_id: 'required', state: 'UNRESOLVED' }];
  input.limits.max_context_items = 1;
  assert.equal(reconstructSectionContext(input).packet.unresolved_references[0].unresolved_reference_id, 'required');
});

test('coverage floor does not inject an unmatched offer or claim a unique bidder', () => {
  const input = fixture(); input.selectorVersion = 'ordered-section-context/3.1.0';
  for (const [id, bidder] of [['offer-a', 'Company Board'], ['offer-b', 'Board']]) {
    const offer = structuredClone(input.unitResults.prior.candidates[2]);
    Object.assign(offer, { candidate_id: id, concept_id: 'bid.proposal', value: { bidder } });
    input.unitResults.prior.candidates.push(offer);
  }
  assert.equal(reconstructSectionContext(input).packet.candidates[0].candidate_id, 'offer-a');
  for (const offer of input.unitResults.prior.candidates.filter(x => x.concept_id === 'bid.proposal')) offer.value.bidder = 'Unrelated buyer';
  assert.deepEqual(reconstructSectionContext(input).packet.candidates.map(x => x.candidate_id), ['owner', 'dependent']);
  input.unitResults.prior.candidates = input.unitResults.prior.candidates.filter(x => x.concept_id !== 'bid.proposal');
  assert.deepEqual(reconstructSectionContext(input).packet.candidates.map(x => x.candidate_id), ['owner', 'dependent']);
});

test('generic Company target or bidder does not trigger the offer floor in an NDA paragraph', () => {
  for (const bidder of ['Blackstone', 'Company', 'the Company']) {
    const input = fixture();
    input.currentUnit.text = 'Company Board discussed the Company NDA.';
    input.manifest.units[1].text_sha256 = sha256(Buffer.from(input.currentUnit.text));
    const offer = structuredClone(input.unitResults.prior.candidates[2]);
    Object.assign(offer, { candidate_id: 'offer', concept_id: 'bid.proposal', value: { bidder, target: 'the Company' } });
    input.unitResults.prior.candidates.push(offer);
    input.selectorVersion = 'ordered-section-context/3.1.0';
    assert.deepEqual(reconstructSectionContext(input).packet.candidates.map(x => x.candidate_id), ['owner', 'dependent']);
  }
});

test('coverage floor cannot exceed the byte bound for a relevant offer', () => {
  const input = fixture(); input.selectorVersion = 'ordered-section-context/3.1.0';
  const offer = structuredClone(input.unitResults.prior.candidates[2]);
  Object.assign(offer, { candidate_id: 'offer', concept_id: 'bid.proposal', value: { bidder: 'Board', text: 'x'.repeat(5000) } });
  input.unitResults.prior.candidates.push(offer); input.limits.max_context_bytes = 2000;
  const result = reconstructSectionContext(input);
  assert.ok(!result.packet.candidates.some(x => x.candidate_id === 'offer'));
  assert.ok(result.dependency_group_refusals.some(x => x.item_id === 'offer' && x.reason === 'DEPENDENCY_GROUP_EXCEEDS_BOUND'));
});

test('dependency selectors refuse range manifests and prefix replay rather than drop scope', () => {
  for (const selectorVersion of ['ordered-section-context/3.0.0', 'ordered-section-context/3.1.0']) {
    const input = fixture(); input.selectorVersion = selectorVersion;
    input.manifest.collection_version = 'ordered-structural-range-collection/2.0.0';
    assert.throws(() => reconstructSectionContext(input), /DEPENDENCY_CONTEXT_RANGE_UNSUPPORTED/);
    delete input.manifest.collection_version;
    input.replayRanking = {};
    assert.throws(() => reconstructSectionContext(input), /PREFIX_REPLAY_SELECTOR_UNSUPPORTED/);
  }
});
