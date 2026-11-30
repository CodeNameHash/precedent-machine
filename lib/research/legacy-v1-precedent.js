'use strict';

const index = require('./legacy-v1-data/index.json');
const { openCohortDatabase } = require('./cohort-database');

function matched(deal) {
  const record = deal && Object.hasOwn(index, deal.id) && index[deal.id];
  return record?.count && record.target === deal.target && record.buyer === deal.buyer
    && record.announced === deal.announced ? record : null;
}

function legacyPrecedent(deal) {
  const record = matched(deal);
  if (!record) return null;
  return { count:record.count, legacyCount:record.count, coverage:'historical', label:'Precedent Machine analysis',
    agreementDate:record.signed, scope:'Historical review database outcomes with excerpts matched to the filed agreement.' };
}

function legacyPrecedentRows(deal) {
  const record = matched(deal);
  if (!record) return [];
  return record.samples.map(fact => ({
    id:'legacy-v1-' + fact.id, category:'Original Precedent Machine analysis', sourceId:'precedent',
    sourceName:'Historical Precedent Machine review database', legalGroup:fact.group, dossierOnly:true,
    label:fact.label, value:fact.value, status:'Historical extraction', definition:'', location:fact.code || fact.field,
    origin:'Previously extracted outcome. The quoted text was matched to the signed exhibit after normalizing whitespace.',
    evidence:[{kind:'precedent', label:'Filed agreement · ' + record.signed, quote:fact.quote, value:'',
      location:'Original provision ' + fact.provision, note:'Historical extraction ' + fact.id,
      url:record.url + '#:~:text=' + encodeURIComponent(fact.quote)}],
  }));
}

function searchLegacyPrecedent(filename, query) {
  const db = openCohortDatabase(filename);
  let deal;
  try { deal = db.prepare('SELECT id,target,buyer,announced FROM deals WHERE id=?').get(query.deal || ''); }
  finally { db.close(); }
  const record = matched(deal);
  if (!record) return null;
  const facts = require('./legacy-v1-data/load')(deal.id);
  const term = (query.q || '').trim().toLowerCase();
  const filtered = facts.filter(row => (!query.group || row.group === query.group)
    && (!term || [row.id,row.label,row.value,row.code,row.quote,row.provision,row.field].some(text => text.toLowerCase().includes(term))));
  const pageSize = 12;
  const page = Math.min(Math.max(1, Number.parseInt(query.page,10) || 1), Math.max(1, Math.ceil(filtered.length/pageSize)));
  return { total:record.count, matched:filtered.length, page, pageSize, url:record.url, signed:record.signed,
    facts:filtered.slice((page-1)*pageSize, page*pageSize) };
}

module.exports = { legacyPrecedent, legacyPrecedentRows, searchLegacyPrecedent };
