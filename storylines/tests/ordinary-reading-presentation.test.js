'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { projectReadingRecord }
  = require('../lib/storylines/ordinary-reading-presentation');

test('an NDA signing has the requested heading and keeps dates out of prose', () => {
  const record = { concept_id: 'process.signing', value: {
    signing_date: '2025-04-24', relative_time: 'Later that day',
    parties: ['Metsera', 'Party 3'], agreement_name: 'a confidentiality agreement',
    conditions: ['The agreement contained a customary standstill.']
  } };
  const before = structuredClone(record);
  assert.deepEqual(projectReadingRecord(record, { companyName: 'Metsera' }), {
    heading: 'NDA Signed',
    lead: 'Metsera and Party 3 signed a confidentiality agreement.',
    bullets: ['The agreement contained a customary standstill.'],
    tags: ['Confidentiality'],
    relative_time: 'Later that day',
    derived_values: [],
    participants: ['Metsera', 'Party 3'],
    topic: null,
    compact: {
      parties: [{ text: 'Metsera', role: 'COMPANY' },
        { text: 'Party 3', role: 'COUNTERPARTY' }],
      sections: [{ kind: 'SUMMARY', tokens: [
        { kind: 'CATEGORY', text: 'NDA Signed' },
        { kind: 'TEXT', text: 'between' },
        { kind: 'PARTY', text: 'Metsera', role: 'COMPANY' },
        { kind: 'TEXT', text: 'and' },
        { kind: 'PARTY', text: 'Party 3', role: 'COUNTERPARTY' }
      ] }, { kind: 'QUALIFICATIONS', items: [
        'The agreement contained a customary standstill.'
      ] }]
    }
  });
  assert.deepEqual(record, before);
  assert.deepEqual(projectReadingRecord({ concept_id: 'process.signing', value: {
    parties: ['Party 3', 'Metsera'], agreement_name: 'a confidentiality agreement'
  } }, { companyName: 'Not Metsera' }).compact.parties,
  [{ text: 'Party 3', role: 'PARTICIPANT' }, { text: 'Metsera', role: 'PARTICIPANT' }]);
});

test('disclosed confidentiality terms and one-party document execution stay literal', () => {
  const terms = projectReadingRecord({ concept_id: 'confidentiality.standstill_terms', value: {
    parties: ['Metsera', 'Pfizer', 'Party 1'],
    agreement_description:
      'The confidentiality agreements first entered into by Metsera with the listed counterparties',
    contained_standstill_provisions: false
  } });
  assert.equal(terms.heading, 'Confidentiality terms');
  assert.equal(terms.topic, 'Standstill provisions');
  assert.equal(terms.lead,
    'The confidentiality agreements first entered into by Metsera with the listed counterparties did not contain standstill provisions.');
  assert.deepEqual(terms.participants, ['Metsera', 'Pfizer', 'Party 1']);

  const execution = projectReadingRecord({ concept_id: 'process.signing', value: {
    signing_date: '2025-09-21', parties: ['BofA Securities, Inc.'],
    agreement_name: 'engagement letter with BofA Securities, Inc.', conditions: []
  } });
  assert.equal(execution.lead,
    'Execution of the engagement letter with BofA Securities, Inc. was disclosed.');
  assert.doesNotMatch(execution.lead, /BofA Securities, Inc\. signed/);
});

test('a bid change leads with its saved description and does not infer a direction', () => {
  const result = projectReadingRecord({ concept_id: 'bid.change', value: {
    change_date: '2025-09-10', change_type: 'OTHER',
    description: 'Pfizer sent a revised non-binding proposal. The source does not state the direction.',
    prior_bid_reference: null, revised_bid_reference: null
  } });
  assert.equal(result.heading, 'Proposal change');
  assert.equal(result.lead,
    'Pfizer sent a revised non-binding proposal. The source does not state the direction.');
  assert.deepEqual(result.bullets, ['Change type: OTHER']);
});

test('a bid keeps express price components in per-share then aggregate order', () => {
  const result = projectReadingRecord({ concept_id: 'bid.proposal', value: {
    proposal_date: '2025-08-11', bidder: 'Party 2', target: 'Metsera',
    consideration: '$56.50 in cash plus a CVR of up to $34.50 per share',
    per_share_consideration: 'up to $91.00 per share, including a CVR subject to milestones',
    aggregate_consideration: 'approximately $3.5 billion in aggregate',
    proposal_label: 'August 11 Party 2 Proposal',
    source_binding_characterisation: 'non-binding proposal',
    conditions: ['Subject to completion of due diligence.']
  } });
  assert.equal(result.heading, 'Non-binding proposal');
  assert.equal(result.lead,
    'Party 2 proposed to acquire Metsera for up to $91.00 per share, including a CVR subject to milestones (approximately $3.5 billion in aggregate) (the “August 11 Party 2 Proposal”).');
  assert.deepEqual(result.bullets, [
    'Per-share consideration: up to $91.00 per share, including a CVR subject to milestones',
    'Aggregate consideration: approximately $3.5 billion in aggregate',
    'Consideration: $56.50 in cash plus a CVR of up to $34.50 per share',
    'Source characterisation: non-binding proposal',
    'Subject to completion of due diligence.'
  ]);
  assert.deepEqual(result.participants, ['Party 2', 'Metsera']);
  assert.deepEqual(result.compact.proposal.aggregate, {
    display: 'approximately $3.5 billion total', amount: '3.5', currency: 'USD',
    scale: 'BILLION', approximate: true, basis: 'STATED'
  });
  assert.doesNotMatch(`${result.lead}\n${result.bullets.join('\n')}`, /2025-08-11/);
});

test('proposal category says non-binding only when the saved characterisation says so', () => {
  const base = { bidder: 'Party 2', target: 'Target', proposal_date: '2025-08-11',
    consideration: '$90.00 per share', proposal_label: null };
  const nonBinding = projectReadingRecord({ concept_id: 'bid.proposal', value: {
    ...base, source_binding_characterisation: 'non-binding proposals' } });
  assert.equal(nonBinding.heading, 'Non-binding proposal');
  assert.deepEqual(nonBinding.tags, ['Bid']);
  assert.equal(nonBinding.compact.sections[0].tokens[0].text, 'Non-binding proposal');
  const unspecified = projectReadingRecord({ concept_id: 'bid.proposal', value: {
    ...base, source_binding_characterisation: null } });
  assert.equal(unspecified.heading, 'Proposal');
  assert.deepEqual(unspecified.tags, ['Bid']);
  assert.equal(unspecified.compact.sections[0].tokens[0].text, 'Proposal');
});

