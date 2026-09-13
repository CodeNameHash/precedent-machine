'use strict';

const COMPILATION_SCHEMA = 'storylines-ordinary-analysis-typed-search-compilation/1.1.0';
const QUERY_SCHEMA = 'storylines-ordinary-analysis-search-query/1.1.0';
const RESPONSE_QUERY_SCHEMA = 'storylines-ordinary-analysis-search-query/1.2.0';
const SCOPE = /^[a-z0-9][a-z0-9-]{0,79}$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const FILTER_NAMES = new Set(['words', 'bidder', 'event', 'from', 'to', 'response',
  'response category']);
const RESPONSE_CATEGORIES = Object.freeze({
  'outright rejection': 'OUTRIGHT_REJECTION',
  'conditional refusal': 'CONDITIONAL_REFUSAL',
  'concern without rejection': 'CONCERN_WITHOUT_REJECTION'
});
const RESPONSE_CATEGORY_IDS = new Set(Object.values(RESPONSE_CATEGORIES));
const RESPONSE_SUBJECTS = Object.freeze({
  'outright rejection': 'OUTRIGHT_REJECTION',
  'outright rejections': 'OUTRIGHT_REJECTION',
  'conditional refusal': 'CONDITIONAL_REFUSAL',
  'conditional refusals': 'CONDITIONAL_REFUSAL',
  'concern without rejection': 'CONCERN_WITHOUT_REJECTION',
  'concerns without rejection': 'CONCERN_WITHOUT_REJECTION'
});
const CLASSIFICATION = /\b(outright\s+rejections?|conditional\s+refusals?|rejections?|reject(?:ed|ing)?|turn(?:ed|ing)?\s+down|declin(?:e|ed|ing)|refus(?:e|ed|al|als|ing)|say(?:ing)?\s+no\s+to|said\s+no\s+to|did\s+not\s+accept)\b/i;
const BARE_CLASSIFICATION = Object.freeze([
  /^(?:show\s+|find\s+|search\s+for\s+)?outright\s+rejections?[?!.]?$/i,
  /^(?:show\s+|find\s+|search\s+for\s+)?conditional\s+refusals?[?!.]?$/i,
  /^(?:show\s+|find\s+|search\s+for\s+)?rejections?[?!.]?$/i,
  /^reasons\s+for\s+saying\s+no\s+to\s+(?:a\s+)?bids?[?!.]?$/i,
  /^board\s+said\s+no\s+to\s+proposals?[?!.]?$/i,
  /^bids?\s+the\s+board\s+did\s+not\s+accept[?!.]?$/i
]);
const UNSUPPORTED_CONSTRAINT = /\b(?:not|except|excluding|exclude|without|other\s+than|more\s+than|less\s+than|at\s+least|at\s+most|after|before)\b/i;
const AMBIGUOUS_JOIN = /\b(?:or|either)\b/i;

const EVENT_TERMS = Object.freeze({
  'proposals': 'bid.proposal',
  'changes to proposals': 'bid.change',
  'collective offer labels': 'bid.collective_offer_label',
  'party aliases': 'entity.alias',
  'meetings': 'meeting.occurrence',
  'calls and other contacts': 'contact.event',
  'meeting attendees': 'meeting.attendance',
  'negotiating positions': 'negotiation.event',
  'board decisions': 'governance.decision',
  'material process events': 'process.material_event',
  'signing': 'process.signing',
  'deal jumps': 'process.deal_jump',
  'other important events': 'process.important_event',
  'exclusivity requests': 'exclusivity.request',
  'exclusivity entered': 'exclusivity.entered',
  'conditional exclusivity authority': 'exclusivity.conditional_authorisation',
  'proposed exclusivity changes': 'exclusivity.proposed_term_change',
  'exclusivity extensions': 'exclusivity.extension',
  'exclusivity terminations': 'exclusivity.termination',
  'adviser advice': 'adviser.advice',
  'adviser opinions': 'adviser.opinion',
  'adviser engagements': 'adviser.engagement',
  'adviser fees': 'adviser.fee',
  'disclosed interests': 'process.disclosed_interest',
  'projection versions': 'projection.version_count',
  'consideration calculations': 'process.consideration_calculation'
});
const EVENT_IDS = new Set(Object.values(EVENT_TERMS));
const NATURAL_EVENT_TERMS = Object.freeze(Object.keys(EVENT_TERMS)
  .sort((left, right) => right.length - left.length));

