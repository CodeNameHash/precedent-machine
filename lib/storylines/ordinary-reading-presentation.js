'use strict';

const { projectOrdinaryEventAccount } = require('./ordinary-event-account');

const DATE_FIELDS = new Set(['proposal_date', 'change_date', 'meeting_date', 'contact_date',
  'negotiation_date', 'decision_date', 'event_date', 'signing_date', 'request_date',
  'authorisation_date', 'entered_date', 'extension_date', 'termination_date', 'jump_date',
  'approach_date', 'advice_date', 'opinion_date', 'engagement_date', 'disclosure_date',
  'written_opinion_date']);
const ACTOR_FIELDS = Object.freeze(['actors', 'parties', 'bidder', 'target', 'decision_body',
  'position_owner', 'requester', 'counterparty', 'adviser', 'recipient', 'client', 'proposer',
  'decision_maker', 'authorised_counterparty', 'obligor', 'beneficiary', 'beneficiaries',
  'persons', 'interested_person', 'company', 'counterparties', 'preparer', 'entity',
  'presenter', 'presenters', 'recipients', 'attendee_name']);
const MONTHS = Object.freeze({ january: 0, february: 1, march: 2, april: 3, may: 4,
  june: 5, july: 6, august: 7, september: 8, october: 9, november: 10, december: 11 });

function invalid() {
  throw new Error('ORDINARY_READING_RECORD_INVALID');
}

function clonePlain(value) {
  if (value === null || ['string', 'boolean'].includes(typeof value)) return value;
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (Array.isArray(value)) return value.map(clonePlain);
  if (!value || typeof value !== 'object'
    || ![Object.prototype, null].includes(Object.getPrototypeOf(value))) invalid();
  const descriptors = Object.getOwnPropertyDescriptors(value);
  if (Reflect.ownKeys(descriptors).some(key => typeof key !== 'string'
    || descriptors[key].get || descriptors[key].set || !descriptors[key].enumerable)) invalid();
  const result = {};
  for (const [key, descriptor] of Object.entries(descriptors)) result[key] = clonePlain(descriptor.value);
  return result;
}

function exactText(value) {
  return typeof value === 'string' && value.length > 0 ? value : null;
}

function exactTexts(value) {
  if (Array.isArray(value) && value.every(item => typeof item === 'string' && item.length > 0)) {
    return value.slice();
  }
  const scalar = exactText(value);
  return scalar ? [scalar] : [];
}

function unique(values) {
  const result = [];
  for (const value of values) if (!result.includes(value)) result.push(value);
  return result;
}

function participants(value) {
  return unique(ACTOR_FIELDS.flatMap(field => exactTexts(value[field])));
}

function people(values) {
  if (values.length < 2) return values[0] || null;
  return `${values.slice(0, -1).join(', ')} and ${values[values.length - 1]}`;
}

function sentence(value) {
  if (!value) return null;
  return /[.!?]$/.test(value) ? value : `${value}.`;
}

function capitalise(value) {
  return value ? `${value[0].toUpperCase()}${value.slice(1)}` : value;
}

function lowerFirst(value) {
  return value ? `${value[0].toLowerCase()}${value.slice(1)}` : value;
}

function addArrays(value, fields) {
  return fields.flatMap(field => exactTexts(value[field]));
}

function splitSemicolons(value) {
  const text = exactText(value);
  if (!text || !text.includes('; ')) return text ? [text] : [];
  const parts = text.split(/;\s+/);
  return parts.map((part, index) => index < parts.length - 1 ? `${part};` : part);
}

function labelledParts(label, value) {
  const parts = splitSemicolons(value);
  return parts.map((part, index) => index === 0 ? `${label}: ${part}` : part);
}

function allText(value) {
  if (typeof value === 'string') return [value];
  if (Array.isArray(value)) return value.flatMap(allText);
  if (value && typeof value === 'object') return Object.values(value).flatMap(allText);
  return [];
}

