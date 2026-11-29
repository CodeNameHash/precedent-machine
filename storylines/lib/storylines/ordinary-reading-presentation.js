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

function compactParty(text, role) {
  return { text, role };
}

function compactToken(kind, text, role) {
  return { kind, text, ...(kind === 'PARTY' ? { role } : {}) };
}

function compactOutput({ value, heading, lead, parties, tokens, details = [], qualifications = [],
  extra = {} }) {
  const selectedParties = parties || participants(value)
    .map(text => compactParty(text, 'PARTICIPANT'));
  const selectedTokens = tokens || [heading && compactToken('CATEGORY', heading),
    lead && compactToken('DETAIL', lead)].filter(Boolean);
  const sections = [];
  if (selectedTokens.length > 0) sections.push({ kind: 'SUMMARY', tokens: selectedTokens });
  const represented = new Set(selectedTokens.map(token => token.text));
  const retainedDetails = unique(details.filter(item => item && !represented.has(item)));
  if (retainedDetails.length > 0) sections.push({ kind: 'DETAILS', items: retainedDetails });
  const retainedQualifications = unique(qualifications
    .filter(item => item && !represented.has(item)));
  if (retainedQualifications.length > 0) {
    sections.push({ kind: 'QUALIFICATIONS', items: retainedQualifications });
  }
  return { parties: selectedParties, sections, ...extra };
}

function output({ heading, lead = null, bullets = [], tags = [], value, derivedValues = [],
  relativeTime, compact }) {
  const retainedBullets = unique(bullets);
  return { heading, lead, bullets: unique(bullets), tags: unique(tags),
    relative_time: relativeTime === undefined ? exactText(value.relative_time) : relativeTime,
    derived_values: derivedValues,
    participants: participants(value), topic: exactText(value.subject),
    compact: compact || compactOutput({ value, heading, lead, details: retainedBullets }) };
}

function statedMoney(text) {
  const match = /\$([\d,]+(?:\.\d+)?)/.exec(text || '');
  return match ? match[1].replaceAll(',', '') : null;
}

function perShareTerm(text) {
  const match = /^(up to\s+|approximately\s+)?(\$[\d,]+(?:\.\d+)?)\s+per share\b/i
    .exec(text || '');
  if (!match) return null;
  const maximum = /^up to\s+/i.test(match[1] || '');
  const approximate = /^approximately\s+/i.test(match[1] || '');
  const prefix = maximum ? 'up to ' : approximate ? 'approximately ' : '';
  return { display: `${prefix}${match[2]} per share`, amount: statedMoney(match[2]),
    currency: 'USD', unit: 'PER_SHARE', maximum, approximate, basis: 'STATED' };
}

function aggregateTerm(text) {
  const match = /(approximately\s+)?(\$[\d,]+(?:\.\d+)?)\s+(billion|million)(?:\s+in (?:total|aggregate))?/i
    .exec(text || '');
  const approximate = Boolean(match?.[1]);
  return match ? { display: `${approximate ? 'approximately ' : ''}${match[2]} ${match[3].toLowerCase()} total`,
    amount: statedMoney(match[2]), currency: 'USD', scale: match[3].toUpperCase(), approximate,
    basis: 'STATED' }
    : null;
}

function paymentForm(text) {
  const mixed = /^an unspecified mix of (.+?) stock and cash$/i.exec(text || '');
  if (mixed) return `unspecified ${mixed[1]} stock/cash mix`;
  if (/^cash$/i.test(text || '')) return 'cash';
  if (/^stock$/i.test(text || '')) return 'stock';
  return text || null;
}

function proposalComponents(consideration) {
  const components = [];
  const upfront = /\bconsisting of\s+(?:\(i\)\s*)?(\$[\d,]+(?:\.\d+)?)\s+in\s+(an unspecified mix of [^,.;]+?|cash|stock)(?=\s*(?:,?\s*plus\b|$))/i
    .exec(consideration || '');
  if (upfront) {
    const form = paymentForm(upfront[2]);
    components.push({ kind: 'UPFRONT', display: `${upfront[1]} ${form}`,
      amount: statedMoney(upfront[1]), currency: 'USD', unit: 'PER_SHARE', maximum: false,
      contingent: false, basis: 'STATED' });
  }
  const cvr = /\b(?:CVR|contingent value right)\b[\s\S]*?\bright to receive\s+(up to\s+)?(\$[\d,]+(?:\.\d+)?)\s+in\s+(an unspecified mix of [^,.;]+?|cash|stock)(?=\s+(?:payable|upon|subject|by)|[.;]|$)/i
    .exec(consideration || '');
  if (cvr) {
    const form = paymentForm(cvr[3]); const maximum = Boolean(cvr[1]);
    components.push({ kind: 'CVR', display: `${maximum ? 'up to ' : ''}${cvr[2]} ${form} CVR`,
      amount: statedMoney(cvr[2]), currency: 'USD', unit: 'PER_SHARE', maximum,
      contingent: true, basis: 'STATED' });
  }
  return components;
}

