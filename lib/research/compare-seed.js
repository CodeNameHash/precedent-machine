'use strict';

const premiumLabels = ['Premium to unaffected price', 'Premium, 1 day before', 'Premium, 30 days before'];
const advisorLabels = ['Target bank', 'Buyer bank', 'Target counsel', 'Buyer counsel'];
const comparisonLabels = [...premiumLabels, ...advisorLabels];

function percentage(field) {
  if (!field || field.status === 'conflict' || !/^[-+]?\d+(\.\d+)?%$/.test(field.value)) return null;
  return Number(field.value.slice(0, -1));
}

function compareRows(deals, { query = '', year = '', basis = premiumLabels[0], role = '', advisor = '', status = '' } = {}) {
  const selected = deals.filter(deal => {
    const matchesName = (deal.target + ' ' + deal.buyer).toLowerCase().includes(query.trim().toLowerCase());
    const matchesYear = !year || deal.announced?.slice(0, 4) === year;
    const roles = role ? [role] : advisorLabels;
    const matchesAdvisor = !advisor.trim() || roles.some(label =>
      deal.fields[label]?.value.toLowerCase().includes(advisor.trim().toLowerCase()));
    return matchesName && matchesYear && matchesAdvisor && (!status || deal.status === status);
  });
  const values = selected.map(deal => percentage(deal.fields[basis])).filter(value => value !== null).sort((a,b) => a-b);
  const midpoint = Math.floor(values.length / 2);
  const median = !values.length ? null : values.length % 2 ? values[midpoint] : (values[midpoint - 1] + values[midpoint]) / 2;
  return { selected, median, numericCount: values.length };
}

module.exports = { premiumLabels, advisorLabels, comparisonLabels, compareRows };