function analysisTags(conceptId, value) {
  if (!conceptId.startsWith('adviser.')) return [];
  const result = ['Adviser'];
  const text = ['subject', 'disclosed_substance', 'disclosed_conclusion', 'methodology',
    'instructions_or_limitations', 'purpose', 'qualification', 'qualifications']
    .flatMap(field => allText(value[field])).join(' ');
  if (/\b(?:financial|forecasts?|projections?|valuation|price|premium|consideration|CVR|cash flow|fairness)\b/i
    .test(text)) result.push('Financial analysis');
  if (/\bpreliminary\b/i.test(text)) result.push('Preliminary');
  if (/\bforecasts?\b/i.test(text)) result.push('Forecasts');
  return result;
}

function nestedTags(base, value) {
  const result = [base]; const text = allText(value).join(' ');
  if (/\bpreliminary\b/i.test(text)) result.push('Preliminary');
  if (/\bforecasts?\b/i.test(text)) result.push('Forecasts');
  return result;
}

function output({ heading, lead = null, bullets = [], tags = [], value, derivedValues = [],
  relativeTime }) {
  return { heading, lead, bullets: unique(bullets), tags: unique(tags),
    relative_time: relativeTime === undefined ? exactText(value.relative_time) : relativeTime,
    derived_values: derivedValues,
    participants: participants(value), topic: exactText(value.subject) };
}

function bid(value) {
  const bidder = exactText(value.bidder); const target = exactText(value.target);
  const perShare = exactText(value.per_share_consideration) || exactText(value.per_share_price);
  const aggregate = exactText(value.aggregate_consideration) || exactText(value.aggregate_value);
  const consideration = exactText(value.consideration);
  let concise = perShare ? `${perShare}${aggregate ? ` (${aggregate})` : ''}` : null;
  const simple = /^(\$[\d,.]+ (?:billion|million)) in (cash|stock), representing a price of (\$[\d,.]+ per share)(?: of .+)?$/i
    .exec(consideration || '');
  if (!concise && simple) concise = `${simple[3]} (${simple[1]} in total) in ${simple[2]}`;
  if (!concise && consideration && /^(?:up to |approximately )?\$[\d,.]+ per share(?: of [^.]+)?(?: in cash)?\.?$/i
    .test(consideration)) concise = consideration.replace(/\.$/, '');
  const label = exactText(value.proposal_label);
  const definition = label ? ` (the “${label}”)` : '';
  let lead;
  if (bidder && target && concise) lead = `${bidder} proposed to acquire ${target} for ${concise}${definition}`;
  else if (bidder && target) lead = `${bidder} made a proposal to acquire ${target}${definition}`;
  else if (bidder) lead = `${bidder} made a proposal${definition}`;
  else if (target) lead = `A proposal was made to acquire ${target}${definition}`;
  else lead = `A proposal was recorded${definition}`;
  lead = sentence(lead);
  const considerationBullets = consideration && !simple
    && consideration !== concise ? labelledParts('Consideration', consideration) : [];
  const bullets = [
    perShare && `Per-share consideration: ${perShare}`,
    aggregate && `Aggregate consideration: ${aggregate}`,
    ...considerationBullets,
    exactText(value.source_binding_characterisation)
      && `Source characterisation: ${value.source_binding_characterisation}`,
    ...addArrays(value, ['conditions', 'qualifications'])
  ].filter(Boolean);
  return output({ heading: 'Bid', lead, bullets, tags: ['Bid'], value });
}

function signing(value) {
  const named = exactTexts(value.parties); const namedText = people(named);
  const agreement = exactText(value.agreement_name);
  const nda = agreement && /\b(?:non[- ]disclosure|confidentiality) agreement\b/i.test(agreement);
  const lead = namedText || agreement
    ? sentence(`${namedText || 'The disclosed parties'} signed${agreement ? ` ${agreement}` : ''}`)
    : 'An agreement was signed.';
  return output({ heading: nda ? 'NDA Signed' : 'Agreement signed', lead,
    bullets: addArrays(value, ['conditions', 'qualifications']),
    tags: [nda ? 'Confidentiality' : 'Agreement'], value });
}

function materialEvent(value) {
  const description = exactText(value.description);
  const diligence = /\b(?:was|were|has been|had been) granted access\b/i
    .test(description || '');
  return output({ heading: diligence ? 'Diligence Access Granted' : 'Material event',
    lead: description ? sentence(description) : null,
    bullets: addArrays(value, ['conditions', 'qualifications']),
    tags: [diligence ? 'Diligence' : 'Process'], value });
}

