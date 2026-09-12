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
  assert.equal(result.heading, 'Bid');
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
  assert.doesNotMatch(`${result.lead}\n${result.bullets.join('\n')}`, /2025-08-11/);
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
      { kind: 'CATEGORY', text: 'Bid' },
      { kind: 'TEXT', text: 'from' },
      { kind: 'PARTY', text: 'Party 1', role: 'BIDDER' },
      { kind: 'TEXT', text: 'at' },
      { kind: 'VALUE', text: '$21.13 per share' },
      { kind: 'TEXT', text: 'in cash' },
      { kind: 'DETAIL', text: '($2.0 billion total)' }
    ] }, { kind: 'QUALIFICATIONS', items: ['non-binding proposal'] }]
  });
});

test('a material description is the lead and diligence access gets a precise heading', () => {
  const result = projectReadingRecord({ concept_id: 'process.material_event', value: {
    event_date: '2025-04-25', relative_time: null,
    actors: ['Metsera', 'Party 3'], subject: 'Virtual data room',
    description: 'Party 3 was granted access to Metsera’s virtual data room.',
    conditions: []
  } });
  assert.equal(result.heading, 'Diligence Access Granted');
  assert.equal(result.lead, 'Party 3 was granted access to Metsera’s virtual data room.');
  assert.deepEqual(result.tags, ['Diligence']);
  assert.equal(result.topic, 'Virtual data room');
  assert.deepEqual(result.compact.sections[0], { kind: 'SUMMARY', tokens: [
    { kind: 'CATEGORY', text: 'Virtual data room' },
    { kind: 'DETAIL', text: 'Party 3 was granted access to Metsera’s virtual data room.' }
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
    actors: ['Metsera'], subject: 'Metsera IPOs',
    description: 'Metsera completed its initial public offering.', conditions: []
  } });
  assert.equal(ipo.compact.sections[0].tokens[0].text, 'Metsera IPOs');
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
  const decline = projectReadingRecord({ concept_id: 'negotiation.event', value: {
    actors: ['representatives of Party 1', 'Metsera'], position_owner: 'Party 1',
    subject: 'Revised proposal',
    disclosed_position: 'Party 1 did not intend to submit a revised proposal at that time.', conditions: []
  } });
  assert.equal(decline.lead,
    'Party 1 informed Metsera that it did not intend to submit a revised proposal at that time.');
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
  assert.deepEqual(result.compact.sections.find(section => section.kind === 'DETAILS').items,
    [substance, 'The analysis was subject to the stated assumptions.']);
});

test('other adviser records retain financial terms through the existing account fallback', () => {
  const result = projectReadingRecord({ concept_id: 'adviser.fee', value: {
    adviser: 'Goldman Sachs', client: 'Metsera', amount: '$45 million', currency: 'USD',
    amount_basis: 'AGGREGATE', formula: '$5 million payable on announcement and $40 million on closing',
    payment_timing: 'MIXED', payment_conditions: ['Closing of the merger.']
  } });
  assert.equal(result.heading, 'Adviser fee');
  assert.deepEqual(result.tags, ['Adviser']);
  for (const text of ['$45 million', '$5 million payable on announcement and $40 million on closing',
    'Closing of the merger.']) assert.ok(result.bullets.some(bullet => bullet.includes(text)));
});

test('advice and opinion wording preserves reported-only and non-delivery states', () => {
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
  assert.deepEqual(result.compact.sections.find(section => section.kind === 'DETAILS').items,
    result.bullets);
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
