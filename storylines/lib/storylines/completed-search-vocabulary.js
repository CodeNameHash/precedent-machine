'use strict';

const { ORDINARY_SEARCH_EVENTS } = require('./ordinary-analysis-search-vocabulary');
const EVENTS = Object.freeze([...ORDINARY_SEARCH_EVENTS.map(({ concept_id, label }) => ({ key: concept_id, label })),
  { key: 'process.aggregate_activity', label: 'Process activity across parties' }]
  .sort((left, right) => left.label.localeCompare(right.label)));
const MODES = Object.freeze([
  { key: 'language', label: 'Language', description: 'Find the words used in the source. Enter a word or an exact phrase.' },
  { key: 'events', label: 'Event types', description: 'Find a type of event, with optional words to narrow the facts.' },
  { key: 'patterns', label: 'Fact patterns', description: 'Find a change in position, with source language for each step.' },
  { key: 'sequence', label: 'Event sequences', description: 'Find one saved event type followed by another for the same bidder.' }
]);
const eventLabel = key => EVENTS.find(event => event.key === key)?.label || key;
const isEvent = key => EVENTS.some(event => event.key === key);
function searchMode(filters = {}) {
  if (MODES.some(mode => mode.key === filters.mode)) return filters.mode;
  return filters.pattern ? 'patterns' : filters.event1 ? 'sequence' : filters.concept ? 'events' : 'language';
}
module.exports = { EVENTS, MODES, eventLabel, isEvent, searchMode };