function governance(value) {
  const body = exactText(value.decision_body); const action = exactText(value.decision_action);
  const lead = action ? sentence(`${body ? `${capitalise(body)} ${lowerFirst(action)}` : action}`) : null;
  return output({ heading: 'Governance action', lead,
    bullets: addArrays(value, ['conditions', 'qualifications']),
    tags: nestedTags('Governance', value), value });
}

function negotiation(value) {
  const owner = exactText(value.position_owner); const position = exactText(value.disclosed_position);
  const conditions = addArrays(value, ['conditions', 'qualifications']);
  const requiredBid = text => /\b(?:proposal|bid|offer)\b[^.]*\b(?:required|requirement|only if|unless|before)\b/i
    .test(text) || /\b(?:required|requirement|only if|unless)\b[^.]*\b(?:proposal|bid|offer)\b/i.test(text);
  const bidCondition = conditions.some(requiredBid) || requiredBid(position || '');
  const decline = /^(.+?) did not intend to submit a revised proposal at that time\.$/i.exec(position || '');
  const otherActor = exactTexts(value.actors).find(actor => !owner
    || !actor.toLowerCase().includes(owner.toLowerCase()));
  const informed = decline && owner && decline[1].toLowerCase() === owner.toLowerCase() && otherActor
    ? `${owner} informed ${otherActor.replace(/^representatives?\s+(?:from|of)\s+/i, '')} that it did not intend to submit a revised proposal at that time.`
    : null;
  const attributed = position && owner && position.toLowerCase().startsWith(owner.toLowerCase())
    ? position : position ? `${owner ? `${owner}: ` : ''}${position}` : null;
  return output({ heading: bidCondition ? 'Bid condition' : 'Negotiation',
    lead: informed || (attributed ? sentence(attributed) : null),
    bullets: conditions, tags: [bidCondition ? 'Bid condition' : 'Negotiation'], value });
}

function contact(value) {
  const form = exactText(value.contact_form); const presenter = exactText(value.presenter);
  const recipient = exactText(value.recipient); const subject = exactText(value.subject);
  const named = exactTexts(value.actors);
  let lead = null;
  const management = named.find(actor => /\bmanagement\b/i.test(actor));
  const representedCounterparty = named.find(actor => actor !== management
    && /\brepresentatives?\s+(?:from|of)\b/i.test(actor));
  if (presenter && recipient) lead = sentence(`${presenter} presented${subject ? ` ${subject}` : ''} to ${recipient}`);
  else if (/management presentation/i.test(form || '') && management && representedCounterparty) {
    lead = sentence(`${capitalise(management)} presented${subject ? ` ${subject}` : ''} to ${representedCounterparty}`);
  } else if (named.length > 0) {
    lead = sentence(`${people(named)} participated${subject ? ` regarding ${subject}` : ''}`);
  }
  return output({ heading: form || 'Contact', lead,
    bullets: addArrays(value, ['conditions', 'qualifications']), tags: ['Contact'], value });
}

