'use strict';

const premiumLabels = ['Premium to unaffected price', 'Premium, 1 day before', 'Premium, 30 days before'];
const feeLabels = ['Break fee ($M)', 'Break fee (% of equity value)', 'Reverse fee ($M)', 'Reverse fee (% of equity value)'];
const advisorLabels = ['Target bank', 'Buyer bank', 'Target counsel', 'Buyer counsel'];
const processMeasures = {
  'Signing to closing (days)': {title:'Signing to closing', unit:'days'},
  'Buyer bids before signing': {title:'Winning buyer bids', unit:'bids'},
  'Parties contacted before signing': {title:'Parties contacted before signing', unit:'parties'},
  'Exclusivity (days)': {title:'Exclusivity', unit:'days'},
};
const processLabels = Object.keys(processMeasures);
const comparisonLabels = [...premiumLabels, ...feeLabels, ...advisorLabels, ...processLabels];
const shortLabels = {
  ...Object.fromEntries(processLabels.map(label => [label,processMeasures[label].title + (processMeasures[label].unit === 'days' ? ' · days' : '')])),
  [premiumLabels[0]]: 'Unaffected', [premiumLabels[1]]: '1 day before', [premiumLabels[2]]: '30 days before',
  [feeLabels[0]]: 'Break fee · $M', [feeLabels[1]]: 'Break fee · % equity',
  [feeLabels[2]]: 'Reverse fee · $M', [feeLabels[3]]: 'Reverse fee · % equity',
};

function metric(field, basis) {
  if (!field || field.status === 'conflict') return null;
  const value = String(field.value ?? '').trim();
  if (Object.hasOwn(processMeasures,basis)) {
    if (!/^\d+$/.test(value)) return null;
    const count = Number(value);
    return Number.isSafeInteger(count) ? count : null;
  }
  const dollars = feeLabels.includes(basis) && basis.endsWith('($M)');
  if (!(dollars ? /^[-+]?\d+(\.\d+)?$/ : /^[-+]?\d+(\.\d+)?%$/).test(value)) return null;
  const number = Number(dollars ? value : value.slice(0, -1));
  return Number.isFinite(number) ? number : null;
}

function medianLabel(median,basis) {
  if (median === null) return '—';
  if (Object.hasOwn(processMeasures,basis)) {
    const unit = processMeasures[basis].unit;
    const singular = {days:'day',bids:'bid',parties:'party'};
    return median.toLocaleString('en-US') + ' ' + (median === 1 ? singular[unit] : unit);
  }
  return basis.endsWith('($M)') ? '$' + median.toLocaleString('en-US',{maximumFractionDigits:4}) + 'M' : median.toFixed(2) + '%';
}

function compareRows(deals, { query = '', year = '', basis = premiumLabels[0], role = '', advisor = '', status = '', review = '', order = '' } = {}) {
  const party = query.trim().toLowerCase();
  const firm = advisor.trim().toLowerCase();
  const roles = role ? [role] : advisorLabels;
  const selected = deals.filter(deal =>
    (!party || (deal.target + ' ' + deal.buyer).toLowerCase().includes(party)) &&
    (!year || deal.announced?.slice(0, 4) === year) &&
    (!status || deal.status === status) &&
    (!firm || roles.some(label => deal.fields[label]?.value.toLowerCase().includes(firm))) &&
    (!review || deal.fields[basis]?.status === review));
  const values = [];
  let conflicts = 0, evidenced = 0;
  for (const deal of selected) {
    const field = deal.fields[basis];
    const value = metric(field, basis);
    if (value !== null) {
      values.push(value);
      if (field.status === 'corroborated' || field.status === 'supplemented') evidenced++;
    } else if (field?.status === 'conflict') conflicts++;
  }
  if (order === 'high' || order === 'low') {
    selected.sort((a, b) => {
      const av = metric(a.fields[basis], basis), bv = metric(b.fields[basis], basis);
      if (av === null || bv === null) return Number(av === null) - Number(bv === null);
      return order === 'high' ? bv - av : av - bv;
    });
  }
  values.sort((a,b) => a-b);
  const mid = Math.floor(values.length / 2);
  const median = !values.length ? null : values.length % 2 ? values[mid] : (values[mid - 1] + values[mid]) / 2;
  return { selected, median, numericCount: values.length, conflicts, evidenced, missing: selected.length - values.length - conflicts };
}

module.exports = { premiumLabels, feeLabels, advisorLabels, comparisonLabels, processLabels, shortLabels, compareRows, metric, medianLabel };