test('a simple per-share cash or stock proposal does not repeat its exact stated terms', () => {
  for (const payment of ['cash', 'stock']) {
    const statedTerms = `$30.00 per share of Metsera common stock in ${payment}`;
    const result = projectReadingRecord({ concept_id: 'bid.proposal', value: {
      bidder: 'Pfizer', target: 'Metsera', proposal_date: '2025-06-02',
      consideration: statedTerms, proposal_label: 'June 2 Pfizer Proposal',
      source_binding_characterisation: 'non-binding proposal'
    } });
    assert.equal(result.lead,
      `Pfizer proposed to acquire Metsera for $30.00 per share in ${payment} (the “June 2 Pfizer Proposal”).`);
    assert.equal(result.bullets.some(item => item.startsWith('Consideration:')), false);
    assert.deepEqual(result.compact.sections, [{ kind: 'SUMMARY', tokens: [
      { kind: 'CATEGORY', text: 'Non-binding proposal' },
      { kind: 'TEXT', text: 'from' },
      { kind: 'PARTY', text: 'Pfizer', role: 'BIDDER' },
      { kind: 'TEXT', text: 'at' },
      { kind: 'VALUE', text: '$30.00 per share' },
      { kind: 'TEXT', text: 'in' },
      { kind: 'VALUE', text: payment }
    ] }]);
    assert.equal(result.compact.proposal.stated_terms, statedTerms);
  }
});

test('August 11 proposals show the stated per-share maximum before cash, stock and CVR components', () => {
  const pfizer = projectReadingRecord({ concept_id: 'bid.proposal', value: {
    bidder: 'Pfizer', target: 'Metsera', proposal_date: '2025-08-11',
    consideration: 'Up to $39.00 per share of Metsera common stock, consisting of $34.00 in cash plus one non-tradeable contingent value right (“CVR”) representing the right to receive up to $5.00 in cash upon the achievement of certain milestones by specified deadlines.',
    proposal_label: 'August 11 Pfizer Proposal',
    source_binding_characterisation: 'non-binding proposals' } });
  assert.deepEqual(pfizer.compact.sections[0].tokens, [
    { kind: 'CATEGORY', text: 'Non-binding proposal' },
    { kind: 'TEXT', text: 'from' },
    { kind: 'PARTY', text: 'Pfizer', role: 'BIDDER' },
    { kind: 'TEXT', text: 'at' },
    { kind: 'VALUE', text: 'up to $39.00 per share' },
    { kind: 'TEXT', text: 'comprised of' },
    { kind: 'VALUE', text: '$34.00 cash' },
    { kind: 'TEXT', text: 'plus' },
    { kind: 'VALUE', text: 'up to $5.00 cash CVR' }
  ]);
  assert.deepEqual(pfizer.compact.proposal, {
    bidder: 'Pfizer',
    stated_terms: 'Up to $39.00 per share of Metsera common stock, consisting of $34.00 in cash plus one non-tradeable contingent value right (“CVR”) representing the right to receive up to $5.00 in cash upon the achievement of certain milestones by specified deadlines.',
    per_share: { display: 'up to $39.00 per share', amount: '39.00', currency: 'USD',
      unit: 'PER_SHARE', maximum: true, approximate: false, basis: 'STATED' },
    aggregate: null,
    components: [
      { kind: 'UPFRONT', display: '$34.00 cash', amount: '34.00', currency: 'USD',
        unit: 'PER_SHARE', maximum: false, contingent: false, basis: 'STATED' },
      { kind: 'CVR', display: 'up to $5.00 cash CVR', amount: '5.00', currency: 'USD',
        unit: 'PER_SHARE', maximum: true, contingent: true, basis: 'STATED' }
    ]
  });
  assert.equal(pfizer.compact.details_only_in_panel, true);

  const party2 = projectReadingRecord({ concept_id: 'bid.proposal', value: {
    bidder: 'Party 2', target: 'Metsera', proposal_date: '2025-08-11',
    consideration: 'Up to $90.00 per share of Metsera common stock, consisting of $45.00 in an unspecified mix of Party 2 stock and cash plus one non-tradeable CVR representing the right to receive up to $45.00 in an unspecified mix of Party 2 stock and cash payable upon the achievement of certain clinical development milestones with no specific deadlines.',
    proposal_label: 'August 11 Party 2 Proposal',
    source_binding_characterisation: 'non-binding proposals' } });
  assert.deepEqual(party2.compact.sections[0].tokens.slice(4), [
    { kind: 'VALUE', text: 'up to $90.00 per share' },
    { kind: 'TEXT', text: 'comprised of' },
    { kind: 'VALUE', text: '$45.00 unspecified Party 2 stock/cash mix' },
    { kind: 'TEXT', text: 'plus' },
    { kind: 'VALUE', text: 'up to $45.00 unspecified Party 2 stock/cash mix CVR' }
  ]);
  assert.equal(party2.compact.proposal.aggregate, null);
  assert.equal(party2.compact.proposal.bidder, 'Party 2');
  assert.equal(party2.compact.proposal.components[0].display,
    '$45.00 unspecified Party 2 stock/cash mix');
  assert.equal(party2.compact.proposal.components[1].contingent, true);
});

test('a simple actual aggregate-first bid becomes per-share-first prose', () => {
  const result = projectReadingRecord({ concept_id: 'bid.proposal', value: {
    bidder: 'Party 1', target: 'Metsera', proposal_date: '2025-01-23',
    consideration: '$2.0 billion in cash, representing a price of $21.13 per share of Metsera common stock',
    proposal_label: 'January 23 Party 1 Proposal', source_binding_characterisation: 'non-binding proposal'
  } });
  assert.equal(result.lead,
    'Party 1 proposed to acquire Metsera for $21.13 per share ($2.0 billion in total) in cash (the “January 23 Party 1 Proposal”).');
  assert.equal(result.bullets.some(item => item.startsWith('Consideration:')), false);
  assert.doesNotMatch(result.lead, /2025-01-23/);
  assert.deepEqual(result.compact, {
    parties: [{ text: 'Metsera', role: 'COMPANY' },
      { text: 'Party 1', role: 'BIDDER' }],
    sections: [{ kind: 'SUMMARY', tokens: [
      { kind: 'CATEGORY', text: 'Non-binding proposal' },
      { kind: 'TEXT', text: 'from' },
      { kind: 'PARTY', text: 'Party 1', role: 'BIDDER' },
      { kind: 'TEXT', text: 'at' },
      { kind: 'VALUE', text: '$21.13 per share' },
      { kind: 'DETAIL', text: '($2.0 billion total)' },
      { kind: 'TEXT', text: 'in' },
      { kind: 'VALUE', text: 'cash' }
    ] }],
    proposal: {
      bidder: 'Party 1',
      stated_terms: '$2.0 billion in cash, representing a price of $21.13 per share of Metsera common stock',
      payment_form: 'cash',
      per_share: { display: '$21.13 per share', amount: '21.13', currency: 'USD',
        unit: 'PER_SHARE', maximum: false, approximate: false, basis: 'STATED' },
      aggregate: { display: '$2.0 billion total', amount: '2.0', currency: 'USD',
        scale: 'BILLION', approximate: false, basis: 'STATED' },
      components: []
    }
  });
});