function adviser(value, conceptId) {
  const account = projectOrdinaryEventAccount(conceptId, value);
  const adviserName = exactText(value.adviser); const recipient = exactText(value.recipient);
  const reportedOnly = conceptId === 'adviser.advice'
    && value.substance_disclosure === 'ADVICE_REPORTED_ONLY';
  const notDelivered = conceptId === 'adviser.opinion'
    && value.delivery_state === 'EXPRESSLY_NOT_DELIVERED';
  let lead = null;
  const subject = exactText(value.subject);
  if (reportedOnly) lead = sentence(`Advice was reported${adviserName ? ` from ${adviserName}` : ''}${
    recipient ? ` to ${recipient}` : ''}${subject ? ` about ${subject}` : ''}`);
  else if (notDelivered) lead = sentence(`${adviserName || 'The adviser'} did not deliver an opinion${
    recipient ? ` to ${recipient}` : ''}`);
  else if (['adviser.advice', 'adviser.opinion'].includes(conceptId) && adviserName) {
    lead = sentence(`${adviserName} ${conceptId === 'adviser.opinion' ? 'gave an opinion' : 'advised'}${
      recipient ? ` ${recipient}` : ''}${subject ? ` about ${subject}` : ''}`);
  }
  const substance = [value.disclosed_substance, value.disclosed_conclusion, value.methodology,
    value.instructions_or_limitations, value.purpose, value.disclaimer, value.limitation,
    value.qualification].map(exactText).filter(Boolean);
  const handled = new Set(['adviser', 'recipient', 'subject', 'disclosed_substance',
    'disclosed_conclusion', 'methodology', 'instructions_or_limitations', 'purpose', 'disclaimer',
    'limitation', 'qualification', 'qualifications', 'conditions', 'payment_conditions',
    'assumptions', 'substance_disclosure']);
  const retained = [...(account.summary || []), ...(account.qualifiers || [])]
    .filter(row => !DATE_FIELDS.has(row.field) && row.field !== 'relative_time'
      && !handled.has(row.field))
    .map(row => `${row.field.replaceAll('_', ' ')}: ${row.text}`);
  return output({ heading: account.heading, lead,
    bullets: [...substance.flatMap(splitSemicolons),
      ...(reportedOnly ? ['Substance not stated.'] : []), ...retained,
      ...addArrays(value, ['qualifications', 'conditions',
      'payment_conditions', 'assumptions'])], tags: analysisTags(conceptId, value), value });
}

function readableEndpoint(value) {
  const text = exactText(value);
  if (!text) return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::\d{2}(?:\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/.exec(text);
  if (!match) return text;
  const month = Object.keys(MONTHS).find(key => MONTHS[key] === Number(match[2]) - 1);
  if (!month) return text;
  const hour = Number(match[4]); const minute = match[5];
  if (hour > 23) return text;
  const clockHour = hour % 12 || 12; const period = hour < 12 ? 'a.m.' : 'p.m.';
  const zone = match[6] === 'Z' ? 'UTC' : `UTC${match[6]}`;
  return `${capitalise(month)} ${Number(match[3])}, ${match[1]}, ${clockHour}:${minute} ${period} ${zone}`;
}

function dateOnly(value) {
  const text = exactText(value);
  if (!text) return null;
  let year; let month; let day;
  let match = /^(\d{4})-(\d{2})-(\d{2})(?:\b|T)/.exec(text);
  if (match) { year = Number(match[1]); month = Number(match[2]) - 1; day = Number(match[3]); }
  else {
    match = /^([A-Za-z]+)\s+(\d{1,2}),\s+(\d{4})(?:\b|,)/.exec(text);
    if (!match || !Object.hasOwn(MONTHS, match[1].toLowerCase())) return null;
    year = Number(match[3]); month = MONTHS[match[1].toLowerCase()]; day = Number(match[2]);
  }
  const time = Date.UTC(year, month, day);
  const checked = new Date(time);
  return checked.getUTCFullYear() === year && checked.getUTCMonth() === month
    && checked.getUTCDate() === day ? time : null;
}

function exclusivity(value, conceptId) {
  const requester = exactText(value.requester) || exactText(value.proposer)
    || exactText(value.decision_maker); const counterparty = exactText(value.counterparty)
    || exactText(value.authorised_counterparty); const partiesText = people(exactTexts(value.parties));
  const verbs = { 'exclusivity.request': 'requested exclusivity from',
    'exclusivity.conditional_authorisation': 'conditionally authorised exclusivity for',
    'exclusivity.entered': 'entered into exclusivity with',
    'exclusivity.proposed_term_change': 'proposed an exclusivity change for',
    'exclusivity.extension': 'extended exclusivity with',
    'exclusivity.termination': 'ended exclusivity with' };
  const lead = requester ? sentence(`${requester} ${verbs[conceptId] || 'addressed exclusivity with'} ${counterparty || 'the counterparty'}`)
    : partiesText ? sentence(`${partiesText} ${conceptId === 'exclusivity.entered'
      ? 'entered into an exclusivity agreement' : 'addressed exclusivity'}`) : null;
  const endpoint = readableEndpoint(value.scheduled_end_at || value.proposed_scheduled_end_at
    || value.actual_end_at);
  const start = dateOnly(value.request_date); const end = dateOnly(value.scheduled_end_at);
  const days = start !== null && end !== null ? (end - start) / 86_400_000 : null;
  const derivedValues = Number.isSafeInteger(days) && days >= 0 ? [{ text: `${days} calendar days`,
    explanation: 'Calculated from the stated request date to the stated scheduled end date. This is not a contractual duration. The start time is unknown, and no legal day-count convention is applied.' }] : [];
  return output({ heading: conceptId === 'exclusivity.request' ? 'Exclusivity request' : 'Exclusivity',
    lead, bullets: [endpoint && `Scheduled end: ${endpoint}`,
      ...addArrays(value, ['conditions', 'qualifications'])].filter(Boolean),
    tags: ['Exclusivity'], value, derivedValues });
}

function meetingDateLabels(value) {
  const date = exactText(value);
  if (!date) return [];
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!iso) return [date];
  const year = Number(iso[1]); const month = Number(iso[2]) - 1; const day = Number(iso[3]);
  const monthName = Object.keys(MONTHS).find(name => MONTHS[name] === month);
  if (!monthName || day < 1 || day > 31) return [date];
  const label = `${capitalise(monthName)} ${day}`;
  return [`${label}, ${year}`, label, date];
}

