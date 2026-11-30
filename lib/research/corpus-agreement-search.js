'use strict';

const { openCohortDatabase } = require('./cohort-database');
const { fold, snippet } = require('./deal-record-search');
const { searchIndexedAgreement } = require('./deal-record-search-server');
const { hasNativeReview } = require('./native-review-route');
const { legacyPrecedent } = require('./legacy-v1-precedent');
const { originalPrecedent } = require('./original-precedent');
const { wording, termName } = require('./legal-terms');
const { readSeedDeal } = require('./seed-deal');

const pageSize = 20;

function sourceHits(deal, rows, term) {
  const hits = [], seen = new Set();
  for (const row of rows.filter(row=>wording(row) || row.sourceId === 'precedent')) {
    for (const source of row.evidence) {
      if (!Number.isSafeInteger(source.clauseOffset) || !source.quote) continue;
      const label = termName(row);
      if (![label,row.value,source.quote,source.location].some(text=>fold(text).includes(term))) continue;
      if (seen.has(source.clauseOffset)) continue;
      seen.add(source.clauseOffset);
      const params = new URLSearchParams({deal,section:'sources',document:'agreement',at:source.clauseOffset});
      hits.push({title:label,summary:snippet(source.quote,term),context:source.location,href:'/research/seed?'+params});
    }
  }
  return hits;
}

async function searchCorpusAgreementFindings(filename, query, page, loadHistoric) {
  const db = openCohortDatabase(filename);
  let historical, drafts;
  try {
    const deals = db.prepare('SELECT id,target,buyer,announced FROM deals ORDER BY announced DESC,id').all();
    historical = deals.filter(deal=>hasNativeReview(deal.id) && legacyPrecedent(deal));
    const wordingIds = new Set(db.prepare("SELECT DISTINCT deal_id FROM facts WHERE label LIKE 'Agreement wording · %'").all().map(row=>row.deal_id));
    drafts = deals.filter(deal=>deal.id !== 'd13' && !hasNativeReview(deal.id) && (wordingIds.has(deal.id) || originalPrecedent(deal)?.coverage === 'selected'));
    const coverage = { historical:historical.length, draft:drafts.length };
    const term = fold(query);
    if (!term) return {coverage,total:0,rows:[],page,pageSize};
    const grouped = [];
    for (const deal of drafts) {
      const selected = originalPrecedent(deal)?.coverage === 'selected';
      const result = sourceHits(deal.id,readSeedDeal(db,deal.id).rows,term);
      grouped.push(result.map(row=>({...row,label:deal.target,category:selected?'Selected agreement reading':'Draft clause reading'})));
    }
    for (const deal of historical) {
      const result = await searchIndexedAgreement(filename,deal.id,term,loadHistoric,false);
      grouped.push(result.map(row=>({...row,label:deal.target,category:'Historical agreement finding'})));
    }
    // Interleave deals so a large historical review cannot bury all other transactions.
    const rows = [];
    const total = grouped.reduce((sum,group)=>sum+group.length,0);
    const end = Math.min(total,page*pageSize), start = (page-1)*pageSize;
    let count=0;
    for (let i=0;count<end;i++) for (const group of grouped) {
      if (!group[i]) continue;
      if (count>=start && count<end) rows.push(group[i]);
      count++;
    }
    return {coverage,total,rows,page,pageSize};
  } finally { db.close(); }
}

module.exports = { searchCorpusAgreementFindings };