test('a material description is the lead and diligence access gets a precise heading', () => {
  const result = projectReadingRecord({ concept_id: 'process.material_event', value: {
    event_date: '2025-04-25', relative_time: null,
    actors: ['Pfizer', 'Metsera'], subject: 'Access to Metsera’s virtual data room',
    description: 'Pfizer was granted access to Metsera’s virtual data room.',
    conditions: []
  } }, { companyName: 'Metsera' });
  assert.equal(result.heading, 'Diligence Access Granted');
  assert.equal(result.lead, 'Pfizer was granted access to Metsera’s virtual data room.');
  assert.deepEqual(result.tags, ['Diligence']);
  assert.equal(result.topic, 'Access to Metsera’s virtual data room');
  assert.deepEqual(result.compact.sections[0], { kind: 'SUMMARY', tokens: [
    { kind: 'PARTY', text: 'Pfizer', role: 'COUNTERPARTY' },
    { kind: 'CATEGORY', text: 'Granted access to Metsera’s virtual data room' }
  ] });
  for (const description of ['Party 3 was not granted access to the data room.',
    'Party 3 would be granted access to the data room.']) {
    const projected = projectReadingRecord({ concept_id: 'process.material_event', value: {
      actors: ['Party 3'], subject: 'Data room', description, conditions: []
    } });
    assert.equal(projected.heading, 'Material event');
    assert.equal(projected.compact.sections[0].tokens[0].text, 'Data room');
  }
  const noSubject = projectReadingRecord({ concept_id: 'process.material_event', value: {
    actors: ['Metsera'], subject: null, description: 'Metsera completed its IPO.', conditions: []
  } });
  assert.deepEqual(noSubject.compact.sections[0], { kind: 'SUMMARY', tokens: [
    { kind: 'DETAIL', text: 'Metsera completed its IPO.' }
  ] });
  assert.equal(JSON.stringify(noSubject.compact).includes('Material event'), false);
  assert.equal(JSON.stringify(noSubject.compact).includes('Process event'), false);
  const ipo = projectReadingRecord({ concept_id: 'process.material_event', value: {
    actors: ['Metsera'], subject: 'Completion of Metsera’s initial public offering',
    description: 'Metsera completed its initial public offering, issuing and selling 17,569,444 shares of common stock at a public offering price of $18.00 per share.', conditions: []
  } }, { companyName: 'Metsera' });
  assert.deepEqual(ipo.compact.sections, [{ kind: 'SUMMARY', tokens: [
    { kind: 'CATEGORY', text: 'Completion of Metsera’s initial public offering' },
    { kind: 'TEXT', text: 'at' },
    { kind: 'VALUE', text: '$18.00 per share' }
  ] }, { kind: 'DETAILS', items: [
    'Issued and sold 17,569,444 shares of common stock.'
  ] }]);
  assert.equal(JSON.stringify(ipo.compact.sections[0]).includes('17,569,444'), false);
  assert.equal(ipo.compact.details_only_in_panel, true);
});

test('an explicit Board review against alternatives becomes a bounded comparison', () => {
  const description = 'The Board reviewed the January 23 Party 1 Proposal against Metsera’s impending initial public offering, scheduled for early February 2025 with an expected valuation of approximately $1.8 billion, and potential regulatory concerns with a Party 1 transaction, including the time required for clearance and the possibility of not obtaining clearance.';
  const result = projectReadingRecord({ concept_id: 'process.material_event', value: {
    actors: ['the Board'], subject: 'Board review of the January 23 Party 1 Proposal',
    description, conditions: []
  } });
  assert.deepEqual(result.compact.comparison, {
    subject: 'the January 23 Party 1 Proposal',
    points: [
      'Metsera’s impending initial public offering, scheduled for early February 2025 with an expected valuation of approximately $1.8 billion',
      'potential regulatory concerns with a Party 1 transaction, including the time required for clearance and the possibility of not obtaining clearance'
    ]
  });
  assert.deepEqual(result.compact.sections[0], { kind: 'SUMMARY', tokens: [
    { kind: 'CATEGORY', text: 'Board comparison' }
  ] });
  assert.equal(JSON.stringify(result.compact.sections[0]).includes(description), false);
  assert.equal(result.compact.details_only_in_panel, true);

  const unparsed = projectReadingRecord({ concept_id: 'process.material_event', value: {
    actors: ['the Board'], subject: 'Review',
    description: 'The Board considered two alternatives.', conditions: []
  } });
  assert.equal(Object.hasOwn(unparsed.compact, 'comparison'), false);
  assert.match(JSON.stringify(unparsed.compact), /considered two alternatives/);
});

