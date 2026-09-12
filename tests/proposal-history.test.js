'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const { ProposalHistory, proposalChartPoints, proposalHistoryRows }
  = require('../components/storylines/ProposalHistory');
const styles = new Proxy({}, { get: (_, key) => key });
const money = (amount, extra = {}) => ({ display: `$${amount} per share`, amount,
  unit: 'PER_SHARE', currency: 'USD', basis: 'STATED', maximum: false, ...extra });
const row = (number, proposal) => ({ occurrenceId: 'occurrence:' + String(number).repeat(64),
  timing: { state: 'EXACT_DATE', label: `2025-08-${10 + number}` }, proposal, hasIssue: false });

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
  assert.equal((html.match(/Total:/g) || []).length, 1);
  assert.equal((html.match(/>Jump to event</g) || []).length, 2);
  assert.ok(html.indexOf('$21.13 per share') < html.indexOf('Total:'));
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
