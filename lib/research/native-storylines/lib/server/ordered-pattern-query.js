'use strict';

const { createHash } = require('node:crypto');
const { getOrderedPattern } = require('../../../../../storylines/lib/storylines/ordered-query-patterns');
const { readingHref } = require('./reading-href');
const { exactDate, createSourceEventOrder } = require('../../../../../storylines/lib/server/source-event-order');
const PROFILES = {
  'governance.decision': { date: 'decision_date', statements: ['decision_action'], participants: ['decision_body'] },
  'negotiation.event': { date: 'negotiation_date', statements: ['disclosed_position'], participants: ['actors', 'position_owner'] },
  'process.material_event': { date: 'event_date', statements: ['description'], participants: ['actors'] },
  'process.signing': { date: 'signing_date', statements: ['agreement_name'], participants: ['parties'], entered: true },
  'exclusivity.entered': { date: 'entered_date', statements: [], participants: ['parties'], entered: true }
};
const RESISTANCE = [
  /\b(?:declined|refused|rejected|resisted|withheld)\s+(?:(?:to\s+)?(?:grant|agree to|enter(?: into)?|accept)\s+)?(?:(?:an?|the)\s+)?(?:request for\s+)?(?:a period of\s+)?(?:exclusivity|exclusive negotiations)\b/i,
  /\bnot\s+(?:to\s+)?(?:enter(?: into)?|grant|agree to|accept)\s+(?:(?:an?|the)\s+)?(?:exclusivity|exclusive negotiations)\b/i,
  /\b(?:not willing|not prepared|unwilling)\s+to\s+(?:enter(?: into)?|grant|agree to|accept)\s+(?:(?:an?|the)\s+)?(?:exclusivity|exclusive negotiations)\b/i,
  /\bexclusivity\b[^.!?]{0,100}\blonger than\b[^.!?]{0,65}\bprepared to agree\b/i,
  /\b(?:seek|seeking|sought)\s+to\s+(?:reduce|shorten)\s+(?:(?:the\s+)?(?:length|duration)\s+of\s+)?(?:the\s+)?exclusivity\b/i
];
const AGREEMENT = [
  /\b(?:entered(?: into)?|executed|signed)\s+(?:(?:an?|the)\s+)?exclusivity(?:\s+agreement)?\b/i,
  /\b(?:agreed to|accepted|granted)\s+(?:(?:an?|the)\s+)?(?:period of\s+)?(?:exclusivity|exclusive negotiations)\b/i,
  /\bagreed to negotiate\s+(?:on an exclusive basis|exclusively)\b/i
];
const SIGNALS = {
  exclusivity_resistance: text => RESISTANCE.some(rule => {
    const match = rule.exec(text);
    if (!match) return false;
    const prefix = text.slice(0, match.index).split(/[.!?;]/).pop().slice(-80);
    return !/\b(?:not|never|if|whether)\b|n['’]t\b/i.test(prefix);
  }),
  exclusivity_agreement: text => AGREEMENT.some(rule => {
    const match = rule.exec(text);
    if (!match) return false;
    const prefix = text.slice(0, match.index).split(/[.!?;]/).pop().slice(-100);
    const suffix = text.slice(match.index + match[0].length).split(/[.!?;]/)[0];
    return !/\b(?:not|never|would|could|might|may|if|whether|proposed|requested|authori[sz]ed|subject to|conditional|assuming)\b|n['’]t\b/i.test(prefix)
      && !/\b(?:if|unless|subject to|conditional(?:ly)? upon|provided that)\b/i.test(suffix);
  })
};
const strings = value => Array.isArray(value) ? value.flatMap(strings) : typeof value === 'string' ? [value] : [];
const normal = text => text.normalize('NFKC').replace(/[’‘]/g, "'").replace(/\s+/g, ' ').trim().toLowerCase();
const escape = text => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const containsName = (text, name) => new RegExp(`(?:^|[^a-z0-9])${escape(normal(name))}(?=$|[^a-z0-9])`, 'i').test(normal(text));
const DAY = 86400000;

function bidderNames(index, label) {
  const [target = '', acquirer = ''] = label.split(' / ');
  const names = [acquirer, ...index.records.filter(row => row.record_ref.concept_id === 'bid.proposal'
    && row.coded_search_eligible !== false).flatMap(row => strings(row.value.bidder))];
  return { target, bidders: [...new Map(names.filter(name => name.trim() && normal(name) !== normal(target))
    .map(name => [normal(name), name])).values()] };
}

function held(record, fields) {
  return (record.held_fields || []).some(item => fields.includes(typeof item === 'string' ? item : item.field));
}

function collectStageFacts({ index, pattern, label, ordering = createSourceEventOrder(index) }) {
  if (pattern.collector) return require('../../../../../storylines/lib/server/ordered-pattern-values').collectValueStageFacts({ index, pattern, label,
    exactDate, bidderNames, held, containsName, normal, ordering });
  const { target, bidders } = bidderNames(index, label);
  const facts = [], omitted = { date: 0, party: 0, held: 0, source: 0 };
  for (const record of index.records) {
    const profile = PROFILES[record.record_ref.concept_id];
    if (!profile || record.coded_search_eligible === false) continue;
    const statement = profile.statements.flatMap(field => strings(record.value[field])).join(' ');
    for (let stageIndex = 0; stageIndex < pattern.stages.length; stageIndex++) {
      const stage = pattern.stages[stageIndex], signal = SIGNALS[stage.signal];
      if (!signal) throw Error('PATTERN_SIGNAL_UNKNOWN');
      const entered = stage.signal === 'exclusivity_agreement' && profile.entered
        && (record.record_ref.concept_id === 'exclusivity.entered' || /\bexclusivity\b/i.test(statement));
      if (!entered && !signal(statement)) continue;
      if (held(record, [profile.date, ...profile.statements, ...profile.participants])) { omitted.held++; continue; }
      const evidence = (record.source || []).filter(source => typeof source.quotation === 'string' && signal(source.quotation));
      if (!evidence.length) { omitted.source++; continue; }
      const timing = ordering.metadata(record, profile.date), date = timing.date;
      if (!date && !timing.anchors.length) { omitted.date++; continue; }
      const explicitParticipants = profile.participants.flatMap(field => strings(record.value[field]));
      const partyText = [statement, ...explicitParticipants].join(' ');
      const sourceText = (record.source || []).map(source => source.quotation).join(' ');
      const namedParticipants = explicitParticipants.flatMap(participant => {
        const exact = bidders.filter(bidder => normal(participant) === normal(bidder));
        return exact.length ? exact : bidders.filter(bidder => containsName(participant, bidder));
      });
      const explicitBidders = [...new Set(namedParticipants)].filter(bidder => containsName(sourceText, bidder));
      const counterparties = explicitBidders.length ? explicitBidders
        : bidders.filter(bidder => containsName(partyText, bidder) && containsName(sourceText, bidder));
      if (counterparties.length !== 1) { omitted.party++; continue; }
      const partyEvidence = evidence.filter(source => source.quotation.split(/[.!?;]/).filter(signal).some(clause => {
        const named = bidders.filter(bidder => containsName(clause, bidder))
          .filter(bidder => !bidders.some(other => normal(other) !== normal(bidder)
            && normal(other).includes(normal(bidder)) && containsName(clause, other)));
        return named.length === 0 || named.length === 1 && normal(named[0]) === normal(counterparties[0]);
      }));
      if (!partyEvidence.length) { omitted.party++; continue; }
      facts.push({ stage: stage.key, stageIndex, label: stage.label, date, dateLabel:timing.dateLabel,date_field:profile.date, party: counterparties[0], target,
        event_id: record.owner_event_id, record_id: record.record_ref.record_id,
        statement: entered ? 'Entered into the exclusivity agreement.' : statement,
        participants: [...new Set(explicitParticipants)], evidence: partyEvidence, supportingSources: record.source || [] });
    }
  }
  const unique = new Map();
  for (const fact of facts) {
    const key = [fact.stage, fact.party, fact.date, fact.event_id || fact.record_id].join('|');
    if (!unique.has(key)) unique.set(key, fact);
  }
  return { facts: [...unique.values()], omitted };
}

function orderedSequences(facts, stages, accept = () => true, options = {}) {
  if (!Array.isArray(stages) || stages.length < 2 || stages.length > 5) throw Error('PATTERN_STAGES_INVALID');
  const compare = options.ordering?.compare || ((a,b)=>a.date&&b.date&&a.date!==b.date
    ?{direction:a.date<b.date?1:-1,basis:'CALENDAR_DATE',explanation:'The saved events have distinct calendar dates.',sources:[]}:null);
  const before=(a,b)=>compare(a,b)?.direction===1;
  const ordered = [...facts].sort((a, b) => {const relation=compare(a,b);return relation?-relation.direction:
    (a.date||'').localeCompare(b.date||'')||a.record_id.localeCompare(b.record_id);});
  const output = [], previousEnd = new Map();
  const last = stages.length - 1;
  const group = fact => normal(fact.joinKey || fact.party);
  for (const end of ordered.filter(fact => fact.stageIndex === last)) {
    let attempts = 0;
    function findChain(steps, after) {
      if (++attempts > 10000) throw Error('PATTERN_SEARCH_LIMIT');
      if (steps.length === last) {
        const sequence = { party: end.party, target: end.target, subject: end.subject || null, steps: [...steps, end],
          elapsedDays: end.date&&steps[0].date?Math.round((Date.parse(end.date) - Date.parse(steps[0].date)) / DAY):null,
          orderEvidence:[...steps,end].slice(1).map((step,index)=>({
            fromRecordId:steps[index].record_id,toRecordId:step.record_id,...compare(steps[index],step)})) };
        return accept(sequence) ? sequence : null;
      }
      const candidates = options.pairing === 'adjacent' ? [...ordered].reverse() : ordered;
      for (const fact of candidates) {
        if (fact.stageIndex !== steps.length || group(fact) !== group(end)
          || after && !before(after,fact) || !before(fact,end) || fact.event_id && fact.event_id === end.event_id
          || steps.some(step => step.event_id && step.event_id === fact.event_id)) continue;
        if (options.pairing === 'adjacent' && ordered.some(other => other.stageIndex === fact.stageIndex
          && group(other) === group(fact) && other.record_id !== fact.record_id && other.record_id !== end.record_id
          && !(other.event_id && (other.event_id === fact.event_id || other.event_id === end.event_id))
          && !before(other,fact) && !before(end,other))) return null;
        const result = findChain([...steps, fact], fact);
        if (result) return result;
        if (options.pairing === 'adjacent') return null;
      }
      return null;
    }
    const sequence = findChain([], options.pairing === 'adjacent' ? null : previousEnd.get(group(end)) || null);
    if (sequence) output.push(sequence);
    if (!options.consumeMatchedOnly || sequence) previousEnd.set(group(end), end);
  }
  return output;
}

function queryOrderedPattern({ index, patternKey, deal, filters = {} }) {
  const pattern = getOrderedPattern(patternKey);
  if (!pattern) throw Error('QUERY_INVALID');
  const ordering=createSourceEventOrder(index);
  const { facts, omitted } = collectStageFacts({ index, pattern, label: deal.label, ordering });
  const sequences = orderedSequences(facts, pattern.stages, sequence =>
    (!pattern.collector || require('../../../../../storylines/lib/server/ordered-pattern-values').validValueSequence(sequence, pattern))
    &&
    (!filters.party || [sequence.target, sequence.party, ...sequence.steps.flatMap(step => step.participants)]
      .some(name => containsName(name, filters.party)))
    && (!filters.from || sequence.steps[0].date && sequence.steps[0].date >= filters.from)
    && (!filters.to || sequence.steps.at(-1).date && sequence.steps.at(-1).date <= filters.to)
    && (!filters.q || normal(sequence.steps.map(step => step.statement + ' ' + step.evidence.map(source => source.quotation).join(' ')).join(' '))
      .includes(normal(filters.q))), { pairing: pattern.pairing, consumeMatchedOnly: !!pattern.collector, ordering });
  return { pattern: { key: pattern.key, version: pattern.version, label: pattern.label,
    elapsedLabel: pattern.elapsedLabel || 'days between first and last steps', limitation: pattern.limitation },
    matches: sequences.map(sequence => ({ ...sequence,
      comparisonNote: pattern.collector === 'bid_values' && (!sequence.steps[0].comparison?.key
        || sequence.steps[0].comparison.key !== sequence.steps.at(-1).comparison?.key)
        ? 'The source describes the later bid as an increase. No price difference from the rejected bid is calculated.' : null,
      id: createHash('sha256').update(JSON.stringify([pattern.key, pattern.version, deal.revision,
        sequence.party, sequence.steps.map(step => step.record_id)])).digest('hex'),
      steps: sequence.steps.map(step => ({ ...step,
        href: step.event_id ? readingHref(deal.selection, 'timeline', { event: step.event_id })
          : readingHref(deal.selection, 'search', { q: pattern.collector === 'fee_values' ? 'termination fee' : pattern.collector === 'bid_values' ? 'proposal' : 'exclusivity', ...(step.date?{from:step.date,to:step.date}:{}) }) })) })),
    coverage: { recordCount: index.records.length, stageFactCount: facts.length,
      omitted, sameDayOrderUnresolved: facts.some(first => facts.some(second => first.stageIndex < second.stageIndex
        && normal(first.joinKey || first.party) === normal(second.joinKey || second.party)
        && first.event_id !== second.event_id && first.date && first.date === second.date && !ordering.compare(first,second))) } };
}

module.exports = { exactDate, collectStageFacts, orderedSequences, queryOrderedPattern };