test('governance and negotiation prose remain direct and keep conditions distinct', () => {
  const governance = projectReadingRecord({ concept_id: 'governance.decision', value: {
    decision_date: '2025-08-11', relative_time: 'Following discussion',
    decision_body: 'the Board', decision_action: 'Authorised management to continue discussions',
    subject: 'Party 2 proposal', conditions: ['Only if value improved.']
  } });
  assert.equal(governance.lead, 'The Board authorised management to continue discussions.');
  assert.doesNotMatch(governance.lead, /Subject:/);
  assert.equal(governance.topic, 'Party 2 proposal');
  assert.deepEqual(governance.bullets, ['Only if value improved.']);
  const forecasts = projectReadingRecord({ concept_id: 'governance.decision', value: {
    decision_body: 'the Board', decision_action: 'Reviewed the materials',
    subject: 'Preliminary Forecasts', conditions: []
  } });
  assert.deepEqual(forecasts.tags, ['Governance', 'Preliminary', 'Forecasts']);

  const noted = projectReadingRecord({ concept_id: 'governance.decision', value: {
    decision_body: 'the Board',
    decision_action: 'Noted that a month long period of exclusivity was longer than it was prepared to agree to.',
    subject: 'Length of potential exclusivity with Party 2',
    conditions: ['If the Board would agree to exclusivity at all']
  } });
  assert.equal(noted.lead,
    'A month long period of exclusivity was longer than it was prepared to agree to.');
  assert.doesNotMatch(noted.lead, /Board noted/i);
  assert.deepEqual(noted.compact.sections.find(section => section.kind === 'QUALIFICATIONS'), {
    kind: 'QUALIFICATIONS', items: ['If the Board would agree to exclusivity at all']
  });

  const covered = projectReadingRecord({ concept_id: 'governance.decision', value: {
    decision_body: 'the Board',
    decision_action: 'Determined to inform Party 1 that its proposal was meaningfully insufficient with respect to both value and closing certainty and that Metsera would proceed with its initial public offering unless the proposal was materially improved.',
    subject: 'Response to the January 23 Party 1 Proposal',
    conditions: ['Unless the January 23 Party 1 Proposal was materially improved, Metsera would proceed with its initial public offering.']
  } });
  assert.match(covered.lead, /^Inform Party 1/);
  assert.doesNotMatch(covered.lead, /Board determined/i);
  assert.deepEqual(covered.bullets, []);
  assert.equal(covered.compact.sections.some(section => section.kind === 'QUALIFICATIONS'), false);

  const reordered = projectReadingRecord({ concept_id: 'governance.decision', value: {
    decision_body: 'the Board',
    decision_action: 'Determined that Metsera improved the proposal unless Party 1 would proceed with the IPO.',
    subject: 'Response to the January 23 Party 1 Proposal',
    conditions: ['Unless Party 1 improved the proposal, Metsera would proceed with the IPO.']
  } });
  assert.deepEqual(reordered.bullets,
    ['Unless Party 1 improved the proposal, Metsera would proceed with the IPO.']);

  const multiple = projectReadingRecord({ concept_id: 'governance.decision', value: {
    decision_body: 'the Board',
    decision_action: 'Determined that Metsera would proceed with the IPO if markets remained open unless Party 1 improved the proposal.',
    subject: 'Response to the January 23 Party 1 Proposal',
    conditions: ['Unless Party 1 improved the proposal, Metsera would proceed with the IPO if markets remained open.']
  } });
  assert.deepEqual(multiple.bullets,
    ['Unless Party 1 improved the proposal, Metsera would proceed with the IPO if markets remained open.']);

  const negotiation = projectReadingRecord({ concept_id: 'negotiation.event', value: {
    negotiation_date: '2025-09-20', relative_time: null,
    actors: ['Party 1', 'Metsera'], position_owner: 'Party 1',
    subject: 'Revised proposal', disclosed_position: 'Party 1 would submit a proposal only if exclusivity was granted.',
    conditions: ['A proposal was required before the deadline.']
  } });
  assert.equal(negotiation.lead,
    'Party 1 would submit a proposal only if exclusivity was granted.');
  assert.deepEqual(negotiation.tags, ['Bid condition']);
  assert.deepEqual(negotiation.bullets, ['A proposal was required before the deadline.']);
  const generic = projectReadingRecord({ concept_id: 'negotiation.event', value: {
    actors: ['Party 1', 'Metsera'], position_owner: 'Party 1', subject: 'Financing',
    disclosed_position: 'Party 1 discussed financing.', conditions: ['The bid remained subject to financing.']
  } });
  assert.deepEqual(generic.tags, ['Negotiation']);
  assert.equal(generic.lead,
    'Party 1 and Metsera held negotiations regarding Financing. Party 1 discussed financing.');

  const metsera = projectReadingRecord({ concept_id: 'negotiation.event', value: {
    negotiation_date: 'September 13, 2025 and September 14, 2025',
    actors: ['representatives of Metsera', 'Metsera’s advisors',
      'representatives of Party 1', 'Party 1’s advisors'],
    position_owner: 'representatives of Metsera and its advisors',
    subject: 'Terms of the September 11 Party 1 Proposal and the potential alternative transaction structure.',
    disclosed_position: 'Sought to improve the terms of the September 11 Party 1 Proposal and to explore the potential alternative transaction structure.',
    conditions: []
  } });
  assert.equal(metsera.lead,
    'Representatives of Metsera, Metsera’s advisors, representatives of Party 1 and Party 1’s advisors held negotiations regarding Terms of the September 11 Party 1 Proposal and the potential alternative transaction structure. Representatives of Metsera and its advisors sought to improve the terms of the September 11 Party 1 Proposal and to explore the potential alternative transaction structure.');
  const decline = projectReadingRecord({ concept_id: 'negotiation.event', value: {
    actors: ['representatives of Party 1', 'Metsera'], position_owner: 'Party 1',
    subject: 'Revised proposal',
    disclosed_position: 'Party 1 did not intend to submit a revised proposal at that time.', conditions: []
  } });
  assert.equal(decline.lead,
    'Party 1 informed Metsera that it did not intend to submit a revised proposal at that time.');
});

test('a proposal omission does not invent negotiations from the saved category', () => {
  const record = { concept_id: 'negotiation.event', value: {
    actors: ['Party 2', 'Metsera'], position_owner: 'Party 2',
    negotiation_date: '2025-08-15', subject: 'August 11 Party 2 Open Items',
    disclosed_position: 'The August 15 Party 2 Proposal did not address any of the August 11 Party 2 Open Items.',
    conditions: ['The disclosure does not say whether the items were later resolved.']
  } };
  const before = structuredClone(record);
  const result = projectReadingRecord(record);
  assert.equal(result.heading, 'Proposal disclosure');
  assert.equal(result.lead, record.value.disclosed_position);
  assert.deepEqual(result.bullets, record.value.conditions);
  assert.deepEqual(result.tags, ['Proposal disclosure']);
  assert.doesNotMatch(JSON.stringify(result.compact), /held negotiations/);
  assert.deepEqual(record, before);
  const genuine = projectReadingRecord({ concept_id: 'negotiation.event', value: {
    actors: ['Party 2', 'Metsera'], position_owner: 'Party 2', subject: 'Open items',
    disclosed_position: 'Party 2 negotiated the open items. The proposal did not address financing.'
  } });
  assert.equal(genuine.heading, 'Negotiation');
  assert.match(genuine.lead, /held negotiations/);
  const discussion = projectReadingRecord({ concept_id: 'negotiation.event', value: {
    actors: ['Party 2', 'Metsera'], subject: 'Financing',
    disclosed_position: 'The parties discussed why the proposal did not address financing.'
  } });
  assert.equal(discussion.heading, 'Negotiation');
  assert.match(discussion.lead, /held negotiations/);
});

