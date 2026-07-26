// The three title templates Ben named by hand, pinned.
//
// Ben, 2026-07-26, verbatim: "Don't just say 'Document Executed' say 'Pfizer
// NDA signed' or similar - don't bury the lede. same with advisor engaged etc."
// and, in the brief that followed: "document_executed + agreement_type=nda +
// counterparty Pfizer -> 'Pfizer NDA signed'; advisor_engaged + advisor name +
// side -> 'Goldman Sachs engaged (target)'; proposal_response_given
// valence=reject -> 'Board rejects Pfizer proposal'".
//
// Those three strings are the acceptance criteria for the whole title engine,
// so they get their own assertions rather than living only inside the broader
// adapter and no-raw-keys suites. The point of pinning them is that a future
// change to a shared helper (participant selection, the label maps, the family
// fallbacks) cannot quietly regress the examples Ben actually looked at.
//
// tests/ui/phrasebook/no-raw-keys.test.js covers the other 81 action types for
// the absence rule; this file covers the presence rule for the named three.

'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { buildEventTitle } = require('../../lib/storylines/event-title');

test("document_executed + agreement_type=nda + a bidder-side counterparty reads 'Pfizer NDA signed'", () => {
  const out = buildEventTitle({
    actionType: 'document_executed',
    family: 'F12',
    displayLabel: 'Document executed',
    agreementType: 'nda',
    documentStage: 'execution',
    participants: [
      { name: 'Pfizer', role: 'actor', side: 'bidder', actorType: 'company' },
      { name: 'Metsera', role: 'actor', side: 'target', actorType: 'company' },
    ],
    targetName: 'Metsera',
  });
  assert.equal(out.title, 'Pfizer NDA signed');
  assert.equal(out.rule, 'document_executed:agreement_type+counterparty');
});

test('the Merger Agreement is the deal itself, so it is never prefixed with a party name', () => {
  const out = buildEventTitle({
    actionType: 'document_executed',
    family: 'F12',
    displayLabel: 'Document executed',
    agreementType: 'merger_agreement',
    participants: [
      { name: 'Pfizer', role: 'actor', side: 'bidder', actorType: 'company' },
      { name: 'Metsera', role: 'actor', side: 'target', actorType: 'company' },
    ],
    targetName: 'Metsera',
  });
  assert.equal(out.title, 'Merger Agreement signed');
});

test("advisor_engaged names the advisor and its side: 'Goldman Sachs engaged (target)'", () => {
  const out = buildEventTitle({
    actionType: 'advisor_engaged',
    family: 'F8',
    displayLabel: 'Advisor engaged',
    participants: [{ name: 'Goldman Sachs', role: 'actor', side: 'target', actorType: 'financial_advisor' }],
  });
  assert.equal(out.title, 'Goldman Sachs engaged (target)');
  assert.equal(out.rule, 'advisor_engaged:advisor+side');
});

test('two advisors on one engagement row are joined, not truncated to the first', () => {
  // Metsera's real 2025-09-21 row carries both banks as role='actor'.
  const out = buildEventTitle({
    actionType: 'advisor_engaged',
    family: 'F8',
    displayLabel: 'Advisor engaged',
    participants: [
      { name: 'Goldman Sachs', role: 'actor', side: 'target', actorType: 'financial_advisor' },
      { name: 'Guggenheim Securities', role: 'actor', side: 'target', actorType: 'financial_advisor' },
    ],
  });
  assert.equal(out.title, 'Goldman Sachs and Guggenheim Securities engaged (target)');
});

test("proposal_response_given valence=reject reads 'Board rejects Pfizer proposal'", () => {
  const out = buildEventTitle({
    actionType: 'proposal_response_given',
    family: 'F3',
    displayLabel: 'Response given to proposal',
    valence: 'reject',
    attrs: { on_behalf_of: 'board' },
    participants: [{ name: 'Pfizer', role: 'actor', side: 'bidder', actorType: 'company' }],
  });
  assert.equal(out.title, 'Board rejects Pfizer proposal');
  assert.equal(out.rule, 'proposal_response_given:valence+principal+bidder');
});

test('a response with no recorded valence still names who answered whom, rather than falling back to the bare label', () => {
  // Valence is recorded on only 28 response rows corpus-wide, so this is the
  // path most of them take. It was the one that read "Metsera — response given
  // to proposal" on the page Ben reviewed.
  const out = buildEventTitle({
    actionType: 'proposal_response_given',
    family: 'F3',
    displayLabel: 'Response given to proposal',
    participants: [
      { name: 'Novo Nordisk', role: 'actor', side: 'bidder', actorType: 'company' },
      { name: 'Metsera', role: 'actor', side: 'target', actorType: 'company' },
    ],
    targetName: 'Metsera',
  });
  assert.equal(out.title, 'Metsera responds to Novo Nordisk');
});

test('a title never invents a party: with no participant rows it degrades to the signed display label', () => {
  const out = buildEventTitle({
    actionType: 'document_executed',
    family: 'F12',
    displayLabel: 'Document executed',
    participants: [],
  });
  assert.equal(out.title, 'Document executed');
  assert.equal(out.rule, 'display_label');
});

test('an ambiguous actor set is not resolved by guessing — two acting parties means no name is asserted', () => {
  // v5 records the bidder as role='actor' even on rows where it is the subject
  // under discussion, so "pick the first actor" would attribute acts to the
  // wrong party. Two actors => the family fallback declines to name one.
  const out = buildEventTitle({
    actionType: 'litigation_filed',
    family: 'F15',
    displayLabel: 'Litigation filed',
    participants: [
      { name: 'Federal Trade Commission', role: 'actor', side: null, actorType: 'regulator' },
      { name: 'Pfizer', role: 'actor', side: 'bidder', actorType: 'company' },
    ],
  });
  assert.equal(out.title, 'Litigation filed');
});
