'use strict';

const DEFINITIONS = Object.freeze({
  'bid.proposal': ['Proposal', ['proposal_date', 'bidder', 'target', 'consideration', 'proposal_label']],
  'bid.change': ['Proposal change', ['change_date', 'change_type', 'description']],
  'bid.collective_offer_label': ['Offer label', ['label']],
  'meeting.occurrence': ['Meeting', ['meeting_date', 'meeting_label']],
  'meeting.attendance': ['Attendance', ['attendee_name', 'attendee_role']],
  'contact.event': ['Contact', ['contact_date', 'relative_time', 'actors', 'contact_form', 'subject']],
  'negotiation.event': ['Negotiation record', ['negotiation_date', 'relative_time', 'actors',
    'position_owner', 'subject', 'disclosed_position']],
  'governance.decision': ['Governance decision', ['decision_date', 'relative_time', 'decision_body',
    'decision_action', 'subject']],
  'process.material_event': ['Material event', ['event_date', 'relative_time', 'actors', 'subject',
    'description']],
  'process.deal_jump': ['Deal-path change', ['jump_date', 'relative_time', 'actor', 'from_subject',
    'to_subject', 'disclosed_reason']],
  'process.important_event': ['Important process event', ['event_date', 'relative_time', 'actors',
    'subject', 'description', 'importance_reason']],
  'process.signing': ['Signing', ['signing_date', 'relative_time', 'parties', 'agreement_name']],
  'exclusivity.request': ['Exclusivity request', ['request_date', 'requester', 'counterparty',
    'scheduled_end_at']],
  'exclusivity.conditional_authorisation': ['Conditional exclusivity authorisation',
    ['authorisation_date', 'decision_maker', 'authorised_counterparty', 'scheduled_end_at']],
  'exclusivity.entered': ['Exclusivity agreement', ['entered_date', 'parties', 'scheduled_end_at']],
  'exclusivity.proposed_term_change': ['Proposed exclusivity change', ['proposal_date', 'proposer',
    'change_type', 'proposed_scheduled_end_at']],
  'exclusivity.extension': ['Exclusivity extension', ['extension_date', 'parties',
    'prior_scheduled_end_at', 'scheduled_end_at']],
  'exclusivity.termination': ['Exclusivity termination', ['termination_date', 'parties',
    'prior_scheduled_end_at', 'actual_end_at']],
  'adviser.advice': ['Adviser report', ['advice_date', 'relative_time', 'adviser', 'recipient',
    'subject', 'disclosed_substance']],
  'adviser.opinion': ['Adviser opinion', ['opinion_date', 'relative_time', 'adviser', 'recipient',
    'subject', 'disclosed_conclusion', 'written_opinion_date']],
  'adviser.engagement': ['Adviser engagement', ['engagement_date', 'adviser', 'client',
    'disclosed_role']],
  'adviser.fee': ['Adviser fee', ['adviser', 'client', 'amount', 'currency', 'amount_basis',
    'formula', 'payment_timing']],
  'adviser.expense_reimbursement': ['Expense reimbursement', ['obligor', 'beneficiary', 'adviser',
    'client', 'agreed_scope', 'obligation']],
  'adviser.indemnification': ['Indemnification', ['obligor', 'beneficiaries', 'adviser', 'client',
    'agreed_scope', 'obligation']],
  'adviser.analysis_comparability': ['Analysis qualification', ['adviser', 'comparison_subjects',
    'qualification']],
  'adviser.analysis_forecast_limitation': ['Forecast limitation', ['adviser', 'qualification']],
  'adviser.analysis_instructions': ['Analysis instructions', ['adviser', 'client',
    'instructions_or_limitations']],
  'adviser.analysis_purpose': ['Analysis purpose', ['adviser', 'recipient', 'purpose']],
  'adviser.analysis_responsibility_disclaimer': ['Responsibility disclaimer', ['persons',
    'disclaimer', 'stated_reason']],
  'adviser.analysis_summary_qualification': ['Analysis summary qualification', ['adviser', 'subject',
    'qualification', 'referenced_document']],
  'adviser.analysis_valuation_limitation': ['Valuation limitation', ['adviser', 'qualification']],
  'adviser.consideration_recommendation_limitation': ['Consideration recommendation limitation',
    ['adviser', 'recipients', 'limitation']],
  'adviser.disclosure_methodology': ['Disclosure methodology', ['adviser', 'scope', 'subject',
    'information_source']],
  'adviser.opinion_methodology': ['Opinion methodology', ['adviser', 'subject', 'methodology']],
  'adviser.opinion_reliance': ['Opinion reliance', ['adviser', 'decision_body', 'disclosed_weight',
    'analysis_limitation']],
  'process.consideration_calculation': ['Consideration calculation', ['calculation_kind', 'subject',
    'result_amount', 'result_currency', 'result_unit', 'result_basis', 'formula']],
  'process.disclosed_interest': ['Disclosed interest', ['disclosure_date', 'interested_person',
    'interest_description', 'process_relevance']],
  'entity.alias': ['Entity name', ['entity_name', 'alias']],
  'entity.category_definition': ['Defined term', ['term', 'definition']],
  'confidentiality.standstill_provision': ['Standstill disclosure', ['company', 'counterparties',
    'agreement_type', 'standstill_provisions_present']],
  'investment.category_definition': ['Investment category', ['term', 'includes_associated_commitments',
    'financing_qualification']],
  'investment.fiduciary_responsibility': ['Fiduciary responsibility', ['investment_managers',
    'beneficiaries', 'disclosed_responsibility', 'decision_scope']],
  'investment.fund_activity_scope': ['Fund activity scope', ['funds', 'disclosed_possible_activities']],
  'projection.assumptions': ['Projection assumptions', ['projection_label', 'preparer', 'estimate_basis',
    'operating_basis', 'summary_is_comprehensive']],
  'projection.forecasting_practice': ['Forecasting practice', ['entity', 'practice',
    'has_marketed_products']],
  'projection.methodology': ['Projection methodology', ['projection_label', 'subject', 'basis']],
  'projection.non_disclosure': ['Projection non-disclosure', ['projection_label', 'excluded_recipient',
    'provided']],
  'projection.version_count': ['Projection version count', ['disclosure_date', 'preparer',
    'version_count', 'count_basis']]
});