test('source-reported bid economics has one short saved display without deriving a new amount', () => {
  const premium = projectReadingRecord({ concept_id: 'process.consideration_calculation', value: {
    calculation_kind: 'PREMIUM', subject: 'Reported approximate premium of upfront consideration over the closing share price',
    result_amount: '53', result_currency: null, result_unit: 'PERCENT', result_basis: null,
    formula: null, result_origin: 'SOURCE_REPORTED',
    conditions: ['Based on the stated closing share price.']
  } });
  assert.equal(premium.lead, 'Approximately 53% premium.');
  assert.deepEqual(premium.compact.calculation, {
    kind: 'PREMIUM', display: 'approximately 53%',
    subject: 'Reported approximate premium of upfront consideration over the closing share price',
    conditions: ['Based on the stated closing share price.']
  });
  assert.deepEqual(premium.compact.sections, [{ kind: 'SUMMARY', tokens: [
    { kind: 'CATEGORY', text: 'Premium' }, { kind: 'VALUE', text: 'approximately 53%' },
    { kind: 'DETAIL', text: 'Reported approximate premium of upfront consideration over the closing share price' }
  ] }, { kind: 'QUALIFICATIONS', items: ['Based on the stated closing share price.'] }]);

  const consideration = projectReadingRecord({ concept_id: 'process.consideration_calculation', value: {
    calculation_kind: 'CONSIDERATION', subject: 'Maximum consideration per share',
    result_amount: '39.00', result_currency: 'USD', result_unit: 'MONEY',
    result_basis: 'PER_SHARE', formula: '$34.00 plus up to $5.00',
    result_origin: 'SOURCE_REPORTED'
  } });
  assert.equal(consideration.lead, 'Up to $39.00 per share.');
  assert.deepEqual(consideration.compact.calculation, {
    kind: 'CONSIDERATION', display: 'up to $39.00 per share',
    subject: 'Maximum consideration per share', conditions: []
  });

  const noPremiumBasis = projectReadingRecord({ concept_id: 'process.consideration_calculation', value: {
    calculation_kind: 'PREMIUM', subject: null, result_amount: '53', result_currency: null,
    result_unit: 'PERCENT', result_basis: null, formula: null, result_origin: 'SOURCE_REPORTED'
  } });
  assert.equal(Object.hasOwn(noPremiumBasis.compact, 'calculation'), false);

  const incomplete = projectReadingRecord({ concept_id: 'process.consideration_calculation', value: {
    calculation_kind: 'CONSIDERATION', subject: 'Maximum consideration', result_amount: null,
    result_currency: 'USD', result_unit: 'MONEY', result_basis: 'PER_SHARE', formula: '$34 plus $5'
  } });
  assert.equal(Object.hasOwn(incomplete.compact, 'calculation'), false);
  assert.ok(JSON.stringify(incomplete).includes('$34 plus $5'));
});

test('reported premium display retains the exact result qualification rather than guessing from subject',()=>{
  const value={calculation_kind:'PREMIUM',subject:'Premium over the closing price',result_amount:'19',
    result_currency:null,result_unit:'PERCENT',result_basis:null,formula:null,result_origin:'SOURCE_REPORTED',
    conditions:[],reported_result_text:'The price represented approximately 19% premium.'};
  const render=value=>projectReadingRecord({concept_id:'process.consideration_calculation',value});
  assert.equal(render(value).lead,'Approximately 19% premium.');
  for(const qualifier of ['about','roughly','nearly','at least','at most','more than','less than','up to']){
    const result=render({...value,reported_result_text:value.reported_result_text.replace('approximately',qualifier)});
    assert.equal(result.compact.calculation.display,`${qualifier} 19%`);
  }
  for(const qualifier of ['no more than','not less than','approximately up to','not approximately',
    'no less than','at least approximately','not quite','almost','around','not a','rather than','only','at most approximately',
    'over','under','in excess of','upwards of']){
    const result=render({...value,reported_result_text:value.reported_result_text.replace('approximately',qualifier)});
    assert.equal(Object.hasOwn(result.compact,'calculation'),false,qualifier);
    assert.ok(JSON.stringify(result).includes(qualifier));
  }
  for(const lead of ['','The price represented ','The price represents ','The price was ','The price is ',
    'This represented ','This represents ','This was ','This is ']){
    assert.equal(render({...value,reported_result_text:`${lead}a 19% premium.`}).lead,'19% premium.');
  }
  for(const text of ['The price would represent 19% premium.','The price could represent 19% premium.',
    'If approved, the price represents 19% premium.','The price represented 19% premium if approved.',
    'The offer allegedly represented 19% premium.','The price represented 19% premium to the closing price.']){
    const result=render({...value,reported_result_text:text});
    assert.equal(result.lead,text);assert.equal(Object.hasOwn(result.compact,'calculation'),false);
  }
  const sentence='The price represented approximately 19% premium to the closing price and 19% premium to the average price.';
  const selected={...value,reported_result_text:sentence,reported_result_clause:'approximately 19% premium to the closing price'};
  assert.equal(render(selected).lead,sentence);
  assert.equal(render({...selected,reported_result_clause:'19% premium to the average price'}).lead,sentence);
  const different={...selected,reported_result_text:sentence.replace('and 19%','and 21%'),
    reported_result_clause:'21% premium to the average price',result_amount:'21'};
  assert.equal(render(different).lead,different.reported_result_text);
  assert.equal(render({...different,subject:'Approximate premium over the average price'}).lead,different.reported_result_text);
  assert.equal(render({...different,reported_result_clause:selected.reported_result_clause,result_amount:'19'}).lead,different.reported_result_text);
  assert.equal(render({...value,reported_result_clause:value.reported_result_text}).lead,'Approximately 19% premium.');
  for(const changed of [{...value,reported_result_text:null},{...value,result_amount:'20'},
    {...value,reported_result_text:sentence},{...selected,reported_result_clause:'approximately 19% premium to a foreign price'},
    {...selected,reported_result_clause:'19% premium to the closing price'},
    {...value,reported_result_text:'The indicated range was between 19% and 21% premium to the closing price.'},
    {...value,result_amount:'21',reported_result_text:'The range was 19% to 21% premium to the closing price.',
      reported_result_clause:'21% premium to the closing price'},
    {...selected,reported_result_text:`${sentence} ${sentence}`}]){
    assert.equal(Object.hasOwn(render(changed).compact,'calculation'),false);
  }
  assert.equal(render({...value,reported_result_text:'The price represented 19% premium.'}).lead,'19% premium.');
  const qts='The written proposal stated that the proposed price represented a 19% premium to the $63.10 per share closing price of the Company’s Class A common stock on May 6, 2021 and a 19% premium to the trailing 90-day VWAP over such period.';
  for(const clause of [qts.slice(0,qts.indexOf(' and a ')),'a 19% premium to the trailing 90-day VWAP over such period.']){
    const result=render({...value,reported_result_text:qts,reported_result_clause:clause});
    assert.equal(result.lead,qts);assert.equal(Object.hasOwn(result.compact,'calculation'),false);
  }
});