function freezeQuery(query) {
  return Object.freeze({ ...query, scope_keys: Object.freeze([...query.scope_keys]) });
}

function refused(normalizedInput, reason, message, detail = null, broaderSearch = null) {
  return Object.freeze({
    schema: COMPILATION_SCHEMA,
    ok: false,
    normalized_input: normalizedInput,
    interpretation: null,
    query: null,
    failure: Object.freeze({ reason, message, detail }),
    broader_search: broaderSearch
  });
}

function canonicalDate(value) {
  if (!DATE.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(parsed.valueOf()) && parsed.toISOString().slice(0, 10) === value;
}

function queryFor(scopeKeys, filters, topic) {
  const responseCategory = filters.response_category || null;
  const responseQuery = topic === 'PROPOSAL_RESPONSE';
  return freezeQuery({
    schema: responseQuery ? RESPONSE_QUERY_SCHEMA : QUERY_SCHEMA,
    scope_keys: scopeKeys,
    bidder: filters.bidder || null,
    event: filters.event || null,
    date_from: filters.from || null,
    date_to: filters.to || null,
    cursor: null,
    limit: 20,
    text: filters.words || null,
    topic,
    ...(responseQuery ? { response_category: responseCategory } : {})
  });
}

function parseFilters(clauses, normalizedInput) {
  const filters = {};
  for (const clause of clauses) {
    const match = /^([a-z][a-z ]*):\s*(.+)$/i.exec(clause);
    if (!match) return { failure: refused(normalizedInput, 'MALFORMED_FILTER',
      `Typed filter must use name: value syntax: ${clause}`, { clause }) };
    const rawName = match[1].trim().toLowerCase();
    const name = rawName === 'response category' ? 'response' : rawName;
    const value = match[2].trim();
    if (!FILTER_NAMES.has(rawName)) return { failure: refused(normalizedInput, 'UNKNOWN_FILTER',
      `Typed filter is not supported: ${rawName}`, { clause, filter: rawName }) };
    if (Object.hasOwn(filters, name)) return { failure: refused(normalizedInput, 'DUPLICATE_FILTER',
      `Typed filter appears more than once: ${name}`, { clause, filter: name }) };
    if ((name === 'words' && value.length > 200) || (name === 'bidder' && value.length > 120)) {
      return { failure: refused(normalizedInput, 'FILTER_TOO_LONG',
        `Typed filter is too long: ${name}`, { clause, filter: name }) };
    }
    filters[name] = value;
  }
  if (filters.event) {
    const eventTerm = filters.event.toLowerCase();
    const event = EVENT_TERMS[eventTerm] || (EVENT_IDS.has(eventTerm) ? eventTerm : null);
    if (!event) return { failure: refused(normalizedInput, 'INVALID_EVENT',
      `Event filter is not an ordinary saved-event type: ${filters.event}`,
      { clause: `event: ${filters.event}`, filter: 'event' }) };
    filters.event = event;
  }
  if (filters.response) {
    const responseTerm = filters.response.toLowerCase();
    const category = RESPONSE_CATEGORIES[responseTerm]
      || (RESPONSE_CATEGORY_IDS.has(filters.response) ? filters.response : null);
    if (!category) return { failure: refused(normalizedInput, 'INVALID_RESPONSE_CATEGORY',
      `Response filter is not a saved response category: ${filters.response}`,
      { clause: `response: ${filters.response}`, filter: 'response' }) };
    filters.response_category = category;
    delete filters.response;
  }
  for (const name of ['from', 'to']) {
    if (filters[name] && !canonicalDate(filters[name])) {
      return { failure: refused(normalizedInput, 'INVALID_DATE',
        `Date filter must be a real YYYY-MM-DD date: ${filters[name]}`,
        { clause: `${name}: ${filters[name]}`, filter: name }) };
    }
  }
  if (filters.from && filters.to && filters.from > filters.to) {
    return { failure: refused(normalizedInput, 'INVALID_DATE_RANGE',
      'The from date must not be later than the to date.',
      { from: filters.from, to: filters.to }) };
  }
  return { filters };
}

function interpretationFor(subject, filters) {
  const parts = [subject];
  if (filters.bidder) parts.push(`bidder "${filters.bidder}"`);
  if (filters.event) parts.push(`event ${filters.event}`);
  if (filters.from) parts.push(`from ${filters.from}`);
  if (filters.to) parts.push(`to ${filters.to}`);
  if (filters.words) parts.push(`all search words "${filters.words}"`);
  if (filters.response_category) parts.push(`saved response category ${filters.response_category}`);
  return parts.join('; ');
}

function classificationSurface(input) {
  return input.replace(/"[^"]*"/g, '');
}

function isBareClassification(input) {
  return BARE_CLASSIFICATION.some(pattern => pattern.test(input));
}

function setNaturalFilter(filters, name, value, normalizedInput) {
  if (Object.hasOwn(filters, name)) return { failure: refused(normalizedInput, 'DUPLICATE_FILTER',
    `Search filter appears more than once: ${name}`, { filter: name }) };
  filters[name] = value;
  return null;
}

function naturalSubject(input) {
  let text = input.replace(/[?!.]$/, '').trim();
  const boardPatterns = [
    /^what\s+did\s+(?:the\s+)?board\s+say\s+about\s+(?:the\s+)?(?:proposals|bids|offers)\b/i,
    /^how\s+did\s+(?:the\s+)?board\s+respond\s+to\s+(?:the\s+)?(?:proposals|bids|offers)\b/i,
    /^board\s+responses?\s+(?:to|about)\s+(?:the\s+)?(?:proposals|bids|offers)\b/i
  ];
  for (const pattern of boardPatterns) {
    const match = pattern.exec(text);
    if (match) return { topic: 'PROPOSAL_RESPONSE', event: null,
      label: 'Board responses to proposals', remainder: text.slice(match[0].length).trim() };
  }
  text = text.replace(/^(?:show(?:\s+me)?|find|search\s+for|list|give\s+me|which|what)\s+/i, '');
  const board = /^board\s+responses?\s+(?:to|about)\s+(?:the\s+)?(?:proposals|bids|offers)\b/i.exec(text);
  if (board) return { topic: 'PROPOSAL_RESPONSE', event: null,
    label: 'Board responses to proposals', remainder: text.slice(board[0].length).trim() };
  const all = /^all\s+saved\s+events\b/i.exec(text);
  if (all) return { topic: null, event: null, label: 'All saved events',
    remainder: text.slice(all[0].length).trim() };
  for (const term of NATURAL_EVENT_TERMS) {
    const match = new RegExp(`^${term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').exec(text);
    if (!match) continue;
    return { topic: null, event: EVENT_TERMS[term],
      label: `${term[0].toUpperCase()}${term.slice(1)}`, remainder: text.slice(match[0].length).trim() };
  }
  return null;
}

function validateNaturalFilters(filters, normalizedInput) {
  if (filters.words && filters.words.length > 200) return refused(normalizedInput,
    'FILTER_TOO_LONG', 'Search wording must be at most 200 characters.', { filter: 'words' });
  if (filters.bidder && filters.bidder.length > 120) return refused(normalizedInput,
    'FILTER_TOO_LONG', 'Bidder name must be at most 120 characters.', { filter: 'bidder' });
  for (const name of ['from', 'to']) {
    if (filters[name] && !canonicalDate(filters[name])) return refused(normalizedInput,
      'INVALID_DATE', `Date filter must be a real YYYY-MM-DD date: ${filters[name]}`,
      { filter: name });
  }
  if (filters.from && filters.to && filters.from > filters.to) return refused(normalizedInput,
    'INVALID_DATE_RANGE', 'The from date must not be later than the to date.',
    { from: filters.from, to: filters.to });
  return null;
}

function compileNaturalSearch(subjectText, initialFilters, normalizedInput) {
  if ((subjectText.match(/"/g) || []).length % 2 !== 0) return { failure: refused(normalizedInput,
    'MALFORMED_NATURAL_QUERY', 'Quoted wording must have an opening and closing quotation mark.') };
  const unquoted = classificationSurface(subjectText);
  if (CLASSIFICATION.test(unquoted)) return null;
  const constraintSurface = unquoted
    .replace(/\bon\s+or\s+(?:after|before)\s+\d{4}-\d{2}-\d{2}\b/gi, '');
  if (/\bexact\s+(?:words?|wording)\b/i.test(constraintSurface)) return { failure: refused(normalizedInput,
    'UNSUPPORTED_CONSTRAINT', 'Quoted search words can appear in any order. Exact phrase search is not supported.') };
  if (UNSUPPORTED_CONSTRAINT.test(constraintSurface)) return { failure: refused(normalizedInput,
    'UNSUPPORTED_CONSTRAINT', 'This search cannot compile negative or exclusion constraints, rankings, or exclusive dates.') };
  if (AMBIGUOUS_JOIN.test(constraintSurface)) return { failure: refused(normalizedInput,
    'AMBIGUOUS_REQUEST', 'Search one event type at a time. This request contains alternatives.') };
  const subject = naturalSubject(subjectText);
  if (!subject) return null;
  const filters = { ...initialFilters };
  if (subject.event && filters.event) return { failure: refused(normalizedInput,
    'DUPLICATE_FILTER', 'The natural event type conflicts with the explicit event filter.',
    { natural_event: subject.event, event: filters.event }) };
  let remainder = subject.remainder;
  while (remainder) {
    remainder = remainder.replace(/^\s*,\s*/, '').trim();
    if (/^and\b/i.test(remainder)) return { failure: refused(normalizedInput,
      'AMBIGUOUS_REQUEST', 'Search one event type or qualifier at a time. The word "and" is ambiguous here.') };
    let match = /^between\s+(\d{4}-\d{2}-\d{2})\s+and\s+(\d{4}-\d{2}-\d{2})\b/i.exec(remainder)
      || /^from\s+(\d{4}-\d{2}-\d{2})\s+(?:to|through)\s+(\d{4}-\d{2}-\d{2})\b/i.exec(remainder);
    if (match) {
      const duplicate = setNaturalFilter(filters, 'from', match[1], normalizedInput)
        || setNaturalFilter(filters, 'to', match[2], normalizedInput);
      if (duplicate) return duplicate;
      remainder = remainder.slice(match[0].length).trim();
      continue;
    }
    match = /^on\s+or\s+after\s+(\d{4}-\d{2}-\d{2})\b/i.exec(remainder)
      || /^from\s+(\d{4}-\d{2}-\d{2})\b/i.exec(remainder);
    if (match) {
      const duplicate = setNaturalFilter(filters, 'from', match[1], normalizedInput);
      if (duplicate) return duplicate;
      remainder = remainder.slice(match[0].length).trim();
      continue;
    }
    match = /^on\s+or\s+before\s+(\d{4}-\d{2}-\d{2})\b/i.exec(remainder)
      || /^to\s+(\d{4}-\d{2}-\d{2})\b/i.exec(remainder);
    if (match) {
      const duplicate = setNaturalFilter(filters, 'to', match[1], normalizedInput);
      if (duplicate) return duplicate;
      remainder = remainder.slice(match[0].length).trim();
      continue;
    }
    match = /^(?:containing|mentioning|mention|with)\s+(?:(?:the\s+)?(?:exact\s+)?(?:words?|wording)\s+)?"([^"]+)"/i.exec(remainder);
    if (match) {
      const duplicate = setNaturalFilter(filters, 'words', match[1], normalizedInput);
      if (duplicate) return duplicate;
      remainder = remainder.slice(match[0].length).trim();
      continue;
    }
    match = /^(?:from|by|for|involv(?:e|ing))\s+(?:bidder\s+)?(?:"([^"]+)"|(Party\s+[A-Za-z0-9]+|[A-Za-z0-9][A-Za-z0-9.&'’-]*))(?=\s|$)/i.exec(remainder);
    if (match) {
      const bidder = (match[1] || match[2]).trim();
      const duplicate = setNaturalFilter(filters, 'bidder', bidder, normalizedInput);
      if (duplicate) return duplicate;
      remainder = remainder.slice(match[0].length).trim();
      continue;
    }
    const reason = /^(?:with\s+more\s+than|with\s+less\s+than|after\b|before\b)/i.test(remainder)
      ? 'UNSUPPORTED_CONSTRAINT' : 'UNSUPPORTED_LANGUAGE';
    const message = reason === 'UNSUPPORTED_CONSTRAINT'
      ? 'This search cannot compile that constraint exactly.'
      : `This search cannot compile this wording: ${remainder}`;
    return { failure: refused(normalizedInput, reason, message, { remainder }) };
  }
  const invalid = validateNaturalFilters(filters, normalizedInput);
  if (invalid) return { failure: invalid };
  return { filters, topic: subject.topic, event: subject.event, label: subject.label };
}

function compileOrdinaryAnalysisTypedSearch({ input, scopeKeys } = {}) {
  if (!Array.isArray(scopeKeys) || scopeKeys.length === 0 || scopeKeys.length > 10
    || new Set(scopeKeys).size !== scopeKeys.length
    || scopeKeys.some(key => typeof key !== 'string' || !SCOPE.test(key))) {
    return refused(null, 'INVALID_SCOPE',
      'Selected saved-deal scopes are missing, duplicated or invalid.');
  }
  if (typeof input !== 'string' || input.length > 512
    || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2060-\u2064\u2066-\u2069\ufeff]/.test(input)) {
    return refused(null, 'INVALID_INPUT', 'Typed search must be a safe string of at most 512 characters.');
  }
  const normalizedInput = input.replace(/\s+/g, ' ').trim();
  if (!normalizedInput) return refused(normalizedInput, 'INVALID_INPUT', 'Typed search is empty.');
  const clauses = normalizedInput.split(';').map(value => value.trim());
  if (clauses.some(value => !value)) return refused(normalizedInput, 'MALFORMED_FILTER',
    'Typed search contains an empty subject or filter clause.');
  const subjectText = clauses.shift();
  const subject = subjectText.replace(/^(?:show|find|search for)\s+/i, '').trim();
  const parsed = parseFilters(clauses, normalizedInput);
  if (parsed.failure) return parsed.failure;
  const filters = parsed.filters;
  const subjectKey = subject.toLowerCase();
  let topic;
  let subjectLabel;
  const subjectResponseCategory = RESPONSE_SUBJECTS[subjectKey] || null;
  if (subjectResponseCategory) {
    if (filters.response_category) return refused(normalizedInput, 'DUPLICATE_FILTER',
      'The response category appears in both the subject and an explicit filter.',
      { filter: 'response' });
    filters.response_category = subjectResponseCategory;
    topic = 'PROPOSAL_RESPONSE';
    subjectLabel = subjectKey[0].toUpperCase() + subjectKey.slice(1);
  } else if (['board responses to proposals', 'proposal responses'].includes(subjectKey)) {
    topic = 'PROPOSAL_RESPONSE';
    subjectLabel = subjectKey === 'proposal responses'
      ? 'Proposal responses' : 'Board responses to proposals';
  } else if (subjectKey === 'all saved events') {
    topic = null;
    subjectLabel = 'All saved events';
  } else {
    const natural = compileNaturalSearch(subjectText, filters, normalizedInput);
    if (natural?.failure) return natural.failure;
    if (natural) {
      topic = natural.topic;
      subjectLabel = natural.label;
      Object.assign(filters, natural.filters);
      if (natural.event) filters.event = natural.event;
    } else if (CLASSIFICATION.test(classificationSurface(subjectText))) {
      const completeBareRequest = isBareClassification(subjectText);
      const broaderSearch = completeBareRequest ? Object.freeze({
        label: 'Search Board responses to proposals',
        note: 'This broader search includes discussion and conditional responses. It does not establish rejection.',
        query: queryFor(scopeKeys, filters, 'PROPOSAL_RESPONSE')
      }) : null;
      return refused(normalizedInput, 'LEGAL_CLASSIFICATION_UNSUPPORTED', completeBareRequest
        ? 'This search cannot establish whether a response is an outright rejection or a conditional refusal.'
        : 'This search cannot establish rejection and cannot compile every part of that request. Use a supported bare request with exact typed filters.',
      { subject: subjectText }, broaderSearch);
    } else {
      return refused(normalizedInput, 'REQUEST_UNSUPPORTED',
        'This search supports saved event types, Board responses, bidder, inclusive dates and quoted words.',
        { subject });
    }
  }
  if (filters.response_category) {
    topic = 'PROPOSAL_RESPONSE';
  }
  return Object.freeze({
    schema: COMPILATION_SCHEMA,
    ok: true,
    normalized_input: normalizedInput,
    interpretation: interpretationFor(subjectLabel, filters),
    query: queryFor(scopeKeys, filters, topic),
    failure: null,
    broader_search: null
  });
}

module.exports = { COMPILATION_SCHEMA, EVENT_TERMS, compileOrdinaryAnalysisTypedSearch };
