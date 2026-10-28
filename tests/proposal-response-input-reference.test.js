const test = require('node:test');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const fixture = require('./fixtures/qts-proposal-response-reference.json');
const { AGGREGATE_PROCESS_PROFILE: profile } = require('../lib/storylines/phase2-aggregate-process-profile');
const { resolveProcessValuesForProfile, validateProcessValueForProfile } = require('../lib/storylines/process-profile-runtime');

test('saved QTS source response retains exact source bytes and a checked prior proposal', () => {
  assert.equal(createHash('sha256').update(fixture.source.text).digest('hex'), fixture.source.text_sha256);
  assert.ok(fixture.source.text.includes(fixture.native.quotation));
  assert.match(fixture.source.text, /would need to increase its proposal to \$78\.00 per share/);
  const nativeBid = fixture.native.value.related_event_references.find(x => x.concept_id === 'bid.proposal');
  const storedBid = fixture.stored_value.related_event_references.find(x => x.concept_id === 'bid.proposal');
  assert.equal(nativeBid.kind, 'PRIOR_CONTEXT');
  assert.deepEqual(storedBid, { ...nativeBid, kind: 'CANDIDATE' });
  assert.equal(nativeBid.candidate_id, fixture.prior_bid.candidate_id);
  assert.equal(nativeBid.evidence_span_id, fixture.prior_bid.evidence.evidence_span_id);
  assert.equal(fixture.prior_bid.evidence.verification_state, 'EXACT_UNIQUE_MATCH');
});

test('current raw category rule rejects prior-context before checked reference conversion', () => {
  const proposal = structuredClone(fixture.native);
  proposal.value.related_event_references = proposal.value.related_event_references.filter(x => x.concept_id === 'bid.proposal');
  const args = { profile, proposals: [proposal], contextPacket: { candidates: [fixture.prior_bid] } };
  const resolved = resolveProcessValuesForProfile(args);
  assert.equal(resolved.values[0].related_event_references[0].kind, 'CANDIDATE');
  assert.deepEqual(resolved.generated_unresolved_references, []);
  proposal.value.proposal_response_category = 'CONDITIONAL_REFUSAL';
  assert.throws(() => resolveProcessValuesForProfile(args), /PROPOSAL_RESPONSE_PROCESS_VALUE_INVALID/);
  const checked = structuredClone(resolved.values[0]);
  checked.proposal_response_category = 'CONDITIONAL_REFUSAL';
  assert.doesNotThrow(() => validateProcessValueForProfile(profile, proposal.concept_id, checked));
  assert.equal(fixture.native.value.proposal_response_category, null);
  assert.equal(fixture.stored_value.proposal_response_category, null);
});

test('unavailable prior proposal is not silently converted into a usable category reference', () => {
  const proposal = structuredClone(fixture.native);
  proposal.value.related_event_references = proposal.value.related_event_references.filter(x => x.concept_id === 'bid.proposal');
  const resolved = resolveProcessValuesForProfile({ profile, proposals: [proposal], contextPacket: { candidates: [] } });
  assert.deepEqual(resolved.values[0].related_event_references, []);
  assert.equal(resolved.generated_unresolved_references.length, 1);
  resolved.values[0].proposal_response_category = 'CONDITIONAL_REFUSAL';
  assert.throws(() => validateProcessValueForProfile(profile, proposal.concept_id, resolved.values[0]), /PROPOSAL_RESPONSE_PROCESS_VALUE_INVALID/);
});