test('a fragmentary negotiating position still names its disclosed owner', () => {
  const result = projectReadingRecord({ concept_id: 'negotiation.event', value: {
    actors: ['Metsera', 'Pfizer'], position_owner: 'Metsera', subject: 'Definitive documents',
    disclosed_position: 'Willingness to negotiate definitive documentation.', conditions: []
  } });
  assert.equal(result.lead,
    'Metsera and Pfizer held negotiations regarding Definitive documents. The disclosure attributes this position to Metsera: Willingness to negotiate definitive documentation.');
});

test('contact uses its disclosed form and constrained management-presentation roles', () => {
  const directed = projectReadingRecord({ concept_id: 'contact.event', value: {
    contact_date: '2025-04-24', relative_time: null,
    actors: ['members of Metsera management', 'representatives from Party 3'],
    contact_form: 'Management presentation',
    subject: 'Metsera product candidates', conditions: []
  } });
  assert.equal(directed.heading, 'Management presentation');
  assert.equal(directed.lead,
    'Members of Metsera management presented Metsera product candidates to representatives from Party 3.');
  assert.deepEqual(directed.participants,
    ['members of Metsera management', 'representatives from Party 3']);
  assert.deepEqual(directed.compact, {
    parties: [{ text: 'Party 3', role: 'COUNTERPARTY' }],
    sections: [{ kind: 'SUMMARY', tokens: [
      { kind: 'PARTY', text: 'Party 3', role: 'COUNTERPARTY' },
      { kind: 'TEXT', text: 'receives' },
      { kind: 'CATEGORY', text: 'Management Presentation' }
    ] }, { kind: 'DETAILS', items: ['Metsera product candidates'] }],
    details_only_in_panel: true
  });
  const undirected = projectReadingRecord({ concept_id: 'contact.event', value: {
    actors: ['Metsera', 'Party 3'], contact_form: 'Telephone call',
    subject: 'Potential transaction', conditions: []
  } });
  assert.equal(undirected.heading, 'Telephone call');
  assert.equal(undirected.lead, 'Metsera and Party 3 participated regarding Potential transaction.');
  assert.doesNotMatch(undirected.lead, /called|received|presented/);
});

test('financial-analysis tags are nested and long disclosed substance is retained', () => {
  const substance = 'Goldman Sachs discussed the Preliminary Forecasts and every stated long-form CVR milestone term without adopting an independent conclusion.';
  const result = projectReadingRecord({ concept_id: 'adviser.advice', value: {
    advice_date: null, relative_time: 'At the meeting', adviser: 'Goldman Sachs',
    recipient: 'the Board', subject: 'Preliminary Forecasts',
    disclosed_substance: substance, substance_disclosure: 'SUBSTANCE_STATED',
    qualifications: ['The analysis was subject to the stated assumptions.']
  } });
  assert.equal(result.lead, 'Goldman Sachs advised the Board about Preliminary Forecasts.');
  assert.deepEqual(result.tags, ['Adviser', 'Financial analysis', 'Preliminary', 'Forecasts']);
  assert.deepEqual(result.bullets, [substance, 'The analysis was subject to the stated assumptions.']);
  assert.deepEqual(result.compact.sections[0], { kind: 'SUMMARY', tokens: [
    { kind: 'DETAIL', text: substance }
  ] });
  assert.equal(result.compact.sections.some(section => section.kind === 'DETAILS'
    && section.items.includes(substance)), false);
  assert.deepEqual(result.compact.sections.find(section => section.kind === 'QUALIFICATIONS'), {
    kind: 'QUALIFICATIONS', items: ['The analysis was subject to the stated assumptions.']
  });

  const attributed = projectReadingRecord({ concept_id: 'adviser.advice', value: {
    adviser: 'Paul, Weiss', recipient: 'the Board', subject: 'Transaction terms',
    disclosed_substance: 'Reviewed the proposed transaction terms.',
    substance_disclosure: 'SUBSTANCE_STATED', qualifications: []
  } });
  assert.deepEqual(attributed.compact.sections[0], { kind: 'SUMMARY', tokens: [
    { kind: 'PARTY', text: 'Paul, Weiss', role: 'ADVISER' },
    { kind: 'DETAIL', text: 'Reviewed the proposed transaction terms.' }
  ] });
});

test('other adviser records retain financial terms through the existing account fallback', () => {
  const result = projectReadingRecord({ concept_id: 'adviser.fee', value: {
    adviser: 'Goldman Sachs', client: 'Metsera', amount: '$45 million', currency: 'USD',
    amount_basis: 'AGGREGATE', formula: '$5 million payable on announcement and $40 million on closing',
    payment_timing: 'MIXED', payment_conditions: ['Closing of the merger.']
  } });
  assert.equal(result.heading, 'Adviser fee');
  assert.deepEqual(result.tags, ['Adviser']);
  assert.equal(result.lead, 'Disclosed fee: $45 million total. Mixed payment timing.');
  for (const text of ['$45 million', '$5 million payable on announcement and $40 million on closing',
    'Closing of the merger.']) assert.ok(result.bullets.some(bullet => bullet.includes(text)));
});

