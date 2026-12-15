'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const React = require('react');
const cheerio = require('cheerio');
const { renderToStaticMarkup } = require('react-dom/server');
const { proposalDealValues } = require('../lib/storylines/proposal-deal-value');
const { LawyerEventBody } = require('../components/storylines/LawyerEventBody');

const term = (text, source_units = [2]) => ({ label: 'Consideration', text, source_units, record_ids: ['claim'] });
const typed = (amount, source_units = [2], extra = {}) => ({
  amount, amount_basis: 'AGGREGATE', currency: '$', origin: 'SOURCE_REPORTED', source_units, ...extra
});

test('same per-share and aggregate source values display the explicit whole-deal figure', () => {
  const values = proposalDealValues({
    terms: [term('Approximately $4.5 billion aggregate consideration, reported as $39.51 per share.')],
    values: [typed('4500000000', [2], { record_ids: ['aggregate'] }),
      { amount: '39.51', amount_basis: 'PER_SHARE', currency: '$', origin: 'SOURCE_REPORTED', source_units: [2] }]
  });
  assert.equal(values.length, 1);
  assert.equal(values[0].display, 'Approximately $4.5 billion aggregate consideration');
  assert.equal(values[0].source, 'TYPED');
  assert.equal(values[0].qualifier, 'APPROXIMATE');
  assert.deepEqual(values[0].source_units, [2]);
});

test('an explicit aggregate-only term is a safe fallback without typed values', () => {
  const values = proposalDealValues({ terms: [term('$4 billion aggregate consideration')] });
  assert.equal(values.length, 1);
  assert.equal(values[0].source, 'TERM');
  assert.equal(values[0].amount, '4000000000');
  assert.equal(values[0].basis, 'AGGREGATE');
});

test('unbound textual aggregate wording is not promoted', () => {
  assert.deepEqual(proposalDealValues({ terms: [{ label: 'Consideration', text: '$4 billion aggregate consideration', source_units: [2] }] }), []);
});

test('a source-bound typed aggregate can supply the whole-deal row when the term has only per-share wording', () => {
  const values = proposalDealValues({
    terms: [term('$39.51 per share')],
    values: [typed('4500000000', [2], { subject: 'Total equity value' })]
  });
  assert.equal(values.length, 1);
  assert.equal(values[0].source, 'TYPED');
  assert.equal(values[0].basis, 'EQUITY_VALUE');
  assert.match(values[0].display, /\$4,500,000,000 total equity value/);
});

test('typed source wording keeps its stated aggregate qualifier and basis', () => {
  const values = proposalDealValues({
    terms: [term('$39.51 per share')],
    values: [typed('4500000000', [2], { text: 'Approximately $4.5 billion total equity value' })]
  });
  assert.equal(values[0].display, 'Approximately $4.5 billion total equity value');
  assert.equal(values[0].qualifier, 'APPROXIMATE');
});

test('typed qualifiers are retained when the source text has no display wording', () => {
  const values = proposalDealValues({
    terms: [term('$39.51 per share')],
    values: [typed('5000000000', [2], { subject: 'Transaction value', qualifier: 'UP_TO' })]
  });
  assert.equal(values[0].display, 'Up to $5,000,000,000 transaction value');
  assert.equal(values[0].qualifier, 'UP_TO');
});

test('typed ranges keep both bounds and inherit the term record binding', () => {
  const values = proposalDealValues({
    terms: [term('$39.51 per share')],
    values: [typed('5000000000', [2], { subject: 'Total equity value', qualifier: 'RANGE', amount_low: '4000000000', amount_high: '5000000000', record_ids: [] })]
  });
  assert.equal(values[0].display, '$4,000,000,000 to $5,000,000,000 total equity value');
  assert.deepEqual(values[0].record_ids, ['claim']);
});

