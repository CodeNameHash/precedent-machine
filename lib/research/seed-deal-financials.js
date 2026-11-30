'use strict';

const { dateValue, sectionFor } = require('./seed-deal-sections');
const price = 'Price per share ($)';
const equity = 'Equity value ($M)';
const enterprise = 'Enterprise value ($M)';
const premiums = ['Premium to unaffected price', 'Premium, 1 day before', 'Premium, 30 days before'];
const timing = ['Signed', 'Announced', 'Stockholder meeting', 'Closed', 'Signing to closing (days)'];
const acquisition = ['Consideration', price, equity, enterprise, 'Cash (% of consideration)', 'CVR'];

function displayValue(row) {
  const value = row.value.trim();
  if (row.label === price && /^\d+(?:\.\d+)?$/.test(value)) {
    return Number(value) === 0 ? 'Recorded as $0' : '$' + Number(value).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 10 });
  }
  if (row.label.endsWith('($M)') && /^\d+(?:\.\d+)?$/.test(value)) {
    return '$' + Number(value).toLocaleString('en-US', { maximumFractionDigits: 10 }) + ' million';
  }
  if (timing.includes(row.label) && !row.label.endsWith('(days)')) return dateValue(value) || value;
  return value;
}

function financialView(all, active) {
  const records = all.filter(row => ['overview', 'economics'].includes(sectionFor(row)));
  const find = label => records.find(row => row.label === label);
  const consideration = find('Consideration');
  const metrics = [price, equity, active === 'economics' ? enterprise : premiums[0]].map(label => ({ label, row: find(label) }));
  const used = new Set([consideration, ...metrics.map(metric => metric.row)]);
  function group(title, include) {
    const rows = include.filter(row => row && !used.has(row));
    for (const row of rows) used.add(row);
    return { title, rows };
  }
  const groups = active === 'economics' ? [
    group('Payment terms', acquisition.map(find)),
    group('Offer premiums', premiums.map(find)),
    group('Termination fees', records.filter(row => row.category === 'Economics' && /fee/i.test(row.label))),
    group('Additional economic terms', records.filter(row => sectionFor(row) === 'economics')),
  ] : [
    group('Transaction terms', ['Structure', 'CVR', 'Attitude', 'Buyer type', 'Earlier agreement displaced', enterprise].map(find)),
    group('Transaction dates', timing.map(find)),
    group('Other transaction details', records.filter(row => sectionFor(row) === 'overview')),
  ];
  return { consideration, metrics, groups: groups.filter(item => item.rows.length) };
}

module.exports = { financialView, displayValue };
