'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const runtime = require('../lib/storylines/process-profile-runtime');
const profiles = [require('../lib/storylines/phase2-proposal-origin-profile').PROPOSAL_ORIGIN_PROCESS_PROFILE,
  require('../lib/storylines/phase2-reported-occurrence-profile').REPORTED_OCCURRENCE_PROCESS_PROFILE];
function fixture(profile) {
  const bidQuote = 'Buyer proposed $75 per share for Target on May 7, 2021.';
  const premiumQuote = 'That proposal represented a 19% premium to the May 6 closing price.';
  const bid = { concept_id: 'bid.proposal', quotation: bidQuote,
    value: { bidder: 'Buyer', target: 'Target', proposal_date: '2021-05-07', consideration: '$75 per share',
      proposal_label: null, source_binding_characterisation: null } };
  const premium = { concept_id: 'process.consideration_calculation', quotation: premiumQuote,
    value: { calculation_kind: 'PREMIUM', subject: 'Premium of Buyer proposal to May 6 closing price',
      inputs: [], formula: null, result_amount: '19', result_unit: 'PERCENT', result_currency: null,
      result_basis: null, conversion_inputs: [], conversion_formula: null, result_origin: 'SOURCE_REPORTED',
      reported_result_text: premiumQuote, related_event_references: [{ kind: 'SOURCE_ANCHOR',
        concept_id: 'bid.proposal', quotation: bidQuote }],
      ...(profile.version === '2.10.0' ? { reported_result_clause: premiumQuote,
        reported_comparison_text: 'the May 6 closing price.' } : {}) } };
  const unit = { document_id: 'document', source_unit_id: 'unit', text: `${bidQuote} ${premiumQuote}` };
  return { profile, unit, proposals: [bid, premium], contextPacket: { candidates: [] },
    verifyQuotation: (source, quotation) => ({ verification_state: source.text.includes(quotation)
      ? 'EXACT_UNIQUE_MATCH' : 'NO_MATCH', evidence_span_id: quotation === bidQuote ? 'bid-evidence' : 'premium-evidence' }) };
}
for (const profile of profiles) {
  test(`${profile.version} accepts an explicit same-response premium-to-proposal source anchor`, () => {
    const input = fixture(profile), before = structuredClone(input.proposals);
    const checked = runtime.resolveProcessValuesForProfile(input);
    assert.deepEqual(checked.unresolved_owner_indexes, []);
    assert.deepEqual(checked.values[1].related_event_references, [{ kind: 'SOURCE_ANCHOR', concept_id: 'bid.proposal',
      document_id: 'document', source_unit_id: 'unit', evidence_span_id: 'bid-evidence' }]);
    assert.deepEqual(input.proposals, before);
  });
  test(`${profile.version} does not invent missing links and refuses unavailable or ambiguous exact targets`, () => {
    const missing = fixture(profile); missing.proposals[1].value.related_event_references = [];
    assert.deepEqual(runtime.resolveProcessValuesForProfile(missing).values[1].related_event_references, []);
    const pointers = require('../lib/storylines/phase1c-candidate-source-audit').candidateSourceAuditValuePointers;
    assert.equal(pointers(missing.proposals[1].value).some(pointer => pointer.startsWith('/related_event_references')), false);
    assert(pointers(fixture(profile).proposals[1].value).includes('/related_event_references/0'));
    for (const mode of ['substring', 'duplicate']) {
      const input = fixture(profile);
      if (mode === 'substring') input.proposals[1].value.related_event_references[0].quotation = 'Buyer proposed $75 per share';
      else input.proposals.push(structuredClone(input.proposals[0]));
      const checked = runtime.resolveProcessValuesForProfile(input);
      assert(checked.unresolved_owner_indexes.includes(1));
      assert.equal(checked.values[1].related_event_references.length, 0);
      assert.match(checked.generated_unresolved_references[0].reference_text,
        mode === 'substring' ? /UNAVAILABLE_REFERENCE/ : /AMBIGUOUS_REFERENCE/);
    }
  });
}
