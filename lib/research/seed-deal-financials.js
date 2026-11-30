'use strict';

const { dateValue, sectionFor } = require('./seed-deal-sections');

const price = 'Price per share ($)';
const equity = 'Equity value ($M)';
const enterprise = 'Enterprise value ($M)';
const premiums = ['Premium to unaffected price', 'Premium, 1 day before', 'Premium, 30 days before'];
const paymentFields = ['Consideration', 'CVR', 'Cash (% of consideration)', 'Stock (% of consideration)'];
const timing = ['Signed', 'Announced', 'Stockholder meeting', 'Closed', 'Signing to closing (days)'];
const profileFields = ['Target ownership', 'Source coverage', 'Buyer type', 'Attitude', 'Earlier agreement displaced'];

function economicField(row) {
  if (/^(Break|Reverse) fee\b/i.test(row.label) || row.label === 'CVR terms') return false;
  return [price, equity, enterprise, ...paymentFields].includes(row.label) ||
    row.category === 'Economics' || (row.category === 'Independent research' && sectionFor(row) === 'economics');
}

function displayValue(row) {
  const value = String(row.value).trim();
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
  if (active === 'overview') {
    const profile = all.filter(row => profileFields.includes(row.label));
    return {consideration:null, metrics:[], groups:profile.length ? [{title:'Transaction profile', rows:profile}] : []};
  }
  const records = all.filter(economicField);
  const metrics = [price, equity, enterprise].map(label => ({label,row:records.find(row => row.label === label)}));
  const consideration = records.find(row => row.label === 'Consideration');
  const used = new Set([consideration, ...metrics.map(item => item.row)]);
  function group(title, include) {
    const rows = records.filter(row => !used.has(row) && include(row));
    rows.forEach(row => used.add(row));
    return {title,rows};
  }
  const groups = [
    group('Payment terms', row => paymentFields.includes(row.label)),
    group('Offer premiums', row => premiums.includes(row.label) || /premium/i.test(row.label)),
    group('Other economic terms', () => true),
  ];
  return {consideration, metrics, groups:groups.filter(item => item.rows.length)};
}

module.exports = {financialView, economicField, displayValue};
