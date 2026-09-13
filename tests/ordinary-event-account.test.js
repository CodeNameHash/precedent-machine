'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { PROCESS_EXTRACTION_PROFILE } = require('../lib/storylines/phase1c-process-profile');
const { PHASE2_PROCESS_PROFILE } = require('../lib/storylines/phase2-process-profile');
const { DISCLOSURE_PROCESS_PROFILE } = require('../lib/storylines/phase2-disclosure-profile');
const { projectOrdinaryEventAccount, supportsOrdinaryEventConcept }
  = require('../lib/storylines/ordinary-event-account');

test('proposal account retains date, parties, consideration and exact source characterisation', () => {
  const value = { bidder: 'Party 1', target: 'Metsera', proposal_date: '2025-01-23',
    consideration: '$2.0 billion in cash, representing a price of $21.13 per share',
    proposal_label: 'January 23 Party 1 Proposal', source_binding_characterisation: 'non-binding proposal' };
  const account = projectOrdinaryEventAccount('bid.proposal', value);
  assert.deepEqual(account.summary.map(row => row.field),
    ['proposal_date', 'bidder', 'target', 'consideration', 'proposal_label']);
  assert.deepEqual(account.qualifiers, [{ field: 'source_binding_characterisation',
    text: 'non-binding proposal' }]);
  assert.equal(account.lead,
    'On 2025-01-23, Party 1 made January 23 Party 1 Proposal to Metsera: $2.0 billion in cash, representing a price of $21.13 per share.');
  assert.deepEqual(projectOrdinaryEventAccount('bid.proposal', Object.fromEntries(
    Object.entries(value).reverse())), account);
});

test('conditional decision retains every condition and relative timing beside an unstated date', () => {
  const account = projectOrdinaryEventAccount('governance.decision', {
    decision_date: null, relative_time: 'Following discussion', decision_body: 'the Board',
    decision_action: 'Continue discussions', subject: 'the proposal',
    conditions: ['Only if value improved.', 'Subject to closing certainty.'], related_event_references: [] });
  assert.deepEqual(account.summary.slice(0, 2), [
    { field: 'decision_date', text: 'Exact date not stated' },
    { field: 'relative_time', text: 'Following discussion' }
  ]);
  assert.deepEqual(account.qualifiers, [{ field: 'conditions',
    text: 'Only if value improved.; Subject to closing certainty.' }]);
});

test('reported-only advice and non-delivery opinion do not invent a conclusion', () => {
  const advice = projectOrdinaryEventAccount('adviser.advice', { advice_date: null,
    relative_time: 'After the initial public offering', adviser: 'Goldman Sachs', recipient: 'Metsera',
    subject: 'Various proposals', disclosed_substance: null,
    substance_disclosure: 'ADVICE_REPORTED_ONLY' });
  assert.deepEqual(advice.summary.find(row => row.field === 'disclosed_substance'),
    { field: 'disclosed_substance', text: 'Not stated' });
  assert.deepEqual(advice.qualifiers, [{ field: 'substance_disclosure',
    text: 'advice reported only' }]);
  assert.match(advice.lead, /^After the initial public offering: Advice was reported/);
  const opinion = projectOrdinaryEventAccount('adviser.opinion', { opinion_date: null,
    adviser: 'BofA Securities', recipient: null, subject: 'Fairness', disclosed_conclusion: null,
    delivery_state: 'EXPRESSLY_NOT_DELIVERED', qualifications: [
      'BofA Securities was not engaged to render the opinion.' ] });
  assert.deepEqual(opinion.summary.find(row => row.field === 'disclosed_conclusion'),
    { field: 'disclosed_conclusion', text: 'Not stated' });
  assert.deepEqual(opinion.qualifiers.map(row => row.field), ['qualifications', 'delivery_state']);
});

test('unknown categories use the explicit full-detail fallback', () => {
  assert.deepEqual(projectOrdinaryEventAccount('unknown.concept', { actor: 'A' }), {
    supported: false, heading: 'Saved proposal', summary: [], qualifiers: [] });
});

test('literal acronyms remain unchanged while known machine states become readable', () => {
  const account = projectOrdinaryEventAccount('adviser.fee', { adviser: 'BofA Securities',
    amount: '10000000', currency: 'USD', payment_timing: 'CONTINGENT' });
  assert.deepEqual(account.summary.find(row => row.field === 'currency'),
    { field: 'currency', text: 'USD' });
  assert.deepEqual(account.summary.find(row => row.field === 'payment_timing'),
    { field: 'payment_timing', text: 'contingent' });
  const contact = projectOrdinaryEventAccount('contact.event', { actors: ['Metsera'],
    contact_form: 'IPO', subject: 'ARCH' });
  assert.deepEqual(contact.summary.find(row => row.field === 'contact_form'),
    { field: 'contact_form', text: 'IPO' });
});

test('reported-only advice states that disclosed substance is absent', () => {
  const account = projectOrdinaryEventAccount('adviser.advice', { adviser: 'Goldman Sachs',
    recipient: 'Metsera', subject: 'the proposals', disclosed_substance: null,
    substance_disclosure: 'ADVICE_REPORTED_ONLY' });
  assert.equal(account.lead,
    'Advice was reported from Goldman Sachs to Metsera about the proposals; its substance is not stated.');
});