function proposalDisplay(value, simple) {
  const consideration = exactText(value.consideration);
  const perShare = perShareTerm(exactText(value.per_share_consideration)
    || exactText(value.per_share_price) || simple?.[3] || consideration);
  const aggregate = aggregateTerm(exactText(value.aggregate_consideration)
    || exactText(value.aggregate_value) || (simple ? simple[1] : null));
  return { bidder: exactText(value.bidder), per_share: perShare, aggregate,
    stated_terms: consideration,
    components: proposalComponents(consideration) };
}

function bid(value) {
  const bidder = exactText(value.bidder); const target = exactText(value.target);
  const characterisation = exactText(value.source_binding_characterisation);
  const category = /\bnon[- ]binding\b/i.test(characterisation || '')
    ? 'Non-binding proposal' : 'Proposal';
  const perShare = exactText(value.per_share_consideration) || exactText(value.per_share_price);
  const aggregate = exactText(value.aggregate_consideration) || exactText(value.aggregate_value);
  const consideration = exactText(value.consideration);
  const simple = /^(\$[\d,.]+ (?:billion|million)) in (cash|stock), representing a price of (\$[\d,.]+ per share)(?: of .+)?$/i
    .exec(consideration || '');
  const simplePerShare = /^((?:up to\s+|approximately\s+)?\$[\d,.]+\s+per share)(?:\s+of\s+[^.]+?)?\s+in\s+(cash|stock)\.?$/i
    .exec(consideration || '');
  const proposal = proposalDisplay(value, simple);
  let concise = perShare ? `${perShare}${aggregate ? ` (${aggregate})` : ''}` : null;
  if (!concise && simple) concise = `${simple[3]} (${simple[1]} in total) in ${simple[2]}`;
  if (!concise && simplePerShare) concise = `${simplePerShare[1]} in ${simplePerShare[2].toLowerCase()}`;
  if (!concise && proposal.per_share) concise = proposal.per_share.display;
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
  const considerationBullets = consideration && !simple && !simplePerShare
    && consideration !== concise ? labelledParts('Consideration', consideration) : [];
  const bullets = [
    perShare && `Per-share consideration: ${perShare}`,
    aggregate && `Aggregate consideration: ${aggregate}`,
    ...considerationBullets,
    exactText(value.source_binding_characterisation)
      && `Source characterisation: ${value.source_binding_characterisation}`,
    ...addArrays(value, ['conditions', 'qualifications'])
  ].filter(Boolean);
  let compactPrice = proposal.per_share?.display || perShare;
  let compactPayment = null;
  let compactAggregate = aggregate ? `(${aggregate})` : null;
  if (simple) {
    compactPrice = simple[3];
    compactPayment = simple[2].toLowerCase();
    compactAggregate = `(${simple[1]} total)`;
  } else if (simplePerShare) {
    compactPrice = simplePerShare[1];
    compactPayment = simplePerShare[2].toLowerCase();
  } else if (compactPrice) {
    const payment = /^(.*?)\s+(in cash|in stock)$/i.exec(compactPrice);
    if (payment) {
      compactPrice = payment[1];
      compactPayment = payment[2].replace(/^in\s+/i, '').toLowerCase();
    }
  } else if (concise) compactPrice = concise;
  if (compactPayment) proposal.payment_form = compactPayment;
  const compactParties = unique([target, bidder].filter(Boolean)).map(text =>
    compactParty(text, text === target ? 'COMPANY' : 'BIDDER'));
  const componentTokens = proposal.components.length > 0
    ? [compactToken('TEXT', 'comprised of'), ...proposal.components.flatMap((component, index) => [
      index > 0 && compactToken('TEXT', 'plus'), compactToken('VALUE', component.display)
    ].filter(Boolean))] : [];
  const compactTokens = [compactToken('CATEGORY', category),
    bidder && compactToken('TEXT', 'from'),
    bidder && compactToken('PARTY', bidder, 'BIDDER'),
    compactPrice && compactToken('TEXT', 'at'),
    compactPrice && compactToken('VALUE', compactPrice),
    compactAggregate && compactToken('DETAIL', compactAggregate),
    compactPayment && compactToken('TEXT', 'in'),
    compactPayment && compactToken('VALUE', compactPayment),
    ...componentTokens].filter(Boolean);
  const compactQualifications = [characterisation && !/^non[- ]binding proposals?$/i.test(characterisation)
    ? characterisation : null,
    ...addArrays(value, ['conditions', 'qualifications'])].filter(Boolean);
  return output({ heading: category, lead, bullets, tags: ['Bid'], value,
    compact: compactOutput({ value, heading: category, lead, parties: compactParties,
      tokens: compactTokens,
      details: [perShare && perShare !== compactPrice
        && perShare !== [compactPrice, compactPayment].filter(Boolean).join(' ')
        && `Per-share consideration: ${perShare}`,
        aggregate && compactAggregate !== `(${aggregate})` && `Aggregate consideration: ${aggregate}`,
        ...considerationBullets].filter(Boolean),
      qualifications: compactQualifications, extra: { proposal,
        ...(proposal.components.length > 0 ? { details_only_in_panel: true } : {}) } }) });
}

