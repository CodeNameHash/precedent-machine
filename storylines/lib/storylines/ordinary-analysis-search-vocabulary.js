'use strict';

const ORDINARY_SEARCH_EVENTS = Object.freeze([
  ['bid.proposal', 'Proposals', ['proposals']],
  ['bid.change', 'Changes to proposals', ['changes to proposals']],
  ['bid.collective_offer_label', 'Collective offer labels', ['collective offer labels']],
  ['entity.alias', 'Party aliases', ['party aliases']],
  ['meeting.occurrence', 'Meetings', ['meetings']],
  ['contact.event', 'Calls and other contacts', ['calls and other contacts']],
  ['meeting.attendance', 'Meeting attendees', ['meeting attendees']],
  ['negotiation.event', 'Negotiating positions', ['negotiating positions']],
  ['governance.decision', 'Board decisions', ['board decisions']],
  ['process.material_event', 'Material process events', ['material process events']],
  ['process.signing', 'Signing', ['signing']],
  ['process.deal_jump', 'Deal jumps', ['deal jumps']],
  ['process.important_event', 'Other important events', ['other important events']],
  ['exclusivity.request', 'Exclusivity requests', ['exclusivity requests']],
  ['exclusivity.entered', 'Exclusivity entered', ['exclusivity entered']],
  ['exclusivity.conditional_authorisation', 'Conditional exclusivity authority',
    ['conditional exclusivity authority']],
  ['exclusivity.proposed_term_change', 'Proposed exclusivity changes',
    ['proposed exclusivity changes']],
  ['exclusivity.extension', 'Exclusivity extensions', ['exclusivity extensions']],
  ['exclusivity.termination', 'Exclusivity terminations', ['exclusivity terminations']],
  ['adviser.advice', 'Adviser advice', ['adviser advice']],
  ['adviser.opinion', 'Adviser opinions', ['adviser opinions']],
  ['adviser.engagement', 'Adviser engagements', ['adviser engagements']],
  ['adviser.fee', 'Adviser fees', ['adviser fees']],
  ['process.disclosed_interest', 'Disclosed interests', ['disclosed interests']],
  ['projection.version_count', 'Projection versions', ['projection versions']],
  ['process.consideration_calculation', 'Consideration calculations',
    ['consideration calculations']]
].map(([conceptId, label, phrases]) => Object.freeze({ concept_id: conceptId, label,
  accepted_phrases: Object.freeze([...phrases]) })));

const ORDINARY_SEARCH_EVENT_TERMS = Object.freeze(Object.fromEntries(
  ORDINARY_SEARCH_EVENTS.flatMap(row => row.accepted_phrases
    .map(phrase => [phrase, row.concept_id]))));
const ORDINARY_SEARCH_EVENT_LABELS = Object.freeze(Object.fromEntries(
  ORDINARY_SEARCH_EVENTS.map(row => [row.concept_id, row.label])));

function isOrdinarySearchEvent(value) {
  return typeof value === 'string'
    && Object.hasOwn(ORDINARY_SEARCH_EVENT_LABELS, value);
}

module.exports = { ORDINARY_SEARCH_EVENTS, ORDINARY_SEARCH_EVENT_LABELS,
  ORDINARY_SEARCH_EVENT_TERMS, isOrdinarySearchEvent };
