'use strict';

const companySuffixes = new Set(['inc', 'incorporated', 'corp', 'corporation', 'co', 'company', 'limited', 'ltd', 'llc', 'plc', 'sa', 'ag', 'se', 'and', 'the', 'of']);

function companyWords(text) {
  return String(text || '').normalize('NFKD').toLowerCase().replace(/\p{M}/gu, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

function companySearch(query) {
  const literal = query.toLowerCase();
  const words = companyWords(query);
  return (target, buyer, id) => {
    const parties = [target || '', buyer || ''];
    if ([...parties,id || ''].some(text => text.toLowerCase().includes(literal))) return 1;
    if (!words) return 0;
    const normalized = parties.map(companyWords);
    if (normalized.some(text => text.includes(words))) return 1;
    if (words.length < 2 || words.includes(' ')) return 0;
    return Number(normalized.some(text => text.split(' ').filter(part => !companySuffixes.has(part)).map(part => part[0]).join('') === words));
  };
}

// Supplemental matches are navigation suggestions; they never enter SQL counts or benchmarks.
function supplementalMatches({ buyer, q, year }, privateTargets, bmsCollectionSize) {
  const acquirer = 'Bristol-Myers Squibb Company';
  if (buyer && buyer !== acquirer) return null;
  const matches = q && companyWords(q).length >= 2 ? companySearch(q) : null;
  if ((!q && buyer === acquirer) || (matches && matches('', acquirer, ''))) {
    return { size: bmsCollectionSize, privateCount: privateTargets.length, targets: [] };
  }
  if (!matches) return null;
  const targets = privateTargets.filter(row =>
    matches(row.target, '', '') && (!year || row.announced.slice(0,4) === year));
  return targets.length ? { targets } : null;
}


const filtersByCoverage = {agreement: 'readings', chronology: 'events', storyline: 'story', document: 'document',
  conflict: 'conflicts', corroborated: 'corroborated', supplemented: 'supplemented', precedent: 'precedent'};
const pageSize = 24;
function browseDirectory(index, query = {}) {
  const filters = Object.fromEntries(['q','buyer','year','status','review','sort'].map(key =>
    [key, typeof query[key] === 'string' ? query[key].trim().slice(0, 1000) : '']));
  if (!['target','recent','earliest'].includes(filters.sort)) filters.sort = 'recent';
  if (!Object.hasOwn(filtersByCoverage, filters.review)) filters.review = '';
  const matches = filters.q && companySearch(filters.q);
  const rows = index.deals.filter(row => (!matches || matches(row.target, row.buyer, row.id))
    && (!filters.buyer || filters.buyer === row.buyer) && (!filters.status || filters.status === row.status)
    && (!filters.year || filters.year === row.announced?.slice(0,4))
    && (!filters.review || row[filtersByCoverage[filters.review]] > 0));
  // SQL assigns these stable ranks once, preserving SQLite sorting of names and ties.
  if (filters.sort !== 'recent') rows.sort((a,b) => filters.sort === 'target' ? a.targetRank - b.targetRank : a.earliest - b.earliest);
  const count = rows.length;
  const page = Math.max(1, Math.min(Math.ceil(count/pageSize), parseInt(query.page, 10) || 1));
  return {filters, count, page, pageSize, rows: rows.slice((page-1)*pageSize,page*pageSize),
    supplemental: supplementalMatches(filters, index.privateTargets, index.bmsCollectionSize)};
}
module.exports = { browseDirectory };
