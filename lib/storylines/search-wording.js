'use strict';

const {mergeAttributions}=require('./statement-attribution');

const normal = value => String(value || '').toLocaleLowerCase('en-US').replace(/\s+/g, ' ').trim();
function searchTerms(query) {
  return [...String(query || '').matchAll(/["“]([^"”]+)["”]|([^\s]+)/g)]
    .map(match => normal(match[1] || match[2])).filter(Boolean);
}
function wordingPattern(terms) {
  const escaped=terms.map(term=>term.replace(/[.*+?^${}()|[\]\\]/g,'\\$&').replace(/\s+/g,'\\s+'));
  return `(?<![\\p{L}\\p{N}_])(${escaped.join('|')})(?![\\p{L}\\p{N}_])`;
}
function matchesWording(text, query) {
  const value = normal(text);
  return searchTerms(query).every(term => new RegExp(wordingPattern([term]),'iu').test(value));
}
const RESULT_TYPES = Object.freeze([
  { key: 'board', label: 'Board meetings / decisions' },
  { key: 'proposal', label: 'Proposals' },
  { key: 'response', label: 'Responses to proposals' },
  { key: 'negotiation', label: 'Negotiations' },
  { key: 'exclusivity', label: 'Exclusivity' },
  { key: 'adviser', label: 'Adviser advice / engagements' },
  { key: 'contact', label: 'Calls / contacts' },
  { key: 'other', label: 'Other events' }
]);
function resultTypes(records) {
  const types = new Set();
  for (const record of records) {
    const concept = record.record_ref?.concept_id || '';
    const value = record.value || Object.fromEntries(record.fields || []);
    const body = value.decision_body || value.meeting_label || '';
    const regulator = /\bFDA\b|Food and Drug Administration/i.test(body);
    if (!regulator && (concept === 'governance.decision' || concept === 'meeting.occurrence'
      && /board|committee/i.test(body))) types.add('board');
    if (concept === 'bid.proposal') types.add('proposal');
    const action = [value.subject, value.disclosed_position, value.decision_action].filter(Boolean).join(' ');
    if (['negotiation.event', 'governance.decision', 'contact.event'].includes(concept)
      && /\b(?:counter)?(?:proposal|offer|bid)s?\b/i.test(action)
      && /\b(?:respond\w*|response\w*|reject\w*|insufficien\w*|unacceptable|accept(?:ed|ing|ance|s)?|improv\w*|counter(?:proposal|offer|bid)?s?|declin\w*)\b/i.test(action)) types.add('response');
    if (concept === 'negotiation.event') types.add('negotiation');
    if (concept.startsWith('exclusivity.')) types.add('exclusivity');
    if (concept.startsWith('adviser.')) types.add('adviser');
    if (concept === 'contact.event') types.add('contact');
  }
  return types.size ? [...types] : ['other'];
}

function groupResultWording(rows, passages, query) {
  const groups = [];
  for (const row of rows) {
    const sources = [...new Map(row.matched_records.flatMap(record => record.source || [])
      .filter(source => source.quotation && matchesWording(source.quotation, query))
      .map(source => [normal(source.quotation), source])).values()];
    const distinct = sources.filter(source => !sources.some(other => other !== source
      && normal(other.quotation).includes(normal(source.quotation))));
    for (const source of distinct) {
      let group = groups.find(group => normal(group.text).includes(normal(source.quotation))
        || normal(source.quotation).includes(normal(group.text)));
      if (!group) { group = { id: source.evidence_span_id || row.id, text: source.quotation, events: [], contexts: [] }; groups.push(group); }
      if (source.quotation.length > group.text.length) group.text = source.quotation;
      const attributed=row.matched_records.filter(record=>(record.source||[]).some(item=>item.quotation
        &&matchesWording(item.quotation,query)&&normal(source.quotation).includes(normal(item.quotation))))
        .flatMap(record=>record.attributions||[]);
      if(attributed.length)group.attributions=mergeAttributions([...(group.attributions||[]),...attributed]);
      if (!group.events.some(event => event.id === row.id)) group.events.push({ id: row.id, title: row.title,
        href: row.preview_link || null, types: row.result_types || [] });
    }
  }
  const remaining = [];
  for (const passage of passages || []) {
    const matched = groups.filter(group => normal(passage.text).includes(normal(group.text)));
    if (matched.length) for (const group of matched) group.contexts.push(passage);
    else remaining.push(passage);
  }
  return { groups, passages: remaining };
}
module.exports = { normal, searchTerms, wordingPattern, matchesWording, RESULT_TYPES, resultTypes, groupResultWording };
