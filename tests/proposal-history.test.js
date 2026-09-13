'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
require.extensions['.css'] = module => { module.exports = new Proxy({}, {
  get: (_target, key) => String(key)
}); };
const { ProposalHistory, proposalChartPoints, proposalHistoryRows }
  = require('../components/storylines/ProposalHistory');
const styles = new Proxy({}, { get: (_, key) => key });
const money = (amount, extra = {}) => ({ display: `$${amount} per share`, amount,
  unit: 'PER_SHARE', currency: 'USD', basis: 'STATED', maximum: false, ...extra });
const row = (number, proposal) => ({ occurrenceId: 'occurrence:' + String(number).repeat(64),
  timing: { state: 'EXACT_DATE', label: `2025-08-${10 + number}`, sort_key: `2025-08-${10 + number}` }, proposal, hasIssue: false });

test('the chart uses the verified exact day even when the date label is source wording', () => {
  const entry = row(1, { per_share: money('39'), components: [] });
  entry.timing = { state: 'EXACT_DATE', label: 'September 10, 2025', sort_key: '2025-09-10' };
  assert.equal(proposalChartPoints([entry])[0].date, Date.parse('2025-09-10T00:00:00Z'));
  entry.timing.sort_key = '2025-02-31';
  assert.deepEqual(proposalChartPoints([entry]), []);
});

test('unparsed proposal terms keep their event link without claiming no value was stated', () => {
  const rows = [row(1, { bidder: 'Party 1', per_share: null, aggregate: null, components: [] })];
  const html = renderToStaticMarkup(React.createElement(ProposalHistory, { rows, styles, onJump() {} }));
  assert.ok(html.includes('See event for proposal terms.'));
  assert.ok(html.includes('Jump to event'));
  assert.ok(!html.includes('no stated value'));
});

test('chart separates stated upfront value from the contingent maximum and never infers aggregate value', () => {
  const rows = [row(1, { bidder: 'Pfizer', per_share: money('39.00', { maximum: true }),
    aggregate: null, components: [money('34.00', { kind: 'UPFRONT' }),
      money('5.00', { kind: 'CVR', contingent: true, maximum: true })] }),
  row(2, { bidder: 'Party 1', per_share: money('21.13'), components: [],
    aggregate: { display: '$2.0 billion total', amount: '2.0', scale: 'BILLION', basis: 'STATED' } })];
  const points = proposalChartPoints(rows);
  assert.deepEqual(points.map(point => [point.kind, point.amount]),
    [['upfront', 34], ['maximum', 39], ['upfront', 21.13]]);
  const html = renderToStaticMarkup(React.createElement(ProposalHistory, { rows, styles, onJump() {} }));
  assert.ok(html.includes('Stated proposal values over time'));
  assert.ok(html.includes('Dashed: maximum including contingent payments.'));
  assert.equal((html.match(/\$2\.0 billion total/g) || []).length, 1);
  assert.equal((html.match(/>Jump to event</g) || []).length, 2);
  assert.ok(html.indexOf('$21.13 per share') < html.indexOf('$2.0 billion total'));
});

test('unknown dates, absent amounts, non-USD amounts and unlabelled calculations are not plotted', () => {
  const original = row(1, { per_share: money('39.00'), components: [] });
  for (const changed of [
    { ...original, timing: { state: 'RELATIVE_ONLY', label: 'Later' } },
    row(1, { per_share: money(null), components: [] }),
    row(1, { per_share: money('39', { currency: 'EUR' }), components: [] }),
    row(1, { per_share: money('39', { basis: 'CALCULATED' }), components: [] })
  ]) assert.deepEqual(proposalChartPoints([changed]), []);
});

test('sidebar uses only matching topic member IDs, not other disclosures in the same event group', () => {
  const member = (number, concept) => ({ occurrence_id: `occurrence:${number}`,
    concept_id: concept, reading: { compact: { proposal: { bidder: `Party ${number}` } } } });
  const groups = [{ group_id: 'group', timing: {}, members: [member(1, 'bid.proposal'),
    member(2, 'bid.proposal'), member(3, 'governance.decision')],
  topics: [{ key: 'bids:Party 1', occurrence_ids: ['occurrence:1'] }] }];
  assert.deepEqual(proposalHistoryRows(groups, { key: 'bids:Party 1' }).map(row => row.occurrenceId),
    ['occurrence:1']);
});

test('graph retains different payment forms and CVR conditions without implying comparable value', () => {
  const terms = ['$34 cash plus up to $5 CVR payable on clinical milestones.',
    '$45 in an unspecified stock/cash mix plus up to $45 CVR with no specific deadlines.'];
  const rows = terms.map((stated_terms, index) => row(index + 1, {
    bidder: `Party ${index + 1}`, stated_terms,
    per_share: money(index ? '90' : '39', { maximum: true }),
    components: [money(index ? '45' : '34', { kind: 'UPFRONT' })] }));
  const html = renderToStaticMarkup(React.createElement(ProposalHistory, { rows, styles, onJump() {} }));
  assert.ok(html.includes('not comparable economic value'));
  terms.forEach(term => assert.ok(html.includes(term)));
  assert.equal((html.match(/aria-label="[^\"]+clinical milestones/g) || []).length, 2);
});
