'use strict';

const { openCohortDatabase } = require('./cohort-database');
const { searchTerms, wordingPattern } = require('../../storylines/lib/storylines/search-wording');
const { privateDossier } = require('./bms-dossier');
const { privateBmsTargets } = require('./bms-acquisitions');
const { snippet } = require('./deal-record-search');

const processRows = `(f.category IN ('Sale process','Process chronology','Bid history')
  OR (f.category='Deal and timing' AND f.label IN ('Signed','Announced','Closed','Stockholder meeting','Signing to closing (days)')))
  AND f.location<>'' AND f.source_id<>''`;
const pageSize = 20;

function searchSeedProcess(filename, registered, filters, page) {
  const db = openCohortDatabase(filename);
  try {
    const publicDeals = db.prepare(`SELECT DISTINCT d.id,d.target,d.buyer,d.announced FROM deals d
      JOIN facts f ON f.deal_id=d.id WHERE ${processRows} ORDER BY d.target`).all().filter(row=>!registered.has(row.id))
      .map(row=>({key:row.id,label:row.target+' / '+row.buyer,href:'/research/seed?deal='+row.id+'&section=process'}));
    const privateRecords = privateBmsTargets().map(row=>privateDossier('bms-'+row.slug));
    const privateDeals = privateRecords.map(({deal})=>({key:deal.id,label:deal.target+' / '+deal.buyer,
      href:'/research/seed?deal='+deal.id+'&section=process'}));
    const deals = [...publicDeals,...privateDeals];
    const selected = [...registered].find(([,key])=>key===filters.deal)?.[0] || filters.deal;
    const available = new Set([...deals.map(row=>row.key),...registered.keys()]);
    const empty = {deals,publicCount:publicDeals.length,privateCount:privateDeals.length,rows:[],page,total:0,pageSize};
    if (filters.collection==='agreements' || filters.pattern || filters.event1 || filters.concept ||
        (filters.mode && filters.mode!=='language') || !(filters.q || filters.party || filters.from || filters.to) ||
        (filters.deal && !available.has(selected))) return empty;
    const terms = searchTerms(filters.q);
    const patterns = terms.map(term=>new RegExp(wordingPattern([term]),'iu'));
    const party = filters.party.toLowerCase();
    const query = db.prepare(`SELECT d.id AS deal,d.target,d.buyer,f.id,f.category,f.label,f.value,f.location,f.source_id,
      group_concat(nullif(e.quote,''),' ') AS quotations FROM facts f JOIN deals d ON d.id=f.deal_id
      LEFT JOIN evidence e ON e.fact_id=f.id WHERE ${processRows} ${selected?'AND d.id=?':''}
      GROUP BY f.id ORDER BY d.announced DESC,d.id,f.id`);
    const rows=[];
    let total=0;
    function* candidates() {
      yield* query.iterate(...(selected?[selected]:[]));
      for (const {deal,rows} of privateRecords) {
        if (selected && deal.id!==selected) continue;
        for (const row of rows) {
          if (!['Announced','Signed','Closed','Signing to closing (days)'].includes(row.label) || !row.evidence.length) continue;
          yield {...row,deal:deal.id,target:deal.target,buyer:deal.buyer,location:row.evidence[0].location};
        }
      }
    }
    for (const row of candidates()) {
      if (registered.has(row.deal) && !(row.category==='Sale process' && row.source_id==='workbook')) continue;
      const date = [row.value,row.label.split(' · ')[0]].find(text=>/^\d{4}-\d{2}-\d{2}$/.test(text));
      if ((filters.from && (!date || date<filters.from)) || (filters.to && (!date || date>filters.to))) continue;
      const value = [row.category,row.label,row.value,row.quotations].filter(Boolean).join(' ');
      if (!patterns.every(pattern=>pattern.test(value)) || party && ![row.target,row.buyer,row.value,row.quotations]
        .some(text=>text?.toLowerCase().includes(party))) continue;
      total++;
      if (total<=(page-1)*pageSize || rows.length>=pageSize) continue;
      const category = row.label==='Signing to closing (days)' ? 'Process duration' : row.category==='Deal and timing' || (row.category==='Sale process' && date) ? 'Process date' : row.category;
      const summary = row.quotations && patterns.length && patterns.some(pattern=>pattern.test(row.quotations)) ? row.quotations : row.value;
      rows.push({deal:row.target+' / '+row.buyer,title:row.label,category,summary:snippet(summary,terms[0]||''),
        source:row.location,href:'/research/seed?'+new URLSearchParams({deal:row.deal,section:'process',fact:row.id})});
    }
    return {...empty,rows,total};
  } finally { db.close(); }
}
module.exports = { searchSeedProcess };
