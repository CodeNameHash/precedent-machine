'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { gunzipSync } = require('node:zlib');
const manifest = require('./story-readings/manifest.json');
const {selectEvents,detailMatches} = require('../../storylines/lib/storylines/lawyer-reading-views');
const {timelineCandidates} = require('../../storylines/lib/storylines/lawyer-reading-timeline-groups');
const {storyKeys} = require('./native-deal-links');
const dealByKey = new Map(Object.entries(storyKeys).map(([deal,key])=>[key,deal]));
const allowed = new Set(Object.keys(storyKeys));
const cache = new Map();

async function eligibleStory(deal) {
  if (!allowed.has(deal)) return false;
  const filename = await require('./seed-database').resolveSeedDatabase();
  if (!filename) return false;
  const db = require('./cohort-database').openCohortDatabase(filename);
  try {
    const record = db.prepare('SELECT links FROM deals WHERE id=?').get(deal);
    return JSON.parse(record?.links || '[]').some(link => {
      if (!link.url?.startsWith('/storylines/deals/')) return false;
      const url = new URL(link.url,'https://research.invalid');
      const transaction_id = url.pathname.split('/').pop();
      const keys = ['selection_kind','registration_key','reading_revision'];
      if (!keys.every(key=>url.searchParams.getAll(key).length===1)) return false;
      return selectedDeal({...Object.fromEntries(url.searchParams),transaction_id})===deal;
    });
  } finally { db.close(); }
}

function storyData(deal, part) {
  if (!allowed.has(deal) || !['page','detail'].includes(part)) return null;
  const key = deal+'-'+part;
  if (!cache.has(key)) {
    const filename = path.join(process.cwd(),'lib/research/private/storylines',key+'.json.gz');
    cache.set(key,JSON.parse(gunzipSync(fs.readFileSync(filename))));
  }
  return cache.get(key);
}

function selectedDeal(query) {
  const pin = Object.hasOwn(manifest,query.transaction_id) && manifest[query.transaction_id];
  return pin && ['selection_kind','registration_key','reading_revision'].every(key=>pin[key]===query[key])
    ? dealByKey.get(pin.key) : null;
}

function searchEvents(query, page, events) {
  const {view,kind,q}=query;
  const all=Object.values(events);
  const candidates=view==='timeline'?timelineCandidates(all,page.preview.viewSelections?.timeline_groups||[]):all;
  const matched=selectEvents(candidates,{view,kind,query:q});
  if(view==='proposals'){
    const history=new Set((page.preview.presentation?.proposal_history?.entries||[]).map(row=>row.event_id));
    const extra=selectEvents(all.filter(event=>event.card.kind!=='proposal'&&history.has(event.id)),{view:'timeline',kind:'all',query:q});
    const ids=new Set([...matched,...extra].map(event=>event.id));
    return {query:{view,kind,q},event_ids:all.filter(event=>ids.has(event.id)).map(event=>event.id),detail_matches:[]};
  }
  return {query:{view,kind,q},event_ids:matched.map(event=>event.id),detail_matches:view==='board'?matched.map(event=>({event_id:event.id,matches:detailMatches(event,q)})):[]};
}

module.exports={storyData,selectedDeal,searchEvents,eligibleStory};
