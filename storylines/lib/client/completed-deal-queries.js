'use strict';

const KEY = 'deal-storylines.saved-searches.v1';
const FIELDS = ['q', 'deal', 'party', 'from', 'to', 'pattern', 'event1', 'event2', 'mode', 'concept', 'type', 'collection', 'agreementPage'];

// One saved-search store per search page. The owner-only research release
// configures its own page, storage key and paging fields
// (lib/research/process-search-queries.js); the defaults are Sale Process.
function createDealQueries({ key = KEY, path = '/storylines/explore', fields = FIELDS } = {}) {
  function searchHref(filters) {
    const params = new URLSearchParams(fields.filter(field => typeof filters?.[field] === 'string'
      && filters[field].trim()).map(field => [field, filters[field].trim()]));
    return path + (params.size ? '?' + params : '');
  }
  function readSavedQueries(storage) {
    try {
      const rows = JSON.parse(storage.getItem(key) || '[]');
      return Array.isArray(rows) ? rows.filter(row => row && typeof row.label === 'string'
        && row.label.length <= 200 && row.filters && fields.some(field => row.filters[field])
        && Object.keys(row.filters).every(field => fields.includes(field)
          && typeof row.filters[field] === 'string' && row.filters[field].length <= 300)).slice(0, 30) : [];
    } catch { return []; }
  }
  function saveQuery(storage, filters, label) {
    const clean = Object.fromEntries(fields.filter(field => filters[field]).map(field => [field, filters[field]]));
    const href = searchHref(clean);
    const rows = [{ label: label.slice(0, 200), filters: clean },
      ...readSavedQueries(storage).filter(row => searchHref(row.filters) !== href)].slice(0, 30);
    storage.setItem(key, JSON.stringify(rows));
    return rows;
  }
  function removeQuery(storage, filters) {
    const rows = readSavedQueries(storage).filter(row => searchHref(row.filters) !== searchHref(filters));
    storage.setItem(key, JSON.stringify(rows));
    return rows;
  }
  return { KEY: key, FIELDS: fields, path, searchHref, readSavedQueries, saveQuery, removeQuery };
}
function distinctDisclosedValue(step) {
  if (!step.valueDisplay) return null;
  const value = [step.valueDisplay, step.valueQualification].filter(Boolean).join(', ');
  const normal = text => String(text || '').replace(/\s+/g, ' ').trim();
  return normal(value) === normal(step.statement) ? null : value;
}
module.exports = { ...createDealQueries(), createDealQueries, distinctDisclosedValue };