const QUALIFIER_FIELDS = Object.freeze(['conditions', 'qualification', 'qualifications', 'source_characterisation',
  'source_binding_characterisation', 'substance_disclosure', 'delivery_state', 'opinion_form',
  'result_origin', 'source_caution', 'exception', 'payment_conditions', 'conversion_formula',
  'analysis_limitation', 'financing_qualification', 'disclosed_reasons', 'assumptions']);
const DATE_FIELDS = new Set(['proposal_date', 'change_date', 'meeting_date', 'contact_date',
  'negotiation_date', 'decision_date', 'event_date', 'signing_date', 'request_date',
  'authorisation_date', 'entered_date', 'extension_date', 'termination_date', 'jump_date', 'approach_date',
  'advice_date', 'opinion_date',
  'engagement_date', 'disclosure_date']);
const ENUM_VALUES = Object.freeze({
  change_type: new Set(['INCREASE', 'DECREASE', 'SAME_CONSIDERATION', 'SHORTEN', 'EXTEND', 'OTHER']),
  amount_basis: new Set(['PER_SHARE', 'AGGREGATE']),
  payment_timing: new Set(['UPFRONT', 'CONTINGENT', 'MIXED']),
  substance_disclosure: new Set(['ADVICE_REPORTED_ONLY', 'SUBSTANCE_STATED']),
  delivery_state: new Set(['EXPRESSLY_DELIVERED', 'EXPRESSLY_NOT_DELIVERED']),
  opinion_form: new Set(['ORAL', 'WRITTEN', 'ORAL_CONFIRMED_IN_WRITING']),
  calculation_kind: new Set(['PRICE', 'CONSIDERATION', 'PREMIUM']),
  result_unit: new Set(['MONEY', 'PERCENT']),
  result_basis: new Set(['PER_SHARE', 'AGGREGATE']),
  result_origin: new Set(['SOURCE_REPORTED'])
});

function scalarText(field, value) {
  if (typeof value === 'string') return value.length > 0
    ? (ENUM_VALUES[field]?.has(value)
      ? value.toLowerCase().replaceAll('_', ' ') : value) : null;
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (Array.isArray(value) && value.length > 0 && value.every(item =>
    ['string', 'number', 'boolean'].includes(typeof item))) return value.map(item =>
    scalarText(field, item)).join('; ');
  return null;
}

function row(field, value, showNull = false) {
  const text = scalarText(field, value);
  if (text !== null) return { field, text };
  if (value === null && DATE_FIELDS.has(field)) return { field, text: 'Exact date not stated' };
  if (value === null && showNull) return { field, text: 'Not stated' };
  return null;
}

function exact(value, field) {
  return scalarText(field, value?.[field]);
}

function actorsText(value, field) {
  const actors = value?.[field];
  if (!Array.isArray(actors) || actors.some(actor => typeof actor !== 'string' || !actor)) {
    return exact(value, field);
  }
  if (actors.length < 2) return actors[0] || null;
  return `${actors.slice(0, -1).join(', ')} and ${actors[actors.length - 1]}`;
}

function ensureTerminalPunctuation(text) {
  return /[.!?]$/.test(text) ? text : `${text}.`;
}

function lowerInitial(text) {
  return text ? `${text[0].toLowerCase()}${text.slice(1)}` : text;
}

function trimTerminalPunctuation(text) {
  return text?.replace(/[.!?]+$/, '') || text;
}

function attributedAction(owner, position) {
  if (!position) return null;
  if (!owner || position.toLowerCase().startsWith(owner.toLowerCase())) return position;
  if (/^(?:Sought|Requested|Proposed|Indicated|Explained|Stated|Required|Rejected|Accepted|Offered|Agreed|Declined|Noted|Informed|Communicated)\b/.test(position)) {
    return `${owner} ${lowerInitial(position)}`;
  }
  return /^(?:Willingness|Unwillingness|Intent(?:ion)?|Preference|Position|Request|Proposal|Expectation|Requirement|No (?:commitment|intention|willingness|agreement))\b/i.test(position)
    ? `The disclosure attributes this position to ${owner}: ${position}` : position;
}

