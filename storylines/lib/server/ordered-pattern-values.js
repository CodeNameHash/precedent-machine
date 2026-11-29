'use strict';

const FIELDS = {
  'governance.decision': { date: 'decision_date', text: ['decision_action'], parties: ['decision_body'] },
  'negotiation.event': { date: 'negotiation_date', text: ['disclosed_position'], parties: ['actors', 'position_owner'] },
  'process.material_event': { date: 'event_date', text: ['description'], parties: ['actors'] },
  'bid.proposal': { date: 'proposal_date', text: ['consideration'], parties: ['bidder'] }
};
const strings = value => Array.isArray(value) ? value.flatMap(strings) : typeof value === 'string' ? [value] : [];
const escape = text => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const rejected = text => {
  if (/\breportedly\b|media report/i.test(text)) return false;
  const match = /\b(?:reject(?:ed|ing)?|declined)\s+(?:(?:the|a|an|its)\s+)?(?:\$[\d,.]+\s+)?(?:offer|bid|proposal)\b|\b(?:offer|bid|proposal)\b[^.!?]{0,60}\b(?:inadequate|insufficient|undervalued)\b/i.exec(text);
  if (!match) return false;
  return !/\b(?:if|whether|would|could|not|never)\b|n['’]t\b/i.test(text.slice(0, match.index).split(/[.!?;]/).pop().slice(-100) + match[0]);
};

function perShare(text) {
  if (/[A-Za-z]\$/.test(text) || /\b(?:CVR|contingent|up to|approximately|implied|exchange ratio|stock-for-stock|between|range|at least|at most)\b/i.test(text)
    || /\bplus\b|\$[\d,.]+\s*(?:-|–|to|or)\s*\$?\d/i.test(text)) return null;
  if (/\bstock\b/i.test(text.replace(/common stock|stockholders?/gi, ''))) return null;
  const matches = [...text.matchAll(/\$([\d,]+(?:\.\d+)?)\s+per\s+(?:(?:share of (?:the|our|its|[A-Za-z]+(?:[’']s)?)?\s*)|share\b)/gi)];
  const amounts = [...new Set(matches.map(match => Number(match[1].replace(/,/g, ''))))];
  if (amounts.length !== 1 || !Number.isFinite(amounts[0]) || amounts[0] <= 0) return null;
  if (/\b(?:paid|payable|consideration)\b[^.!?]{0,70}\b(?:in stock|in shares|shares of stock)\b/i.test(text)) return null;
  return { amount: amounts[0], display: `$${amounts[0].toFixed(2)} per share`, key: 'SOURCE_DOLLAR_PER_SHARE' };
}

function explicitIncrease(text) {
  const match = /\b(?:increased?|raised?)\s+(?:(?:its|the|their|his|her)\s+)?(?:proposal|bid|offer|price)\b/i.exec(text);
  if (!match) return false;
  const prefix = text.slice(0, match.index).split(/[.!?;]/).pop().slice(-120);
  if (/\b(?:not|never|may|might|could|if|whether|request(?:ed|ing)?|ask(?:ed|ing)?)\b|n['’]t\b/i.test(prefix)) return false;
  return !/\bwould\b/i.test(prefix) || /\b(?:conveyed|proposed|offered|stated|said|communicated)\b/i.test(prefix);
}

const moneyTokens = text => [...text.matchAll(/\$([\d,]+(?:\.\d+)?)/g)].map(match => Number(match[1].replace(/,/g, '')));

function draftState(text) {
  const match = /\b(?:delivered|sent|circulated)\b[^.!?]{0,110}\bdraft\b|\bdraft\b[^.!?]{0,65}\b(?:included|provided|contemplated|reduced|increased|removed|restored|identified)\b/i.exec(text);
  return !!match && !/\b(?:if|whether|would|could|not|never|request(?:ed)?|proposed to)\b|n['’]t\b/i
    .test(text.slice(0, match.index).split(/[.!?;]/).pop().slice(-100) + match[0]);
}

function feeValueKey(display) {
  const money = /^\$([\d,.]+)(?:\s+(million|billion))?$/i.exec(display);
  if (money) return 'money:' + Number(money[1].replace(/,/g, '')) * ({ million: 1e6, billion: 1e9 }[money[2]?.toLowerCase()] || 1);
  const percent = /^(\d+(?:\.\d+)?)%\s+of\s+(.+)$/i.exec(display);
  return percent ? `percent:${Number(percent[1])}:${percent[2].replace(/[’']/g, "'").toLowerCase()}` : display.toLowerCase();
}

function feeTerms(text, names) {
  const result = [];
  const affirmed = match => match && !/\b(?:no|not|never|if|whether|would|could)\b|n['’]t\b/i
    .test(text.slice(0, match.index).split(/[.!?;,]|\band\b/i).pop().slice(-80));
  const value = '(\\$[\\d,.]+(?:\\s+(?:million|billion))?|\\d+(?:\\.\\d+)?%\\s+of\\s+[^,.;]{1,80}?(?:equity value|enterprise value|transaction consideration))';
  for (const payer of names) {
    const named = escape(payer).replace(/[’']/g, '[’\']');
    for (const kind of ['fiduciary', 'regulatory', 'reverse']) {
      const fee = `${kind} termination fee payable by ${named}(?=\\s|[,.;]|$)`;
      const amount = new RegExp(fee + `(?:\\s+to\\s+[^,.;]{1,60}?)?(?:,?\\s+(?:but\\s+)?at a reduced amount)?\\s+equal to\\s+${value}`, 'i').exec(text);
      if (affirmed(amount)) result.push({ kind, payer, display: amount[1], state: 'value' });
      else {
        const changed = new RegExp(`\\b(reduced|increased)\\s+(?:the\\s+)?(?:amount of the\\s+)?${fee}`, 'i').exec(text);
        if (affirmed(changed)) result.push({ kind, payer, display: `${changed[1][0].toUpperCase() + changed[1].slice(1).toLowerCase()}; amount not disclosed`, state: changed[1].toLowerCase() });
        else if (affirmed(new RegExp(`\\bremoved\\b[^.!?]{0,250}${fee}`, 'i').exec(text))) result.push({ kind, payer, display: 'Removed from the draft', state: 'removed' });
      }
    }
  }
  return result;
}

function feeDisplayQualification(text, term) {
  const marker = new RegExp(`${term.kind} termination fee payable by ${escape(term.payer)}(?=\\s|[,.;]|$)`, 'i').exec(text);
  if (!marker) return null;
  const clause = text.slice(marker.index + marker[0].length, marker.index + marker[0].length + 600)
    .split(/\b(?:(?:fiduciary|regulatory|reverse)\s+)?termination fee payable by\b/i)[0];
  return clause.match(/\bplus an additional fee in specified circumstances\b/i)?.[0] || null;
}

function collectValueStageFacts(options) {
  const { index, pattern, label, exactDate, bidderNames, held, containsName, normal, ordering } = options;
  const { target, bidders } = bidderNames(index, label);
  const facts = [], omitted = { date: 0, party: 0, held: 0, source: 0, value: 0 };
  const feeMode = pattern.collector === 'fee_values';
  const openDrafts = [];
  for (const record of index.records) {
    const profile = FIELDS[record.record_ref.concept_id];
    if (!profile || record.coded_search_eligible === false) continue;
    const statement = profile.text.flatMap(field => strings(record.value[field])).join(' ');
    const context = [statement, ...strings(record.value.subject), ...strings(record.value.conditions)].join(' ');
    const sources = (record.source || []).filter(source => typeof source.quotation === 'string');
    const sourceText = sources.map(source => source.quotation).join(' ');
    const isBid = record.record_ref.concept_id === 'bid.proposal';
    if (feeMode ? !/\bdraft\b/i.test(context) || !/\bmerger agreement\b/i.test(context) || !/termination fee/i.test(statement)
      : !isBid && !rejected(statement)) continue;
    if (held(record, [profile.date, ...profile.text, ...profile.parties, ...(feeMode ? ['subject', 'conditions'] : [])])) { omitted.held++; continue; }
    const timing=ordering?.metadata(record,profile.date), date = timing?.date || exactDate(record.value[profile.date]);
    if (!date && !timing?.anchors.length) { omitted.date++; continue; }
    const participants = profile.parties.flatMap(field => strings(record.value[field]));
    const partyText = [feeMode ? context : statement, ...participants].join(' ');
    const explicit = participants.flatMap(participant => bidders.filter(bidder => normal(participant) === normal(bidder)));
    const matching = [...new Set(explicit.length ? explicit : bidders.filter(bidder => containsName(partyText, bidder)))];
    const named = matching.filter(bidder => containsName(sourceText, bidder));
    if (named.length !== 1) { omitted.party++; continue; }
    const party = named[0];
    const base = { date,dateLabel:timing?.dateLabel||date,date_field:profile.date, party, target, event_id: record.owner_event_id, record_id: record.record_ref.record_id,
      source_record_id:record.record_ref.record_id,
      statement, participants: [...new Set([...participants, party, ...(containsName(sourceText, target) ? [target] : [])])], supportingSources: sources };
    if (!feeMode) {
      const price = perShare(statement);
      const increaseSources = isBid ? sources.filter(source => explicitIncrease(source.quotation)) : [];
      const sourceIncrease = increaseSources.length > 0 && moneyTokens(statement).every(amount => moneyTokens(sourceText).includes(amount));
      if (isBid && !price && !sourceIncrease) { omitted.value++; continue; }
      const evidence = !isBid ? sources.filter(source => rejected(source.quotation)
        && (!price || perShare(source.quotation)?.amount === price.amount))
        : sourceIncrease ? increaseSources : sources.filter(source => perShare(source.quotation)?.amount === price.amount);
      if (!evidence.length) { omitted.source++; continue; }
      const stageIndex = isBid ? 1 : 0;
      facts.push({ ...base, stageIndex, stage: pattern.stages[stageIndex].key, label: pattern.stages[stageIndex].label,
        evidence, valueDisplay: price?.display || (isBid ? statement || 'Not disclosed' : 'Not disclosed in this rejection'),
        comparison: price ? { ...price, sourceIncrease } : { amount: null, key: null, sourceIncrease } });
      continue;
    }
    if (!draftState(statement) || !sources.some(source => draftState(source.quotation) && /merger agreement/i.test(source.quotation))) { omitted.source++; continue; }
    if (/amounts?[^.!?]{0,120}\bopen\b|without proposing specific amounts/i.test(statement)) openDrafts.push({ date, party });
    const terms = feeTerms(context, [target, party]);
    if (!terms.length) { omitted.value++; continue; }
    for (const term of terms) {
      const evidence = sources.filter(source => feeTerms(source.quotation, [target, party]).some(other =>
        other.kind === term.kind && other.payer === term.payer && other.state === term.state
        && normal(other.display) === normal(term.display)));
      if (!evidence.length) { omitted.source++; continue; }
      const qualifier = feeDisplayQualification(context, term);
      const valueQualification = qualifier && evidence.some(source => feeDisplayQualification(source.quotation, term)) ? qualifier : null;
      for (let stageIndex = 0; stageIndex < 2; stageIndex++) facts.push({ ...base,
        record_id: base.record_id + ':' + term.kind + ':' + term.payer,
        stageIndex, stage: pattern.stages[stageIndex].key, label: pattern.stages[stageIndex].label,
        subject: `${term.kind[0].toUpperCase() + term.kind.slice(1)} termination fee payable by ${term.payer}`,
        joinKey: `${party}|${term.kind}|${term.payer}`, evidence, valueDisplay: term.display, valueQualification, comparison: term });
    }
  }
  for (const fact of facts) fact.openDraftDates = openDrafts.filter(row => row.party === fact.party).map(row => row.date);
  const unique = new Map(facts.map(fact => [[fact.stageIndex, fact.joinKey || fact.party, fact.date, fact.event_id, fact.valueDisplay].join('|'), fact]));
  return { facts: [...unique.values()], omitted };
}

function validValueSequence(sequence, pattern) {
  const [first, last] = [sequence.steps[0], sequence.steps.at(-1)];
  const a = first.comparison, b = last.comparison;
  if (!a || !b) return false;
  if (pattern.collector === 'bid_values') return a.key && a.key === b.key ? b.amount > a.amount : b.sourceIncrease;
  if ((last.openDraftDates || []).some(date => !date || !first.date || !last.date || date >= first.date && date <= last.date)) return false;
  if (a.kind !== b.kind || a.payer !== b.payer) return false;
  if (b.state === 'reduced' || b.state === 'increased') return true;
  if (b.state === 'removed') return a.state !== 'removed';
  if (a.state === 'removed') return b.state === 'value';
  return a.state === 'value' && b.state === 'value' && feeValueKey(a.display) !== feeValueKey(b.display);
}

module.exports = { collectValueStageFacts, validValueSequence, perShare, feeTerms };