function signing(value, companyName) {
  const named = exactTexts(value.parties); const namedText = people(named);
  const agreement = exactText(value.agreement_name);
  const joinder = agreement && /\bjoinder\b/i.test(agreement);
  const nda = !joinder && agreement && /\b(?:non[- ]disclosure|confidentiality) agreement\b/i.test(agreement);
  const disclosedOnePartyExecution = named.length === 1 && agreement
    && /^engagement letter with\s+/i.test(agreement)
    && agreement.toLowerCase().endsWith(named[0].toLowerCase());
  const lead = disclosedOnePartyExecution
    ? sentence(`Execution of the ${agreement} was disclosed`)
    : namedText || agreement
      ? sentence(`${namedText || 'The disclosed parties'} signed${agreement ? ` ${agreement}` : ''}`)
      : 'An agreement was signed.';
  let compact = null;
  if (nda) {
    const savedParties = unique(named);
    const exactCompany = exactText(companyName) && savedParties.includes(companyName)
      ? companyName : null;
    const ordered = exactCompany ? [exactCompany,
      ...savedParties.filter(name => name !== exactCompany)] : savedParties;
    const compactParties = ordered.map((text, index) => compactParty(text,
      exactCompany ? (index === 0 ? 'COMPANY' : 'COUNTERPARTY') : 'PARTICIPANT'));
    const tokens = [compactToken('CATEGORY', 'NDA Signed')];
    if (compactParties.length === 1) {
      tokens.push(compactToken('TEXT', 'with'), compactToken('PARTY',
        compactParties[0].text, compactParties[0].role));
    } else if (compactParties.length > 1) {
      tokens.push(compactToken('TEXT', 'between'));
      compactParties.forEach((party, index) => {
        if (index > 0) tokens.push(compactToken('TEXT',
          index === compactParties.length - 1 ? 'and' : ','));
        tokens.push(compactToken('PARTY', party.text, party.role));
      });
    }
    compact = compactOutput({ value, heading: 'NDA Signed', lead, parties: compactParties,
      tokens, qualifications: addArrays(value, ['conditions', 'qualifications']) });
  }
  return output({ heading: joinder ? 'Joinder signed' : nda ? 'NDA Signed' : 'Agreement signed', lead,
    bullets: addArrays(value, ['conditions', 'qualifications']),
    tags: [nda ? 'Confidentiality' : 'Agreement'], value, compact });
}

function confidentialityTerms(value) {
  const description = exactText(value.agreement_description)
    ?.replace(/[.!?]+$/, '') || 'The disclosed confidentiality agreement';
  const contained = typeof value.contained_standstill_provisions === 'boolean'
    ? value.contained_standstill_provisions : null;
  const lead = contained === null ? null : sentence(`${description} ${contained
    ? 'contained standstill provisions' : 'did not contain standstill provisions'}`);
  const heading = 'Confidentiality terms';
  return { ...output({ heading, lead, tags: ['Confidentiality'], value,
    compact: compactOutput({ value, heading, lead,
      tokens: [compactToken('CATEGORY', 'Standstill provisions'),
        lead && compactToken('DETAIL', lead)].filter(Boolean) }) }),
  topic: 'Standstill provisions' };
}

function bidChange(value) {
  const description = exactText(value.description);
  const changeType = exactText(value.change_type);
  const heading = 'Proposal change';
  const lead = description ? sentence(description) : null;
  const bullets = [changeType && `Change type: ${changeType}`].filter(Boolean);
  return output({ heading, lead, bullets, tags: ['Bid'], value,
    compact: compactOutput({ value, heading, lead, details: bullets }) });
}

function materialEvent(value, companyName) {
  const description = exactText(value.description);
  const diligence = /\b(?:was|were|has been|had been) granted access\b/i
    .test(description || '');
  const heading = diligence ? 'Diligence Access Granted' : 'Material event';
  const subject = exactText(value.subject);
  const access = /^(.+?) was granted access to (.+?)\.?$/i.exec(description || '');
  const ipo = /^(.+?) completed (?:its|the) initial public offering, issuing and selling ([\d,]+) shares of common stock at a public offering price of (\$[\d,.]+ per share)\.?$/i
    .exec(description || '');
  const comparison = /^The Board reviewed (.+?) against (.+), and (potential regulatory concerns .+)\.$/i
    .exec(description || '');
  let compact = null;
  if (access) {
    const grantee = access[1];
    const role = companyName && grantee === companyName ? 'COMPANY' : 'COUNTERPARTY';
    const compactParties = participants(value).map(text => compactParty(text,
      text === companyName ? 'COMPANY' : text === grantee ? role : 'PARTICIPANT'));
    compact = compactOutput({ value, heading, lead: sentence(description), parties: compactParties,
      tokens: [compactToken('PARTY', grantee, role),
        compactToken('CATEGORY', `Granted access to ${access[2]}`)],
      qualifications: addArrays(value, ['conditions', 'qualifications']) });
  } else if (ipo) {
    const issuer = ipo[1];
    const role = companyName && issuer === companyName ? 'COMPANY' : 'PARTICIPANT';
    const category = subject || 'Initial public offering';
    compact = compactOutput({ value, heading: category, lead: sentence(description),
      parties: [compactParty(issuer, role)], tokens: [compactToken('CATEGORY', category),
        compactToken('TEXT', 'at'),
        compactToken('VALUE', ipo[3])],
      details: [`Issued and sold ${ipo[2]} shares of common stock.`],
      qualifications: addArrays(value, ['conditions', 'qualifications']),
      extra: { details_only_in_panel: true } });
  } else if (comparison) {
    compact = compactOutput({ value, heading: 'Board comparison', lead: sentence(description),
      tokens: [compactToken('CATEGORY', 'Board comparison')],
      qualifications: addArrays(value, ['conditions', 'qualifications']),
      extra: { comparison: { subject: comparison[1], points: [comparison[2], comparison[3]] },
        details_only_in_panel: true } });
  }
  const compactTokens = [subject && compactToken('CATEGORY', subject),
    description && compactToken('DETAIL', sentence(description))].filter(Boolean);
  return output({ heading,
    lead: description ? sentence(description) : null,
    bullets: addArrays(value, ['conditions', 'qualifications']),
    tags: [diligence ? 'Diligence' : 'Process'], value,
    compact: compact || compactOutput({ value, heading, lead: description ? sentence(description) : null,
      tokens: compactTokens,
      qualifications: addArrays(value, ['conditions', 'qualifications']) }) });
}

