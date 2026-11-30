'use strict';

const {fold, snippet, searchSources} = require('./deal-record-search');
const {openCohortDatabase} = require('./cohort-database');
const {legacyPrecedent} = require('./legacy-v1-precedent');
const {registration} = require('./registered-story');
const {storyKeys} = require('./native-deal-links');
const {storyData} = require('./native-story');
const {matchesPublishedAgreement, nativePublishedAgreement} = require('./published-agreement');

const cache = new Map();
const href = (deal, options) => '/research/seed?' + new URLSearchParams({deal,...options});

function partsOf(nodes) {
  return (nodes || []).flatMap(node => [node,...partsOf(node.children)]);
}

function agreementIndex(workspace) {
  return {
    text: workspace.canonicalText || workspace.text,
    claims: workspace.facts.map(fact => ({
      id:fact.fact_id || fact.review_item_id, title:fact.headline?.label || fact.statement,
      reading:fact.headline?.summary || fact.statement, section:fact.section_reference,
      terms:[fact.statement, fact.family_key?.replaceAll('_',' '), fact.conclusions?.row_label],
      components:partsOf(fact.components).map(part => ({
        id:part.component_id, text:part.text, start:part.start_byte, end:part.end_byte,
      })),
    })),
  };
}

function searchAgreement(deal, index, term, includePassages = true) {
  const hits = [], seen = new Set(), covered = [];
  const exact = [];
  for (const fact of index.claims) {
    const matches = fact.components.filter(part => fold(part.text).includes(term))
      .sort((a,b) => a.text.length - b.text.length);
    const component = matches[0] || fact.components[0];
    if (!component || !matches.length && ![fact.title,fact.reading,fact.section,...fact.terms].some(text => fold(text).includes(term))) continue;
    for (const part of matches) covered.push([part.start,part.end]);
    const unique = [fact.title,fact.reading,component.start,component.end].join('\u001f');
    if (seen.has(unique)) continue;
    seen.add(unique);
    const ranked = fold(component.text) === term || fold(fact.title) === term ? exact : hits;
    ranked.push({id:fact.id,title:fact.title,context:fact.section ? 'Section ' + fact.section : 'Signed agreement',summary:snippet(matches.length ? component.text : fact.reading,term),
      href:href(deal,{section:'agreement',claim:fact.id,component:component.id})});
  }
  if (!includePassages) return [...exact,...hits];
  // Find literal source passages that the released fact set does not quote.
  // Regex indices use UTF-16; source links use byte offsets in the original UTF-8.
  const pattern = term.split(' ').map(word => word.replace(/[.*+?^${}()|[\]\\]/g,'\\$&').replace(/'/g,"['’‘]").replace(/-/g,'[-‐‑–—]')).join('\\s+');
  const text = index.text || '';
  let previous = 0, bytes = 0, lastShown = -200;
  for (const match of text.matchAll(new RegExp(pattern,'giu'))) {
    bytes += Buffer.byteLength(text.slice(previous,match.index));
    previous = match.index;
    const end = bytes + Buffer.byteLength(match[0]);
    if (covered.some(([start,stop]) => start <= bytes && stop >= end) || match.index < lastShown + 150) continue;
    lastShown = match.index;
    hits.push({id:'passage-' + bytes,title:'Signed agreement passage',context:'Filed agreement',
      summary:snippet(text.slice(Math.max(0,match.index-56),match.index+term.length+112),term),
      href:href(deal,{section:'agreement',view:'source',at:String(bytes),end:String(end)})});
  }
  return [...exact,...hits];
}

function displayStrings(value) {
  if (typeof value === 'string') return [value];
  if (!value || typeof value !== 'object') return [];
  if (Array.isArray(value)) return value.flatMap(displayStrings);
  return Object.entries(value).flatMap(([key,child]) => /(^id$|_id$|_ids$|source_units|source_unit|^kind$)/.test(key) ? [] : displayStrings(child));
}

function searchProcess(deal, detail, term) {
  const events = [], passages = [];
  for (const event of Object.values(detail.events)) {
    const {card,date} = event;
    const candidates = [...displayStrings(card),...displayStrings(event.detail),date?.label];
    const excerpt = candidates.find(text => fold(text).includes(term));
    if (!excerpt) continue;
    events.push({id:event.id,title:card.title,context:date?.label || 'Sale process',summary:snippet(excerpt,term),
      href:href(deal,{section:'process',view:'timeline',event:event.id})});
  }
  for (const unit of Object.values(detail.sourceUnits)) {
    if (!fold(unit.text).includes(term)) continue;
    passages.push({id:String(unit.index),title:'Filing paragraph ' + (unit.index+1),context:'Background of the transaction',
      summary:snippet(unit.text,term),href:href(deal,{section:'process',view:'background',paragraph:String(unit.index)})});
  }
  return {events,passages};
}

async function searchIndexedAgreement(filename, deal, term, loadHistoric, includePassages = true) {
  const key = filename + ':' + deal;
  if (!cache.has(key)) {
    const agreement = deal === 'd13' ? nativePublishedAgreement(filename) : await loadHistoric(deal);
    if (!agreement) throw Error('Agreement unavailable');
    if (cache.size >= 8) cache.delete(cache.keys().next().value);
    cache.set(key,agreementIndex(agreement));
  }
  return searchAgreement(deal,cache.get(key),term,includePassages);
}

async function searchDealRecord(filename, deal, term, loadHistoric) {
  const db = openCohortDatabase(filename);
  let record;
  try { record=db.prepare('SELECT id,target,buyer,announced,links FROM deals WHERE id=?').get(deal); }
  finally { db.close(); }
  if (!record) return null;
  const sources=searchSources(deal), result={agreement:[],events:[],passages:[],unavailable:[]};
  if (sources.agreement) {
    try {
      const eligible = deal === 'd13' ? matchesPublishedAgreement(filename) : Boolean(legacyPrecedent(record));
      if (!eligible) result.unavailable.push('Signed agreement');
      else {
        result.agreement=await searchIndexedAgreement(filename,deal,term,loadHistoric);
      }
    } catch {result.unavailable.push('Signed agreement');}
  }
  if (sources.process) {
    try {
      const pin=registration(JSON.parse(record.links));
      if (pin?.key !== storyKeys[deal]) result.unavailable.push('Filing record');
      else Object.assign(result,searchProcess(deal,storyData(deal,'detail'),term));
    } catch { result.unavailable.push('Filing record'); }
  }
  return result;
}

module.exports = {agreementIndex,searchAgreement,searchProcess,searchIndexedAgreement,searchDealRecord};
