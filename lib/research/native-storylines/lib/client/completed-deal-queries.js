'use strict';

const KEY = 'biotech-storylines.saved-searches.v1';
const FIELDS = ['q', 'deal', 'party', 'from', 'to', 'pattern', 'event1', 'event2', 'mode', 'concept', 'type', 'collection', 'agreementPage', 'dealPage', 'recordPage'];
function searchHref(filters) {
  const params = new URLSearchParams(FIELDS.filter(key => typeof filters?.[key] === 'string'
    && filters[key].trim()).map(key => [key, filters[key].trim()]));
  return '/research/process-search' + (params.size ? '?' + params : '');
}
function readSavedQueries(storage) {
  try {
    const rows = JSON.parse(storage.getItem(KEY) || '[]');
    return Array.isArray(rows) ? rows.filter(row => row && typeof row.label === 'string'
      && row.label.length <= 200 && row.filters && FIELDS.some(key => row.filters[key])
      && Object.keys(row.filters).every(key => FIELDS.includes(key)
        && typeof row.filters[key] === 'string' && row.filters[key].length <= 300)).slice(0, 30) : [];
  } catch { return []; }
}
function saveQuery(storage, filters, label) {
  const clean = Object.fromEntries(FIELDS.filter(key => filters[key]).map(key => [key, filters[key]]));
  const href = searchHref(clean);
  const rows = [{ label: label.slice(0, 200), filters: clean },
    ...readSavedQueries(storage).filter(row => searchHref(row.filters) !== href)].slice(0, 30);
  storage.setItem(KEY, JSON.stringify(rows));
  return rows;
}
function removeQuery(storage, filters) {
  const rows = readSavedQueries(storage).filter(row => searchHref(row.filters) !== searchHref(filters));
  storage.setItem(KEY, JSON.stringify(rows));
  return rows;
}
function distinctDisclosedValue(step) {
  if (!step.valueDisplay) return null;
  const value = [step.valueDisplay, step.valueQualification].filter(Boolean).join(', ');
  const normal = text => String(text || '').replace(/\s+/g, ' ').trim();
  return normal(value) === normal(step.statement) ? null : value;
}
module.exports = { KEY, searchHref, readSavedQueries, saveQuery, removeQuery, distinctDisclosedValue };