test('every active process profile category has a defined short-account format', () => {
  for (const profile of [PROCESS_EXTRACTION_PROFILE, PHASE2_PROCESS_PROFILE,
    DISCLOSURE_PROCESS_PROFILE]) {
    for (const conceptId of Object.keys(profile.concepts)) {
      assert.equal(supportsOrdinaryEventConcept(conceptId), true, conceptId);
    }
  }
});

test('a singular disclosure qualification remains visible', () => {
  const account = projectOrdinaryEventAccount('adviser.disclosure_methodology', {
    adviser: 'Goldman Sachs', scope: 'selected companies', subject: 'financial analysis',
    information_source: 'public filings', qualification: 'unless otherwise indicated' });
  assert.deepEqual(account.qualifiers, [
    { field: 'qualification', text: 'unless otherwise indicated' }
  ]);
});

test('contact and signing leads name the actors and action without inventing direction', () => {
  const contact = projectOrdinaryEventAccount('contact.event', {
    contact_date: 'November 4, 2025', relative_time: null,
    actors: ['Metsera', 'Novo Nordisk'], contact_form: 'Telephone call',
    subject: 'The revised proposal', conditions: ['Subject to Board consideration.']
  });
  assert.equal(contact.lead,
    'November 4, 2025: Contact involving Metsera and Novo Nordisk: The revised proposal. Form: Telephone call.');
  assert.deepEqual(contact.qualifiers,
    [{ field: 'conditions', text: 'Subject to Board consideration.' }]);
  const signing = projectOrdinaryEventAccount('process.signing', {
    signing_date: null, relative_time: 'Following the Board meeting',
    parties: ['Metsera', 'Pfizer', 'Merger Sub'], agreement_name: 'the Merger Agreement'
  });
  assert.equal(signing.lead,
    'Following the Board meeting: Metsera, Pfizer and Merger Sub signed the Merger Agreement.');
  assert.equal(signing.summary[0].text, 'Exact date not stated');
});

test('recorded negotiation lead preserves the exact attributed position and deadline', () => {
  const fixture = require('./fixtures/phase2-recorded-metsera-deal-jump-linked-result.json');
  const value = fixture.records.find(record =>
    record.candidate.concept_id === 'negotiation.event').candidate.value;
  const before = structuredClone(value);
  const account = projectOrdinaryEventAccount('negotiation.event', value);
  assert.equal(account.lead,
    `November 4, 2025: Novo Nordisk and Metsera held negotiations regarding ${value.subject}. ${value.disclosed_position}`);
  assert.doesNotMatch(account.lead, /\b(?:Actor|Position of|Negotiation record)\b/);
  assert.deepEqual(account.qualifiers.find(row => row.field === 'conditions'),
    { field: 'conditions', text: value.conditions.join('; ') });
  assert.deepEqual(value, before);
});

test('recorded governance action and subject remain separately punctuated sentences', () => {
  const fixture = require('./fixtures/phase2-recorded-constellation-projection-count.json');
  const value = fixture.completed_model_record.response.output.candidates.find(candidate =>
    candidate.concept_id === 'governance.decision').value;
  const before = structuredClone(value);
  const account = projectOrdinaryEventAccount('governance.decision', value);
  assert.equal(account.lead,
    `${value.decision_date}: ${value.decision_body}: ${value.decision_action} Subject: ${value.subject}`);
  assert.doesNotMatch(account.lead, /\. \(|\.\./);
  assert.deepEqual(value, before);
});

test('recorded exclusive-access request remains a negotiating position, not completed negotiations', () => {
  const fixture = require('./fixtures/phase2-recorded-metsera-exclusivity-lifecycle.json');
  const candidate = fixture.known_audit_failures[2].request.candidates[5];
  assert.equal(candidate.candidate_id,
    'candidate:491a7c3db36263d9c4c4f6354efb6655a0c22ff8955e78e0b2f76fee6d77e04e');
  const before = structuredClone(candidate.value);
  const account = projectOrdinaryEventAccount(candidate.concept_id, candidate.value);
  assert.match(account.lead, /held negotiations/);
  assert.doesNotMatch(account.lead, /\b(?:Actor|Position of|Negotiation record)\b/);
  assert.ok(account.lead.includes(candidate.value.disclosed_position));
  assert.deepEqual(candidate.value, before);
});

test('a fragmentary negotiating position retains its disclosed owner', () => {
  const value = { negotiation_date: null, relative_time: null,
    actors: ['Metsera', 'Pfizer'], position_owner: 'Metsera', subject: 'Definitive documents',
    disclosed_position: 'Willingness to negotiate definitive documentation.', conditions: [] };
  const account = projectOrdinaryEventAccount('negotiation.event', value);
  assert.equal(account.lead,
    'Metsera and Pfizer held negotiations regarding Definitive documents. The disclosure attributes this position to Metsera: Willingness to negotiate definitive documentation.');
});