function leadSentence(conceptId, value, heading, fields) {
  const dateField = fields.find(field => DATE_FIELDS.has(field));
  const date = dateField && exact(value, dateField);
  const time = date || exact(value, 'relative_time');
  const prefix = time ? `${time}: ` : '';
  if (conceptId === 'bid.proposal') {
    const bidder = exact(value, 'bidder'); const target = exact(value, 'target');
    const consideration = exact(value, 'consideration'); const proposal = exact(value, 'proposal_label');
    if (date && bidder && target && consideration) return `On ${date}, ${bidder} made ${
      proposal || 'a proposal'} to ${target}: ${consideration}.`;
  }
  if (conceptId === 'governance.decision') {
    const body = exact(value, 'decision_body'); const action = exact(value, 'decision_action');
    const subject = exact(value, 'subject');
    if (body && action) return `${ensureTerminalPunctuation(`${prefix}${body}: ${action}`)}${
      subject ? ` ${ensureTerminalPunctuation(`Subject: ${subject}`)}` : ''}`;
  }
  if (conceptId === 'process.signing') {
    const parties = actorsText(value, 'parties'); const agreement = exact(value, 'agreement_name');
    if (parties && agreement) return ensureTerminalPunctuation(`${prefix}${parties} signed ${agreement}`);
    if (parties || agreement || time) return `Signing record: ${[parties, agreement, time]
      .filter(Boolean).join('; ')}.`;
  }
  if (conceptId === 'contact.event') {
    const actors = actorsText(value, 'actors'); const form = exact(value, 'contact_form');
    const subject = exact(value, 'subject');
    if (actors) return `${ensureTerminalPunctuation(`${prefix}Contact involving ${actors}${subject ? `: ${subject}` : ''}`)}${
      form ? ` ${ensureTerminalPunctuation(`Form: ${form}`)}` : ''}`;
    if (actors || form || subject || time) return `Contact recorded: ${[actors, form, subject, time]
      .filter(Boolean).join('; ')}.`;
  }
  if (conceptId === 'negotiation.event') {
    const actors = actorsText(value, 'actors'); const owner = exact(value, 'position_owner');
    const subject = exact(value, 'subject'); const position = exact(value, 'disclosed_position');
    if (actors || subject || position) {
      const event = actors
        ? ensureTerminalPunctuation(`${prefix}${actors} held negotiations${subject
          ? ` regarding ${trimTerminalPunctuation(subject)}` : ''}`)
        : subject ? ensureTerminalPunctuation(`${prefix}Negotiations concerned ${lowerInitial(
          trimTerminalPunctuation(subject))}`) : null;
      const action = attributedAction(owner, position);
      return [event, action && ensureTerminalPunctuation(action)].filter(Boolean).join(' ');
    }
  }
  if (conceptId === 'adviser.advice' && value.substance_disclosure === 'ADVICE_REPORTED_ONLY') {
    const adviser = exact(value, 'adviser'); const recipient = exact(value, 'recipient');
    const subject = exact(value, 'subject');
    const time = date || exact(value, 'relative_time');
    return `${time ? `${time}: ` : ''}Advice was reported${adviser ? ` from ${adviser}` : ''}${recipient ? ` to ${recipient}` : ''}${
      subject ? ` about ${subject}` : ''}; its substance is not stated.`;
  }
  const values = fields.map(field => exact(value, field)).filter(Boolean);
  return values.length > 0 ? `${heading}: ${values.join('; ')}.` : null;
}

function projectOrdinaryEventAccount(conceptId, value) {
  const definition = conceptId === 'process.deal_jump'
      && value && Object.hasOwn(value, 'approach_description')
    ? ['Deal jump', ['approach_date', 'relative_time', 'target', 'approaching_party',
      'signed_up_buyer', 'approach_description', 'post_signing_basis']]
    : DEFINITIONS[conceptId];
  if (!definition || !value || typeof value !== 'object' || Array.isArray(value)) {
    return { supported: false, heading: 'Saved proposal', summary: [], qualifiers: [] };
  }
  const summary = definition[1].map(field => Object.hasOwn(value, field)
    ? row(field, value[field], true) : null)
    .filter(Boolean);
  const used = new Set(definition[1]);
  const qualifiers = QUALIFIER_FIELDS.filter(field => !used.has(field) && Object.hasOwn(value, field))
    .map(field => row(field, value[field])).filter(Boolean);
  return { supported: summary.length > 0, heading: definition[0],
    lead: leadSentence(conceptId, value, definition[0], definition[1]), summary, qualifiers };
}

function supportsOrdinaryEventConcept(conceptId) { return Object.hasOwn(DEFINITIONS, conceptId); }

module.exports = { projectOrdinaryEventAccount, supportsOrdinaryEventConcept };