test('dated engagements and fee summaries keep the stated limits without inferring payment', () => {
  const value = { engagement_date: '2025-01-01', adviser: 'Firm A', client: 'Company',
    disclosed_role: 'Financial adviser', conditions: [] };
  const engagement = projectReadingRecord({ concept_id: 'adviser.engagement', value });
  assert.equal(engagement.lead, 'Firm A: disclosed role for Company. Role: Financial adviser.');
  const definition = projectReadingRecord({ concept_id: 'adviser.engagement',
    value: { ...value, engagement_date: null } });
  assert.equal(definition.lead, 'Firm A was identified as Financial adviser.');
  assert.ok(definition.bullets.includes('No engagement date is recorded.'));
  for (const [amount, currency, expected] of [['12500.50', 'EUR', 'EUR 12,500.50'],
    ['1234.5678', 'USD', '$1,234.5678'],
    ['9007199254740993', 'USD', '$9,007,199,254,740,993']]) {
    const fee = projectReadingRecord({ concept_id: 'adviser.fee', value: {
      adviser: 'Firm A', amount, currency, amount_basis: 'AGGREGATE',
      payment_timing: 'CONTINGENT', payment_conditions: ['Completion.'] } });
    assert.equal(fee.lead, `Disclosed fee: ${expected} total. Contingent payment.`);
    assert.ok(fee.bullets.includes('Completion.'));
  }
  assert.equal(projectReadingRecord({ concept_id: 'adviser.fee', value: {
    adviser: 'Firm A', amount: null, formula: 'As agreed.' } }).lead, 'Fee amount not stated.');
  for (const extra of [{ formula: null, payment_conditions: [] },
    { formula: 'Half on signing.', payment_conditions: [] },
    { formula: null, payment_conditions: ['Completion.'] }]) {
    assert.equal(projectReadingRecord({ concept_id: 'adviser.fee', value: {
      adviser: 'Firm A', amount: '100', currency: 'USD', payment_timing: 'MIXED',
      ...extra } }).lead, 'Disclosed fee: $100. Mixed payment timing.');
  }
});

test('a dated start of advisory work does not become a formal appointment', () => {
  const record = { concept_id: 'adviser.engagement', value: {
    adviser: 'Morgan Stanley', client: 'Company', engagement_date: '2024-06-25',
    disclosed_role: 'Providing financial advice, at the Company’s request, on strategic and financial matters, including periodic review of strategic alternatives to enhance stockholder value.',
    conditions: [], related_event_reference: null
  } };
  const before = structuredClone(record);
  const shown = projectReadingRecord(record);
  assert.equal(shown.heading, 'Disclosed adviser role');
  assert.match(shown.lead, /Providing financial advice, at the Company’s request/);
  assert.doesNotMatch(JSON.stringify(shown), /was engaged|appointed|letter signed/i);
  assert.deepEqual(record, before);
});

test('a joinder to an existing confidentiality agreement is not a new NDA', () => {
  const record={concept_id:'process.signing',value:{parties:['Dell'],
    agreement_name:'Customary joinder to the Company’s confidentiality agreement with Party B',
    signing_date:'Between September 19, 2024 and September 20, 2024',conditions:[]}};
  const before=structuredClone(record),shown=projectReadingRecord(record);
  assert.equal(shown.heading,'Joinder signed');
  assert.match(shown.lead,/^Dell signed Customary joinder/);
  assert.match(shown.lead,/Company’s confidentiality agreement with Party B/);
  assert.doesNotMatch(JSON.stringify(shown),/NDA Signed|Dell, Company|between Dell/i);
  assert.deepEqual(record,before);
});

test('advice and opinion wording preserves reported-only and non-delivery states', () => {
  assert.equal(projectReadingRecord({ concept_id: 'adviser.opinion', value: {
    adviser: 'Goldman Sachs', recipient: 'the Board', delivery_state: 'DELIVERED'
  } }).lead, 'Goldman Sachs gave an opinion to the Board.');
  assert.equal(projectReadingRecord({ concept_id: 'adviser.opinion', value: {
    adviser: 'Goldman Sachs', delivery_state: 'DELIVERED'
  } }).lead, 'Goldman Sachs gave an opinion.');
  const reported = projectReadingRecord({ concept_id: 'adviser.advice', value: {
    adviser: 'Legal counsel', recipient: 'the Board', subject: 'Regulatory matters',
    disclosed_substance: null, substance_disclosure: 'ADVICE_REPORTED_ONLY'
  } });
  assert.equal(reported.lead,
    'Advice was reported from Legal counsel to the Board about Regulatory matters.');
  assert.deepEqual(reported.bullets, ['Substance not stated.']);
  assert.deepEqual(reported.tags, ['Adviser']);
  const notDelivered = projectReadingRecord({ concept_id: 'adviser.opinion', value: {
    adviser: 'BofA Securities', recipient: 'the Board', subject: 'Fairness of the consideration',
    disclosed_conclusion: null, delivery_state: 'EXPRESSLY_NOT_DELIVERED',
    qualifications: ['BofA was not engaged to render an opinion.']
  } });
  assert.equal(notDelivered.lead, 'BofA Securities did not deliver an opinion to the Board.');
  assert.ok(notDelivered.bullets.includes('BofA was not engaged to render an opinion.'));
  assert.ok(notDelivered.bullets.some(item => /expressly not delivered/.test(item)));
});

test('long CVR terms split into readable bullets without losing semicolon text', () => {
  const consideration = 'Up to $37.00 under a CVR: $7.50 on milestone one; $7.50 on milestone two; and $22.00 on milestone three.';
  const result = projectReadingRecord({ concept_id: 'bid.proposal', value: {
    bidder: 'Party 1', target: 'Metsera', proposal_date: null,
    consideration, proposal_label: null, source_binding_characterisation: null
  } });
  assert.deepEqual(result.bullets, [
    'Consideration: Up to $37.00 under a CVR: $7.50 on milestone one;',
    '$7.50 on milestone two;',
    'and $22.00 on milestone three.'
  ]);
  assert.equal(result.bullets.join(' ').replace('Consideration: ', ''), consideration);
  assert.deepEqual(result.compact.sections.find(section => section.kind === 'DETAILS').items,
    result.bullets);
});

test('exclusivity shows the stated endpoint and marks a calendar calculation as non-contractual', () => {
  const result = projectReadingRecord({ concept_id: 'exclusivity.request', value: {
    request_date: '2025-08-15', requester: 'Party 2', counterparty: 'Metsera',
    scheduled_end_at: 'September 8, 2025, 9:00 a.m. Eastern Time',
    conditions: ['Subject to agreement on the outstanding CVR milestones.']
  } });
  assert.equal(result.lead, 'Party 2 requested exclusivity from Metsera.');
  assert.deepEqual(result.bullets, [
    'Scheduled end: September 8, 2025, 9:00 a.m. Eastern Time',
    'Subject to agreement on the outstanding CVR milestones.'
  ]);
  assert.deepEqual(result.derived_values, [{
    text: '24 calendar days',
    explanation: 'Calculated from the stated request date to the stated scheduled end date. This is not a contractual duration. The start time is unknown, and no legal day-count convention is applied.'
  }]);
  assert.doesNotMatch(result.lead, /24|September|2025/);
  assert.deepEqual(result.compact.sections, [{ kind: 'SUMMARY', tokens: [
    { kind: 'PARTY', text: 'Party 2', role: 'REQUESTER' },
    { kind: 'TEXT', text: 'requested' },
    { kind: 'CATEGORY', text: 'exclusivity' },
    { kind: 'TEXT', text: 'from' },
    { kind: 'PARTY', text: 'Metsera', role: 'COUNTERPARTY' }
  ] }, { kind: 'DETAILS', items: [
    'Scheduled end: September 8, 2025, 9:00 a.m. Eastern Time'
  ] }, { kind: 'QUALIFICATIONS', items: [
    'Subject to agreement on the outstanding CVR milestones.'
  ] }]);
});