function normaliseConditionText(text) {
  return String(text || '').toLowerCase().replace(/[^a-z0-9$]+/g, ' ').trim();
}

function conditionalMarkerCount(text) {
  return (String(text || '').match(/\b(?:provided that|subject to|only if|unless|if)\b/gi) || []).length;
}

function conditionCovered(condition, action, subject) {
  const conditionText = normaliseConditionText(condition);
  const actionText = normaliseConditionText(action);
  if (conditionText && normaliseConditionText(`${action || ''} ${subject || ''}`)
    .includes(conditionText)) return true;
  if (conditionalMarkerCount(condition) !== 1 || conditionalMarkerCount(action) !== 1) return false;
  const inverted = /^\s*Unless\s+([^,]+),\s+(.+?)[.!?]?\s*$/i.exec(condition || '');
  if (!inverted) return false;
  const premise = normaliseConditionText(inverted[1]);
  const consequence = normaliseConditionText(inverted[2]);
  const premises = [premise];
  const namedProposal = /^(the .+ proposal)( .+)$/.exec(premise);
  if (namedProposal && normaliseConditionText(subject).includes(namedProposal[1])) {
    premises.push(`the proposal${namedProposal[2]}`);
  }
  return premises.some(candidate => actionText.includes(`${consequence} unless ${candidate}`));
}

function governance(value) {
  const body = exactText(value.decision_body); const action = exactText(value.decision_action);
  const subject = exactText(value.subject);
  const stripped = /^(?:determined\s+to|determined\s+that|noted\s+that)\s+(.+)$/i.exec(action || '');
  const direct = stripped ? capitalise(stripped[1])
    : action ? `${body ? `${capitalise(body)} ` : ''}${body ? lowerFirst(action) : action}` : null;
  const lead = sentence(direct);
  const conditions = addArrays(value, ['conditions', 'qualifications'])
    .filter(condition => !conditionCovered(condition, action, subject));
  return output({ heading: 'Governance action', lead,
    bullets: conditions, tags: nestedTags('Governance', value), value,
    compact: compactOutput({ value, heading: 'Governance action', lead,
      qualifications: conditions }) });
}

