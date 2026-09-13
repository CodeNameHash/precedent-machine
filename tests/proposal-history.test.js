'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
require.extensions['.css'] = module => { module.exports = new Proxy({}, {
  get: (_target, key) => String(key)
}); };
const { ProposalHistory, ProposalChart, proposalChartPoints, proposalHistoryRows,
  proposalRowAnchor, componentLabel, ProposalCalculations }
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

test('only an exact saved calculation link attaches economics to its proposal', () => {
  const proposal = { occurrence_id: row(1).occurrenceId, concept_id: 'bid.proposal',
    reading: { compact: { proposal: { bidder: 'Party 1', components: [] } } } };
  const calc = { occurrence_id: row(2).occurrenceId,
    concept_id: 'process.consideration_calculation', has_review_issue: true,
    reading: { compact: { calculation: { kind: 'PREMIUM', display: '20%',
      subject: 'Premium to the stated reference price', conditions: ['Based on the stated date.'] } } } };
  const group = { timing: row(1).timing, topics: [], members: [proposal, calc] };
  const rows = () => proposalHistoryRows([group], { key: 'all-proposals' });
  assert.deepEqual(rows()[0].calculations, []);
  group.summary_links = [{ basis: 'EXACT_PROPOSAL_CONSIDERATION_CALCULATION',
    anchor_occurrence_id: proposal.occurrence_id, child_occurrence_id: calc.occurrence_id }];
  assert.equal(rows()[0].calculations[0].occurrenceId, calc.occurrence_id);
  const html = renderToStaticMarkup(React.createElement(ProposalCalculations, {
    row: rows()[0], timelineHref: id => `/exact?job_id=saved#${encodeURIComponent(id)}` }));
  assert.match(html, /Source-reported premium: 20%/);
  assert.match(html, /Premium to the stated reference price/);
  assert.match(html, /Based on the stated date/);
  assert.match(html, /Flagged draft/);
  assert.ok(html.includes(`/exact?job_id=saved#${encodeURIComponent(calc.occurrence_id)}`));
  for (const altered of [
    { anchor_occurrence_id: row(3).occurrenceId },
    { child_occurrence_id: row(3).occurrenceId },
    { basis: 'EXACT_REVISED_PROPOSAL_RECORD' }
  ]) {
    const copy = { ...group, summary_links: [{ ...group.summary_links[0], ...altered }] };
    assert.deepEqual(proposalHistoryRows([copy], { key: 'all-proposals' })[0].calculations, []);
  }
});

test('compact histories label payment form, calculated components and contingent amounts', () => {
  const entry = row(1, { per_share: money('21.13'), payment_form: 'cash',
    aggregate: { display: '$2 billion total', basis: 'CALCULATED' }, components: [] });
  const html = renderToStaticMarkup(React.createElement(ProposalHistory, {
    rows: [entry], styles, onJump() {} }));
  assert.match(html, /\$21.13 per share in cash/);
  assert.match(html, /Calculated: \$2 billion total/);
  assert.equal(componentLabel({ display: 'up to $5 CVR', contingent: true, basis: 'STATED' }),
    'up to $5 CVR · contingent');
  assert.equal(componentLabel({ display: '$10', contingent: false, basis: 'CALCULATED' }),
    'Calculated: $10');
});

function elements(node) {
  if (!React.isValidElement(node)) return [];
  return [node, ...React.Children.toArray(node.props.children).flatMap(elements)];
}

test('chart and calculation links preserve the proposal row without overriding modified clicks', () => {
  const rows = [row(1, { per_share: money('20'), components: [] }),
    row(2, { per_share: money('22'), components: [] })];
  const calls = [];
  const anchor = proposalRowAnchor(rows[0].occurrenceId);
  assert.equal(anchor, `proposal-row-${rows[0].occurrenceId}`);
  assert.equal(proposalRowAnchor('occurrence:invalid'), null);
  const chart = ProposalChart({ rows, styles, onJump: (...args) => calls.push(args),
    returnAnchorFor: proposalRowAnchor });
  const link = elements(chart).find(element => element.type === 'a');
  link.props.onClick({ button: 0, preventDefault() {} });
  assert.deepEqual(calls, [[rows[0].occurrenceId, anchor]]);
  link.props.onClick({ button: 0, ctrlKey: true, preventDefault() { assert.fail(); } });
  assert.equal(calls.length, 1);
  const calculation = ProposalCalculations({ row: { calculations: [{ kind: 'PRICE',
    display: '$22', occurrenceId: rows[1].occurrenceId, conditions: [] }] },
  returnAnchor: anchor, onJump: (...args) => calls.push(args) });
  elements(calculation).find(element => element.type === 'a').props
    .onClick({ button: 0, preventDefault() {} });
  assert.deepEqual(calls[1], [rows[1].occurrenceId, anchor]);
});