test('range and approximate qualifiers remain visible', () => {
  const range = proposalDealValues({ terms: [term('$4 billion to $5 billion aggregate consideration')] });
  const approximate = proposalDealValues({ terms: [term('Up to approximately $5 billion transaction value')] });
  assert.equal(range[0].display, '$4 billion to $5 billion aggregate consideration');
  assert.equal(range[0].qualifier, 'RANGE');
  assert.equal(approximate[0].qualifier, 'APPROXIMATE_UP_TO');
  assert.equal(approximate[0].basis, 'TRANSACTION_VALUE');
});

test('fees and ordinary numerical clauses are excluded', () => {
  assert.deepEqual(proposalDealValues({ terms: [
    { label: 'Termination fee · Buyer', text: '$100 million aggregate fee', source_units: [2] },
    term('The termination fee is $100 million aggregate, while the offer remains under discussion.')
  ] }), []);
});

test('different whole-deal bases are kept as separate source figures', () => {
  const values = proposalDealValues({ terms: [term('$4 billion total equity value and $5 billion enterprise value')] });
  assert.deepEqual(values.map(value => [value.basis, value.display]), [
    ['EQUITY_VALUE', '$4 billion total equity value'],
    ['ENTERPRISE_VALUE', '$5 billion enterprise value']
  ]);
});

test('CVR amounts are not added to the explicit whole-deal amount', () => {
  const values = proposalDealValues({ terms: [term('$4 billion aggregate consideration plus a CVR for up to $2 billion on milestones')] });
  assert.equal(values.length, 1);
  assert.equal(values[0].amount, '4000000000');
  assert.equal(values[0].display, '$4 billion aggregate consideration');
});

test('component cash and contingent consideration labels are not whole-deal totals', () => {
  assert.deepEqual(proposalDealValues({ terms: [term('$4 billion aggregate cash plus stock consideration')] }), []);
  assert.deepEqual(proposalDealValues({ terms: [{ label: 'Contingent consideration', text: '$4 billion aggregate consideration', source_units: [2], record_ids: ['claim'] }] }), []);
  assert.deepEqual(proposalDealValues({ terms: [term('$4 billion aggregate consideration contingent on milestones')] }), []);
  assert.deepEqual(proposalDealValues({ terms: [term('$39.51 per share')], values: [typed('4000000000', [2], { subject: 'Aggregate closing cash' })] }), []);
});

test('prior and rival aggregate figures do not displace the current total', () => {
  const values = proposalDealValues({ terms: [term('Prior offer was $3 billion aggregate consideration; current proposal is $4 billion aggregate consideration.')] });
  assert.deepEqual(values.map(value => value.amount), ['4000000000']);
});

test('aggregate closing cash is not promoted when it is only one consideration component', () => {
  const values = proposalDealValues({ terms: [term('aggregate up to $6.5bn closing cash plus a CVR for up to $4bn on milestones')] });
  assert.deepEqual(values, []);
});

test('a typed exact match does not duplicate its explicit source phrase', () => {
  const values = proposalDealValues({
    terms: [term('Approximately $4.5 billion aggregate consideration, reported as $39.51 per share.')],
    values: [typed('4500000000', [2], { qualifier: 'APPROXIMATE' })]
  });
  assert.equal(values.length, 1);
  assert.equal(values[0].display, 'Approximately $4.5 billion aggregate consideration');
});

test('timeline shows a compact deal value row alongside the per-share proposal', () => {
  const styles = new Proxy({}, { get: (_target, key) => key });
  const markup = renderToStaticMarkup(React.createElement(LawyerEventBody, {
    styles,
    card: { kind: 'proposal', title: 'Proposal', party: 'Bidder', partyLabel: 'FROM', terms: [
      term('Approximately $4.5 billion aggregate consideration, reported as $39.51 per share.')
    ] },
    proposalEntry: { values: [typed('4500000000')] }
  }));
  const $ = cheerio.load(markup);
  assert.equal($('[data-deal-value] dt').text(), 'Deal value');
  assert.match($('[data-deal-value] dd').text(), /Approximately \$4\.5 billion aggregate consideration/);
  assert.match($('.proposalHero').text(), /\$39\.51 per share/);
});