function negotiation(value) {
  const owner = exactText(value.position_owner); const position = exactText(value.disclosed_position);
  const conditions = addArrays(value, ['conditions', 'qualifications']);
  if (/^(?:The )?(?:(?:[A-Z][A-Za-z0-9’'&-]*|\d{1,4})[ ,]+){0,12}(?:[Pp]roposal|[Bb]id|[Oo]ffer) (?:did|does) not address\b/
    .test(position || '')) {
    return output({ heading: 'Proposal disclosure', lead: sentence(position),
      bullets: conditions, tags: ['Proposal disclosure'], value });
  }
  const requiredBid = text => /\b(?:proposal|bid|offer)\b[^.]*\b(?:required|requirement|only if|unless|before)\b/i
    .test(text) || /\b(?:required|requirement|only if|unless)\b[^.]*\b(?:proposal|bid|offer)\b/i.test(text);
  const bidCondition = conditions.some(requiredBid) || requiredBid(position || '');
  const decline = /^(.+?) did not intend to submit a revised proposal at that time\.$/i.exec(position || '');
  const otherActor = exactTexts(value.actors).find(actor => !owner
    || !actor.toLowerCase().includes(owner.toLowerCase()));
  const informed = decline && owner && decline[1].toLowerCase() === owner.toLowerCase() && otherActor
    ? `${owner} informed ${otherActor.replace(/^representatives?\s+(?:from|of)\s+/i, '')} that it did not intend to submit a revised proposal at that time.`
    : null;
  const ownerAction = position && owner && !position.toLowerCase().startsWith(owner.toLowerCase())
    && /^(?:Sought|Requested|Proposed|Indicated|Explained|Stated|Required|Rejected|Accepted|Offered|Agreed|Declined|Noted|Informed|Communicated)\b/.test(position)
      ? `${capitalise(owner)} ${lowerFirst(position)}` : position;
  const attributedPosition = position && owner
    && !position.toLowerCase().startsWith(owner.toLowerCase()) && ownerAction === position
    && /^(?:Willingness|Unwillingness|Intent(?:ion)?|Preference|Position|Request|Proposal|Expectation|Requirement|No (?:commitment|intention|willingness|agreement))\b/i.test(position)
    ? `The disclosure attributes this position to ${owner}: ${position}` : ownerAction;
  const subject = exactText(value.subject);
  const actorText = people(exactTexts(value.actors));
  const event = actorText ? sentence(`${capitalise(actorText)} held negotiations${subject
    ? ` regarding ${subject.replace(/[.!?]+$/, '')}` : ''}`) : null;
  const natural = [event, attributedPosition && sentence(attributedPosition)]
    .filter(Boolean).join(' ') || null;
  return output({ heading: bidCondition ? 'Bid condition' : 'Negotiation',
    lead: informed || (bidCondition ? attributedPosition && sentence(attributedPosition) : natural),
    bullets: conditions, tags: [bidCondition ? 'Bid condition' : 'Negotiation'], value });
}

function reportedPremiumDisplay(value, amount) {
  const sentence = exactText(value.reported_result_text);
  if (!sentence) return null;
  const clause = Object.hasOwn(value, 'reported_result_clause') ? exactText(value.reported_result_clause) : sentence;
  if (clause !== sentence) return null;
  const token = /^(?:(?:The price (?:represented|represents|was|is)|This (?:represented|represents|was|is))\s+)?(?:a\s+)?(?:(approximately|about|roughly|nearly|at least|at most|more than|less than|up to)\s+)?([0-9]+(?:\.[0-9]+)?)\s*(?:%|percent|per cent)\s+premium\.?$/i.exec(sentence);
  if (!token || typeof amount !== 'string' || !/^[0-9]+(?:\.[0-9]+)?$/.test(amount)
    || !Number.isFinite(Number(amount)) || Number(token[2]) !== Number(amount)) return null;
  return `${token[1] ? `${token[1].toLowerCase()} ` : ''}${amount}%`;
}

function considerationCalculation(value) {
  if (value.result_origin !== 'SOURCE_REPORTED') {
    return fallback('process.consideration_calculation', value);
  }
  const kind = exactText(value.calculation_kind);
  const amount = exactText(value.result_amount);
  const unit = exactText(value.result_unit);
  const basis = exactText(value.result_basis);
  const currency = exactText(value.result_currency);
  const subject = exactText(value.subject);
  const formula = exactText(value.formula);
  const conditions = addArrays(value, ['conditions', 'qualifications']);
  const reportedPercent = kind === 'PREMIUM' && unit === 'PERCENT' && Object.hasOwn(value, 'reported_result_text');
  const reportedDisplay = reportedPercent ? reportedPremiumDisplay(value, amount) : null;
  if (reportedPercent && !reportedDisplay) {
    const reported = exactText(value.reported_result_text);
    return reported ? output({heading:'Reported premium',lead:reported,value,tags:[],bullets:conditions})
      : fallback('process.consideration_calculation', value);
  }
  const maximum = /^(?:maximum|up to)\b/i.test(subject || '');
  const approximate = /^(?:reported\s+)?(?:approximate|approximately)\b/i.test(subject || '');
  const modifier = [maximum && 'up to', approximate && 'approximately'].filter(Boolean).join(' ');
  if (!reportedPercent && !modifier && /\b(?:maximum|up to|approximate|approximately)\b/i.test(
    [subject, formula].filter(Boolean).join(' '))) {
    return fallback('process.consideration_calculation', value);
  }
  let heading = null;
  let display = null;
  let lead = null;
  if (kind === 'PREMIUM' && amount && unit === 'PERCENT' && subject) {
    heading = 'Premium'; display = reportedDisplay || `${modifier ? `${modifier} ` : ''}${amount}%`;
    lead = `${capitalise(display)} premium.`;
  } else if (['PRICE', 'CONSIDERATION'].includes(kind) && amount && unit === 'MONEY') {
    const money = currency === 'USD' ? `$${amount}` : `${amount}${currency ? ` ${currency}` : ''}`;
    const qualifiedMoney = `${modifier ? `${modifier} ` : ''}${money}`;
    display = basis === 'PER_SHARE' ? `${qualifiedMoney} per share`
      : basis === 'AGGREGATE' ? `${qualifiedMoney} total` : qualifiedMoney;
    heading = kind === 'PRICE' ? 'Price' : 'Consideration'; lead = `${capitalise(display)}.`;
  }
  if (!display) return fallback('process.consideration_calculation', value);
  return output({ heading, lead, value, tags: ['Bid'], bullets: conditions,
    compact: compactOutput({ value, heading, lead,
      tokens: [compactToken('CATEGORY', heading), compactToken('VALUE', display),
        kind === 'PREMIUM' && compactToken('DETAIL', subject)].filter(Boolean),
      details: [subject].filter(Boolean), qualifications: conditions, extra: {
        calculation: { kind, display, subject, conditions }
      } }) });
}

function contact(value) {
  const form = exactText(value.contact_form); const presenter = exactText(value.presenter);
  const recipient = exactText(value.recipient); const subject = exactText(value.subject);
  const named = exactTexts(value.actors);
  const encouragement = /^Encouraging\s+(.+?),?\s+to\s+(.+)$/i.exec(subject || '');
  const encouraged = encouragement && named.filter(actor => actor.toLowerCase()
    === encouragement[1].replace(/,$/, '').toLowerCase());
  const encouraging = encouraged?.length === 1 ? named.filter(actor => actor !== encouraged[0]) : [];
  let lead = null;
  const management = named.find(actor => /\bmanagement\b/i.test(actor));
  const representedCounterparty = named.find(actor => actor !== management
    && /\brepresentatives?\s+(?:from|of)\b/i.test(actor));
  const counterparty = /^representatives?\s+(?:from|of)\s+(.+)$/i
    .exec(representedCounterparty || '')?.[1] || null;
  if (presenter && recipient) lead = sentence(`${presenter} presented${subject ? ` ${subject}` : ''} to ${recipient}`);
  else if (/management presentation/i.test(form || '') && management && representedCounterparty) {
    lead = sentence(`${capitalise(management)} presented${subject ? ` ${subject}` : ''} to ${representedCounterparty}`);
  } else if (encouraging.length > 0) {
    lead = sentence(`${capitalise(people(encouraging))} encouraged ${encouraged[0]} to ${encouragement[2]}`);
  } else if (named.length > 0) {
    lead = sentence(`${people(named)} participated${subject ? ` regarding ${subject}` : ''}`);
  }
  const compact = /management presentation/i.test(form || '') && management && counterparty
    ? compactOutput({ value, heading: form, lead,
      parties: [compactParty(counterparty, 'COUNTERPARTY')],
      tokens: [compactToken('PARTY', counterparty, 'COUNTERPARTY'),
        compactToken('TEXT', 'receives'), compactToken('CATEGORY', 'Management Presentation')],
      details: [subject].filter(Boolean),
      qualifications: addArrays(value, ['conditions', 'qualifications']),
      extra: { details_only_in_panel: true } }) : null;
  return output({ heading: form || 'Contact', lead,
    bullets: addArrays(value, ['conditions', 'qualifications']), tags: ['Contact'], value, compact });
}

function adviser(value, conceptId) {
  const account = projectOrdinaryEventAccount(conceptId, value);
  const adviserName = exactText(value.adviser); const recipient = exactText(value.recipient);
  const speakers = conceptId === 'adviser.advice' && value.attribution_mode === 'JOINT_ATTRIBUTION'
    && adviserName ? unique([adviserName, ...exactTexts(value.joint_attributors)]) : [];
  const joint = speakers.length > 1;
  const attribution = joint ? people(speakers) : adviserName;
  const finish = result => {
    if (!joint) return result;
    result.participants = unique([...speakers, ...result.participants]);
    result.compact.parties = [...speakers.map(text => compactParty(text, text === adviserName ? 'ADVISER' : 'PARTICIPANT')),
      ...result.compact.parties.filter(row => !speakers.includes(row.text))];
    return result;
  };
  const reportedOnly = conceptId === 'adviser.advice'
    && value.substance_disclosure === 'ADVICE_REPORTED_ONLY';
  const notDelivered = conceptId === 'adviser.opinion'
    && value.delivery_state === 'EXPRESSLY_NOT_DELIVERED';
  const subject = exactText(value.subject);
  const disclosedRole = exactText(value.disclosed_role);
  if (conceptId === 'adviser.engagement' && !exactText(value.engagement_date) && disclosedRole) {
    const heading = 'Disclosed adviser role';
    const lead = sentence(`${adviserName || 'The adviser'} was identified as ${disclosedRole}`);
    const qualification = 'No engagement date is recorded.';
    const client = exactText(value.client);
    const conditions = addArrays(value, ['conditions', 'qualifications']);
    const parties = adviserName ? [compactParty(adviserName, 'ADVISER')] : [];
    return output({ heading, lead,
      bullets: [client && `Client: ${client}`, qualification, ...conditions].filter(Boolean),
      tags: analysisTags(conceptId, value), value,
      compact: compactOutput({ value, heading, lead, parties,
        tokens: [adviserName && compactToken('PARTY', adviserName, 'ADVISER'),
          compactToken('TEXT', 'identified as'), compactToken('DETAIL', disclosedRole)]
          .filter(Boolean),
        details: [client && `Client: ${client}`].filter(Boolean),
        qualifications: [qualification, ...conditions] }) });
  }
  const scopeOnly = reportedOnly && !exactText(value.advice_date)
    && value.meeting_reference == null
    && /^advice and analyses in respect of\b/i.test(subject || '');
  if (scopeOnly) {
    const heading = 'Disclosed adviser scope';
    const scope = lowerFirst(subject);
    const lead = sentence(`${attribution || 'The adviser'} had a disclosed scope covering ${scope}`);
    const qualification = 'No separate advice date is recorded.';
    const conditions = addArrays(value, ['qualifications', 'conditions',
      'payment_conditions', 'assumptions']);
    const parties = adviserName ? [compactParty(adviserName, 'ADVISER')] : [];
    return finish(output({ heading, lead,
      bullets: [qualification, 'No further substance of the advice is stated.', ...conditions],
      tags: analysisTags(conceptId, value), value,
      compact: compactOutput({ value, heading, lead, parties,
        tokens: [adviserName && compactToken('PARTY', attribution, joint ? 'PARTICIPANT' : 'ADVISER'),
          compactToken('TEXT', 'had a disclosed scope covering'), compactToken('DETAIL', scope)]
          .filter(Boolean), qualifications: [qualification, ...conditions],
        extra: { disclosure_kind: 'ADVISER_SCOPE' } }) }));
  }
  let lead = null;
  if (conceptId === 'adviser.fee') {
    const amount = exactText(value.amount);
    const currency = exactText(value.currency);
    const numeric = /^\d+(?:\.\d+)?$/.test(amount || '');
    const [whole, fraction] = (amount || '').split('.');
    const shownAmount = numeric ? whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',')
      + (fraction === undefined ? '' : `.${fraction}`) : amount;
    const money = numeric && currency ? `${currency === 'USD' ? '$' : `${currency} `}${shownAmount}`
      : shownAmount;
    const basis = { AGGREGATE: ' total', PER_SHARE: ' per share' }[value.amount_basis] || '';
    const timing = { UPFRONT: 'Upfront payment.', CONTINGENT: 'Contingent payment.',
      MIXED: 'Mixed payment timing.' }[value.payment_timing];
    lead = [money ? sentence(`Disclosed fee: ${money}${basis}`) : 'Fee amount not stated.',
      timing].filter(Boolean).join(' ');
  } else if (conceptId === 'adviser.engagement' && exactText(value.engagement_date)) {
    const client = exactText(value.client);
    lead = sentence(`${adviserName || 'An adviser'}: disclosed role${client ? ` for ${client}` : ''}`);
    if (disclosedRole) lead += ` ${sentence(`Role: ${disclosedRole}`)}`;
  } else if (reportedOnly) lead = sentence(`Advice was reported${adviserName ? ` ${joint ? 'jointly ' : ''}from ${attribution}` : ''}${
    recipient ? ` to ${recipient}` : ''}${subject ? ` about ${subject}` : ''}`);
  else if (notDelivered) lead = sentence(`${adviserName || 'The adviser'} did not deliver an opinion${
    recipient ? ` to ${recipient}` : ''}`);
  else if (['adviser.advice', 'adviser.opinion'].includes(conceptId) && adviserName) {
    lead = sentence(`${attribution} ${conceptId === 'adviser.opinion' ? 'gave an opinion' : `${joint ? 'jointly ' : ''}advised`}${
      recipient ? `${conceptId === 'adviser.opinion' ? ' to' : ''} ${recipient}` : ''}${subject ? ` about ${subject}` : ''}`);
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
  const primarySubstance = exactText(value.disclosed_substance);
  const adviserInSubstance = primarySubstance && adviserName
    && primarySubstance.toLowerCase().includes(adviserName.toLowerCase());
  const compact = primarySubstance ? compactOutput({ value, heading: account.heading, lead,
    parties: adviserName && !adviserInSubstance ? [compactParty(adviserName, 'ADVISER')] : [],
    tokens: [adviserName && !adviserInSubstance
      && compactToken('PARTY', attribution, joint ? 'PARTICIPANT' : 'ADVISER'), compactToken('DETAIL', primarySubstance)]
      .filter(Boolean),
    details: [...substance.filter(item => item !== primarySubstance), ...retained,
      ...(joint && adviserInSubstance ? [`Joint attribution: ${attribution}.`] : [])],
    qualifications: addArrays(value, ['qualifications', 'conditions',
      'payment_conditions', 'assumptions']) }) : null;
  return finish(output({ heading: conceptId === 'adviser.engagement' ? 'Disclosed adviser role' : account.heading, lead,
    bullets: [...substance.flatMap(splitSemicolons),
      ...(reportedOnly ? ['Substance not stated.'] : []), ...retained,
      ...addArrays(value, ['qualifications', 'conditions',
      'payment_conditions', 'assumptions'])], tags: analysisTags(conceptId, value), value, compact }));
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
  const compactParties = [];
  const compactTokens = [];
  const primaryRole = conceptId === 'exclusivity.conditional_authorisation'
    ? 'DECISION_MAKER' : conceptId === 'exclusivity.request' ? 'REQUESTER' : 'PROPOSER';
  if (requester) {
    const primary = requester.replace(/^the\s+(?=Board\b)/i, '');
    compactParties.push(compactParty(primary, primaryRole));
    compactTokens.push(compactToken('PARTY', primary, primaryRole));
    const compactVerbs = { 'exclusivity.request': ['requested', 'from'],
      'exclusivity.conditional_authorisation': ['conditionally authorised', 'for'],
      'exclusivity.proposed_term_change': ['proposed a change to', 'for'] };
    const [verb, connector] = compactVerbs[conceptId] || ['addressed', 'with'];
    compactTokens.push(compactToken('TEXT', verb), compactToken('CATEGORY', 'exclusivity'));
    if (counterparty) {
      compactTokens.push(compactToken('TEXT', connector));
      compactParties.push(compactParty(counterparty, 'COUNTERPARTY'));
      compactTokens.push(compactToken('PARTY', counterparty, 'COUNTERPARTY'));
    }
  } else {
    const named = exactTexts(value.parties);
    const actions = { 'exclusivity.entered': 'entered into',
      'exclusivity.extension': 'extended', 'exclusivity.termination': 'ended' };
    named.forEach((party, index) => {
      const role = index === 0 ? 'PARTICIPANT' : 'COUNTERPARTY';
      compactParties.push(compactParty(party, role));
      if (index === 0) {
        compactTokens.push(compactToken('PARTY', party, role),
          compactToken('TEXT', actions[conceptId] || 'addressed'),
          compactToken('CATEGORY', 'exclusivity'));
        return;
      }
      if (index === 1) compactTokens.push(compactToken('TEXT', 'with'));
      else compactTokens.push(compactToken('TEXT', index === named.length - 1 ? 'and' : ','));
      compactTokens.push(compactToken('PARTY', party, role));
    });
  }
  return output({ heading: conceptId === 'exclusivity.request' ? 'Exclusivity request' : 'Exclusivity',
    lead, bullets: [endpoint && `Scheduled end: ${endpoint}`,
      ...addArrays(value, ['conditions', 'qualifications'])].filter(Boolean),
    tags: ['Exclusivity'], value, derivedValues,
    compact: compactOutput({ value, heading: 'Exclusivity', lead, parties: compactParties,
      tokens: compactTokens, details: [endpoint && `Scheduled end: ${endpoint}`].filter(Boolean),
      qualifications: addArrays(value, ['conditions', 'qualifications']) }) });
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
  const heading = /\bboard\b/i.test(label || '') ? 'Board meeting' : 'Meeting';
  const lead = description ? sentence(capitalise(description)) : null;
  const subject = exactText(value.subject);
  const substance = exactText(value.substance) || exactText(value.disclosed_substance)
    || exactText(value.description);
  return output({ heading, lead, tags: ['Meeting'], value, relativeTime,
    compact: compactOutput({ value, heading, lead,
      extra: { subject, substance } }) });
}

function meetingAttendance(value) {
  const legacy = fallback('meeting.attendance', value);
  const name = exactText(value.attendee_name);
  const role = exactText(value.attendee_role);
  const parties = name ? [compactParty(name, 'ATTENDEE')] : [];
  const tokens = [compactToken('CATEGORY', 'Meeting attendance'),
    name && compactToken('PARTY', name, 'ATTENDEE'),
    role && compactToken('DETAIL', role)].filter(Boolean);
  return { ...legacy, compact: compactOutput({ value, heading: legacy.heading,
    lead: legacy.lead, parties, tokens, details: legacy.bullets,
    extra: { attendance: name ? [{ name, role }] : [] } }) };
}

function fallback(conceptId, value) {
  const account = projectOrdinaryEventAccount(conceptId, value);
  const rows = [...(account.summary || []), ...(account.qualifiers || [])]
    .filter(row => !DATE_FIELDS.has(row.field) && row.field !== 'relative_time');
  return output({ heading: account.heading, lead: null,
    bullets: rows.map(row => `${row.field.replaceAll('_', ' ')}: ${row.text}`),
    tags: analysisTags(conceptId, value), value });
}

function projectReadingRecord(record, options) {
  const input = clonePlain(record);
  const settings = options === undefined || (Number.isSafeInteger(options) && options >= 0)
    ? {} : clonePlain(options);
  if (!input || typeof input !== 'object' || Array.isArray(input)
    || !exactText(input.concept_id) || !input.value || typeof input.value !== 'object'
    || Array.isArray(input.value) || !settings || typeof settings !== 'object'
    || Array.isArray(settings) || Object.keys(settings).some(key => key !== 'companyName')
    || (settings.companyName != null && !exactText(settings.companyName))) invalid();
  const { concept_id: conceptId, value } = input;
  if (conceptId === 'bid.proposal') return bid(value);
  if (conceptId === 'bid.change') return bidChange(value);
  if (conceptId === 'process.signing') return signing(value, settings.companyName);
  if (conceptId === 'confidentiality.standstill_terms') return confidentialityTerms(value);
  if (conceptId === 'process.material_event') return materialEvent(value, settings.companyName);
  if (conceptId === 'governance.decision') return governance(value);
  if (conceptId === 'negotiation.event') return negotiation(value);
  if (conceptId === 'process.consideration_calculation') return considerationCalculation(value);
  if (conceptId === 'contact.event') return contact(value);
  if (conceptId === 'meeting.occurrence') return meeting(value);
  if (conceptId === 'meeting.attendance') return meetingAttendance(value);
  if (conceptId.startsWith('adviser.')) return adviser(value, conceptId);
  if (conceptId.startsWith('exclusivity.')) return exclusivity(value, conceptId);
  return fallback(conceptId, value);
}

module.exports = { projectReadingRecord };