function regexLiteral(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function meeting(value) {
  const label = exactText(value.meeting_label);
  const leading = /^(Later that day|Later|Shortly thereafter|Thereafter|Following [^,]+),\s+(.+)$/i
    .exec(label || '');
  let description = leading ? leading[2] : label;
  let inferredRelativeTime = leading ? leading[1] : null;
  const bareLater = !leading && /^(Later)\s+(.+)$/i.exec(description || '');
  if (bareLater) {
    inferredRelativeTime = bareLater[1];
    description = bareLater[2];
  }
  for (const dateLabel of meetingDateLabels(value.meeting_date)) {
    const later = new RegExp(`\\s+(later)\\s+on\\s+${regexLiteral(dateLabel)}$`, 'i').exec(description || '');
    if (later) {
      inferredRelativeTime ||= later[1];
      description = description.slice(0, later.index);
      break;
    }
  }
  for (const dateLabel of meetingDateLabels(value.meeting_date)) {
    const eventDate = new RegExp(`^(.*?\\bmeeting)\\s+on\\s+${regexLiteral(dateLabel)},?\\s*`, 'i');
    if (eventDate.test(description || '')) {
      description = description.replace(eventDate, '$1 ');
      break;
    }
  }
  description = description?.replace(/\s+,/g, ',').replace(/\s{2,}/g, ' ').trim() || null;
  const relativeTime = exactText(value.relative_time) || inferredRelativeTime;
  return output({ heading: /\bboard\b/i.test(label || '') ? 'Board meeting' : 'Meeting',
    lead: description ? sentence(capitalise(description)) : null,
    tags: ['Meeting'], value, relativeTime });
}

function fallback(conceptId, value) {
  const account = projectOrdinaryEventAccount(conceptId, value);
  const rows = [...(account.summary || []), ...(account.qualifiers || [])]
    .filter(row => !DATE_FIELDS.has(row.field) && row.field !== 'relative_time');
  return output({ heading: account.heading, lead: null,
    bullets: rows.map(row => `${row.field.replaceAll('_', ' ')}: ${row.text}`),
    tags: analysisTags(conceptId, value), value });
}

function projectReadingRecord(record) {
  const input = clonePlain(record);
  if (!input || typeof input !== 'object' || Array.isArray(input)
    || !exactText(input.concept_id) || !input.value || typeof input.value !== 'object'
    || Array.isArray(input.value)) invalid();
  const { concept_id: conceptId, value } = input;
  if (conceptId === 'bid.proposal') return bid(value);
  if (conceptId === 'process.signing') return signing(value);
  if (conceptId === 'process.material_event') return materialEvent(value);
  if (conceptId === 'governance.decision') return governance(value);
  if (conceptId === 'negotiation.event') return negotiation(value);
  if (conceptId === 'contact.event') return contact(value);
  if (conceptId === 'meeting.occurrence') return meeting(value);
  if (conceptId.startsWith('adviser.')) return adviser(value, conceptId);
  if (conceptId.startsWith('exclusivity.')) return exclusivity(value, conceptId);
  return fallback(conceptId, value);
}

module.exports = { projectReadingRecord };