test('conditional exclusivity uses party pills and does not repeat its category', () => {
  const result = projectReadingRecord({ concept_id: 'exclusivity.conditional_authorisation',
    value: { authorisation_date: '2025-08-16', decision_maker: 'the Board',
      authorised_counterparty: 'Party 2', scheduled_end_at: '2025-09-08 09:00 Eastern Time',
      conditions: [
        'Unless Party 1 made a revised, detailed proposal above the August 11 Party 2 Proposal',
        'Provided that alignment could be reached on the outstanding CVR milestone items'
      ] } });
  const summary = result.compact.sections[0];
  assert.deepEqual(summary.tokens, [
    { kind: 'PARTY', text: 'Board', role: 'DECISION_MAKER' },
    { kind: 'TEXT', text: 'conditionally authorised' },
    { kind: 'CATEGORY', text: 'exclusivity' },
    { kind: 'TEXT', text: 'for' },
    { kind: 'PARTY', text: 'Party 2', role: 'COUNTERPARTY' }
  ]);
  assert.equal(summary.tokens.filter(token => /exclusivity/i.test(token.text)).length, 1);
  assert.deepEqual(result.compact.sections.at(-1), {
    kind: 'QUALIFICATIONS', items: result.bullets.slice(1)
  });

  const entered = projectReadingRecord({ concept_id: 'exclusivity.entered', value: {
    parties: ['Metsera', 'Party 2', 'Co-investor'], conditions: [] } });
  assert.deepEqual(entered.compact.parties.map(row => row.text),
    ['Metsera', 'Party 2', 'Co-investor']);
  assert.deepEqual(entered.compact.sections[0].tokens.slice(-3), [
    { kind: 'PARTY', text: 'Party 2', role: 'COUNTERPARTY' },
    { kind: 'TEXT', text: 'and' },
    { kind: 'PARTY', text: 'Co-investor', role: 'COUNTERPARTY' }
  ]);
});

test('an ISO exclusivity endpoint is readable and retains its stated offset', () => {
  const result = projectReadingRecord({ concept_id: 'exclusivity.request', value: {
    request_date: '2025-08-15', requester: 'Party 2', counterparty: 'Metsera',
    scheduled_end_at: '2025-09-08T09:00:00-04:00', conditions: []
  } });
  assert.deepEqual(result.bullets, ['Scheduled end: September 8, 2025, 9:00 a.m. UTC-04:00']);
  assert.equal(result.derived_values[0].text, '24 calendar days');
});

test('meeting records name a Board meeting and retain disclosed attendees', () => {
  const meeting = projectReadingRecord({ concept_id: 'meeting.occurrence', value: {
    meeting_date: '2025-08-11', meeting_label: 'Later that day, the Board held a meeting',
    subject: 'Party 2 proposal', substance: 'The Board discussed the proposal.'
  } });
  assert.equal(meeting.heading, 'Board meeting');
  assert.equal(meeting.lead, 'The Board held a meeting.');
  assert.equal(meeting.relative_time, 'Later that day');
  assert.doesNotMatch(meeting.lead, /2025-08-11|Later that day/);
  assert.equal(meeting.compact.subject, 'Party 2 proposal');
  assert.equal(meeting.compact.substance, 'The Board discussed the proposal.');
  const attendance = projectReadingRecord({ concept_id: 'meeting.attendance', value: {
    attendee_name: 'Goldman Sachs', attendee_role: 'financial adviser'
  } });
  assert.deepEqual(attendance.participants, ['Goldman Sachs']);
  assert.deepEqual(attendance.compact.attendance,
    [{ name: 'Goldman Sachs', role: 'financial adviser' }]);
  assert.deepEqual(attendance.compact.sections[0], { kind: 'SUMMARY', tokens: [
    { kind: 'CATEGORY', text: 'Meeting attendance' },
    { kind: 'PARTY', text: 'Goldman Sachs', role: 'ATTENDEE' },
    { kind: 'DETAIL', text: 'financial adviser' }
  ] });
});

test('actual recorded Board labels move later wording and only the meeting date', () => {
  const january = projectReadingRecord({ concept_id: 'meeting.occurrence', value: {
    meeting_date: '2025-01-23', meeting_label: 'Board meeting later on January 23, 2025'
  } });
  assert.equal(january.heading, 'Board meeting');
  assert.equal(january.lead, 'Board meeting.');
  assert.equal(january.relative_time, 'later');
  const august = projectReadingRecord({ concept_id: 'meeting.occurrence', value: {
    meeting_date: '2025-08-15',
    meeting_label: 'Later Board meeting on August 15, concerning the August 15 Party 1 Call'
  } });
  assert.equal(august.heading, 'Board meeting');
  assert.equal(august.lead, 'Board meeting concerning the August 15 Party 1 Call.');
  assert.equal(august.relative_time, 'Later');
  assert.match(august.lead, /August 15 Party 1 Call/);
  assert.equal((august.lead.match(/August 15/g) || []).length, 1);
});

test('unknown concepts use the existing account only as a safe detail fallback', () => {
  const result = projectReadingRecord({ concept_id: 'unknown.concept', value: { actor: 'A' } });
  assert.deepEqual(result, { heading: 'Saved proposal', lead: null, bullets: [], tags: [],
    relative_time: null, derived_values: [], participants: [], topic: null,
    compact: { parties: [], sections: [{ kind: 'SUMMARY', tokens: [
      { kind: 'CATEGORY', text: 'Saved proposal' }
    ] }] } });
});

test('hostile accessors are refused without execution and output is detached plain data', () => {
  let calls = 0;
  const record = {};
  Object.defineProperty(record, 'concept_id', { enumerable: true, get() { calls += 1; return 'bid.proposal'; } });
  assert.throws(() => projectReadingRecord(record), /ORDINARY_READING_RECORD_INVALID/);
  assert.equal(calls, 0);
  const input = { concept_id: 'process.material_event', value: { event_date: null,
    relative_time: null, actors: ['A'], subject: null, description: 'A description.', conditions: [] } };
  const result = projectReadingRecord(input);
  result.participants.push('B');
  assert.deepEqual(input.value.actors, ['A']);
});
