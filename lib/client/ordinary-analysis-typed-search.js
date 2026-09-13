'use strict';

const COMPILATION_SCHEMA = 'storylines-ordinary-analysis-typed-search-compilation/1.0.0';
const QUERY_SCHEMA = 'storylines-ordinary-analysis-search-query/1.1.0';
const SCOPE = /^[a-z0-9][a-z0-9-]{0,79}$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const FILTER_NAMES = new Set(['words', 'bidder', 'event', 'from', 'to']);
const CLASSIFICATION = /\b(outright\s+rejections?|conditional\s+refusals?|rejections?|reject(?:ed|ing)?|turn(?:ed|ing)?\s+down|declin(?:e|ed|ing)|refus(?:e|ed|al|als|ing)|say(?:ing)?\s+no\s+to|said\s+no\s+to|did\s+not\s+accept)\b/i;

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
  return freezeQuery({
    schema: QUERY_SCHEMA,
    scope_keys: scopeKeys,
    bidder: filters.bidder || null,
    event: filters.event || null,
    date_from: filters.from || null,
    date_to: filters.to || null,
    cursor: null,
    limit: 20,
    text: filters.words || null,
    topic
  });
}

function parseFilters(clauses, normalizedInput) {
  const filters = {};
  for (const clause of clauses) {
    const match = /^([a-z][a-z ]*):\s*(.+)$/i.exec(clause);
    if (!match) return { failure: refused(normalizedInput, 'MALFORMED_FILTER',
      `Typed filter must use name: value syntax: ${clause}`, { clause }) };
    const name = match[1].trim().toLowerCase();
    const value = match[2].trim();
    if (!FILTER_NAMES.has(name)) return { failure: refused(normalizedInput, 'UNKNOWN_FILTER',
      `Typed filter is not supported: ${name}`, { clause, filter: name }) };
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
  if (filters.words) parts.push(`literal words "${filters.words}"`);
  return parts.join('; ');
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
  if (subjectKey === 'board responses to proposals') {
    topic = 'PROPOSAL_RESPONSE';
    subjectLabel = 'Board responses to proposals';
  } else if (subjectKey === 'all saved events') {
    topic = null;
    subjectLabel = 'All saved events';
  } else if (CLASSIFICATION.test(subject)) {
    const broaderQuery = queryFor(scopeKeys, filters, 'PROPOSAL_RESPONSE');
    return refused(normalizedInput, 'LEGAL_CLASSIFICATION_UNSUPPORTED',
      'This search cannot establish whether a response is an outright rejection or a conditional refusal.',
      { subject }, Object.freeze({
        label: 'Search Board responses to proposals',
        note: 'This broader search includes discussion and conditional responses. It does not establish rejection.',
        query: broaderQuery
      }));
  } else {
    return refused(normalizedInput, 'REQUEST_UNSUPPORTED',
      'This bounded typed search supports Board responses to proposals or All saved events.', { subject });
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
