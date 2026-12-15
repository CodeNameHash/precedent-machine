'use strict';

const { createHash } = require('node:crypto');
const { orderedSequences } = require('./ordered-pattern-query');
const { readingHref } = require('./reading-href');
const { eventLabel } = require('../../../../../storylines/lib/storylines/completed-search-vocabulary');
const {createSourceEventOrder}=require('../../../../../storylines/lib/server/source-event-order');
const normal = value => String(value || '').normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim();
const strings = value => Array.isArray(value) ? value.flatMap(strings) : typeof value === 'string' ? [value] : [];

function queryEventSequence({ index, deal, filters }) {
  const [target, acquirer] = deal.label.split(' / ');
  const partyName = value => /^(?:an? )?(?:affiliate of (?:the )?)?parent$/i.test(value) ? acquirer : value;
  const bidders = [...new Map([acquirer, ...index.records.filter(row => row.record_ref.concept_id === 'bid.proposal'
    && row.coded_search_eligible !== false).flatMap(row => strings(row.value.bidder))]
    .filter(Boolean).map(partyName).filter(name => normal(name) !== normal(target))
    .map(name => [normal(name), name])).values()];
  const stages = [filters.event1, filters.event2].map((key, stageIndex) => ({ key, stageIndex, label: eventLabel(key) }));
  const ordering=createSourceEventOrder(index);
  const facts = [], omitted = { date: 0, party: 0, held: 0, source: 0 };
  for (const record of index.records) {
    const matchingStages = stages.filter(stage => stage.key === record.record_ref.concept_id);
    if (!matchingStages.length) continue;
    if (record.coded_search_eligible === false || record.held_fields?.length) { omitted.held++; continue; }
    const timing=ordering.metadata(record);
    if (!timing.date&&!timing.anchors.length) { omitted.date++; continue; }
    const evidence = (record.source || []).filter(source => typeof source.quotation === 'string' && source.quotation.trim());
    if (!evidence.length) { omitted.source++; continue; }
    const participants = [...new Set((record.party_values || []).map(partyName))];
    const parties = bidders.filter(bidder => participants.some(participant => normal(participant) === normal(bidder)));
    if (parties.length !== 1) { omitted.party++; continue; }
    for (const stage of matchingStages) facts.push({ stage: stage.key, stageIndex: stage.stageIndex,
      label: stage.label, date: timing.date,dateLabel:timing.dateLabel, party: parties[0], target,
      event_id: record.owner_event_id, record_id: record.record_ref.record_id,
      statement: '', participants, evidence, supportingSources: [],
      href: readingHref(deal.selection, record.owner_event_id ? 'timeline' : 'search', record.owner_event_id
        ? { event: record.owner_event_id } : { concept: record.record_ref.concept_id,...(timing.date?{from:timing.date,to:timing.date}:{}) }) });
  }
  const matches = orderedSequences(facts, stages, sequence =>
    (!filters.party || [sequence.target, sequence.party].some(party => normal(party).includes(normal(filters.party))))
    && (!filters.from || sequence.steps[0].date && sequence.steps[0].date >= filters.from)
    && (!filters.to || sequence.steps.at(-1).date && sequence.steps.at(-1).date <= filters.to)
    && (!filters.q || normal(sequence.steps.flatMap(step => step.evidence.map(source => source.quotation)).join(' ')).includes(normal(filters.q))),
  { pairing: 'adjacent', consumeMatchedOnly: true, ordering })
    .map(sequence => ({ ...sequence, id: createHash('sha256').update(JSON.stringify([
      deal.revision, stages, sequence.party, sequence.steps.map(step => step.record_id)])).digest('hex') }));
  return { pattern: { label: `${stages[0].label}, then ${stages[1].label}`, elapsedLabel: 'days between events',
    limitation: 'Requires distinct events and the same explicitly named bidder. Order must be supported by dates, explicit source times or a source phrase linking the two events. Paragraph order alone is not evidence. Shows chronology only, not a response, causation or change in terms.' }, matches,
  coverage: { recordCount: index.records.length, stageFactCount: facts.length, omitted,
    sameDayOrderUnresolved: facts.some(first => facts.some(second => first.stageIndex < second.stageIndex
      && normal(first.party) === normal(second.party) && first.event_id!==second.event_id
      && first.date && first.date === second.date && !ordering.compare(first,second))) } };
}
module.exports = { queryEventSequence };
