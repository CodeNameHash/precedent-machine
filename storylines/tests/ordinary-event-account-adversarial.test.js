'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { projectOrdinaryEventAccount }
  = require('../lib/storylines/ordinary-event-account');

const cases = {
  conditionalAuthority: {
    candidate_id: 'candidate:b79360373d5a8bf3bf1e4c5db73d566e247d52d990ae9557c04aa05f1f73b207',
    concept_id: 'exclusivity.conditional_authorisation',
    value: { authorisation_date: '2025-08-16', decision_maker: 'the Board',
      authorised_counterparty: 'Party 2', related_bid_reference: null,
      scheduled_end_at: 'September 8, 2025, 9:00 a.m. Eastern Time', conditions: [
        'Unless Party 1 made a revised, detailed proposal at a level above the August 11 Party 2 Proposal and including a very large termination fee if the transaction was terminated due to failure to obtain regulatory clearance.',
        'Alignment could be reached on the outstanding CVR milestone items.'
      ] }
  },
  adviserFee: {
    candidate_id: 'candidate:f47e379adb15cd7e45277e0afe7fb87c07a72470012f3668b12600ccfe4397a7',
    concept_id: 'adviser.fee',
    value: { adviser: 'BofA Securities', client: null, amount: '10000000', currency: 'USD',
      amount_basis: 'AGGREGATE', formula: null, payment_conditions: ['Closing of the Merger'],
      payment_timing: 'CONTINGENT', engagement_reference: null }
  },
  adviserOpinion: {
    candidate_id: 'candidate:6b574f074eb73afc8112baf01975f86ab28b03d16ad2b46f381c51b8088c2c5d',
    concept_id: 'adviser.opinion',
    value: { opinion_date: null, relative_time: null, adviser: 'BofA Securities', recipient: null,
      subject: 'Fairness, from a financial point of view, of the Merger Consideration to be paid to the holders of Metsera common stock',
      disclosed_conclusion: null, opinion_form: null, written_opinion_date: null,
      delivery_state: 'EXPRESSLY_NOT_DELIVERED',
      qualifications: ['BofA Securities was not engaged to render the opinion.'],
      advice_reference: null }
  },
  incompleteBid: {
    candidate_id: 'candidate:2ff026552a69c53b43ee27442303c48a8bbd77b9bc60d3522dfc8637b1941a07',
    concept_id: 'bid.proposal',
    value: { bidder: 'Pfizer', target: 'Metsera', proposal_date: '2025-08-11',
      consideration: null, source_binding_characterisation: 'non-binding proposals' }
  },
  reportedAdvice: {
    candidate_id: 'candidate:855ec14a71efaef0fd3b74cc901e32629b33f7e97c7c18ab3d97055deea04d03',
    concept_id: 'adviser.advice',
    value: { advice_date: null, relative_time: 'After Metsera’s initial public offering',
      adviser: 'Goldman Sachs', recipient: 'Metsera',
      subject: 'Advice and analyses in respect of the various proposals received',
      disclosed_substance: null, meeting_reference: null,
      substance_disclosure: 'ADVICE_REPORTED_ONLY' }
  }
};

function account(row, value = row.value) {
  return projectOrdinaryEventAccount(row.concept_id, value);
}

function displayedText(projected) {
  return [...projected.summary, ...projected.qualifiers]
    .map(row => `${row.field}: ${row.text}`).join('\n');
}

test('conditional authority exposes both exact stored conditions', () => {
  const text = displayedText(account(cases.conditionalAuthority));
  for (const condition of cases.conditionalAuthority.value.conditions) assert.match(text,
    new RegExp(condition.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
});

test('adviser fee exposes the exact payment condition and contingent timing', () => {
  const text = displayedText(account(cases.adviserFee));
  assert.match(text, /Closing of the Merger/);
  assert.match(text, /payment_timing: contingent/);
});

test('non-delivery opinion exposes qualification and missing critical date', () => {
  const text = displayedText(account(cases.adviserOpinion));
  assert.match(text, /BofA Securities was not engaged to render the opinion\./);
  assert.match(text, /delivery_state: expressly not delivered/);
  assert.match(text, /opinion_date: Exact date not stated/);
});

test('incomplete bid exposes binding characterisation and missing consideration', () => {
  const text = displayedText(account(cases.incompleteBid));
  assert.match(text, /non-binding proposals/);
  assert.match(text, /consideration: Not stated/);
});

test('reported-only advice exposes state and missing disclosed substance', () => {
  const text = displayedText(account(cases.reportedAdvice));
  assert.match(text, /substance_disclosure: advice reported only/);
  assert.match(text, /disclosed_substance: Not stated/);
});

test('account projection is invariant to stored object key order', () => {
  const row = cases.conditionalAuthority;
  const reversed = Object.fromEntries(Object.entries(row.value).reverse());
  assert.deepEqual(account(row, reversed), account(row));
});
