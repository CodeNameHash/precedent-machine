'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { searchOrdinaryAnalysis } = require('../lib/storylines/ordinary-analysis-search');
const { mentionsExactPartyName } = require('../lib/storylines/ordinary-analysis-search');

const id = (kind, character) => `${kind}:${character.repeat(64)}`;

function occurrence(character, conceptId, value, timing) {
  return { occurrence_id: id('occurrence', character), timing, records: [{
    record_id: id('candidate', character), record_kind: 'DRAFT_PROPOSAL', concept_id: conceptId,
    value, evidence_span_ids: [id('evidence-span', character)],
    occurrence_id: id('occurrence', character), selected_revision_id: id('revision', character),
    later_revisions: [], review_state: 'PROPOSED', qualification: null,
    exception_state: null, automation_outcome: null
  }] };
}

function scope(lane, occurrences) {
  return { scope_key: lane === 'DRAFT' ? 'metsera-pfizer-draft' : 'secureworks-sophos-reviewed',
    label: lane === 'DRAFT' ? 'Metsera / Pfizer, saved draft' : 'SecureWorks / Sophos, reviewed',
    lane, ordinary_analysis_job_id: id('ordinary-analysis-job', lane === 'DRAFT' ? 'a' : 'b'),
    storyline_release_id: lane === 'REVIEWED' ? id('storyline-release', 'c') : null,
    account: { schema: 'storylines-ordinary-chronological-account/1.0.0',
      scope_kind: lane === 'DRAFT' ? 'ANALYSIS_RUN' : 'STORYLINE_RELEASE',
      read_scope: lane === 'DRAFT' ? { analysis_run_id: id('analysis-run', 'd') }
        : { storyline_release_id: id('storyline-release', 'c') },
      transaction_id: `transaction:${lane.toLowerCase()}`,
      analysis_snapshot_id: id('analysis-snapshot', 'e'), record_count: occurrences.length,
      occurrence_count: occurrences.length, coverage: { status: 'COMPLETE',
        source_gaps_present: false, source_scope: null,
        qualification: lane === 'DRAFT' ? 'UNQUALIFIED_DRAFT' : 'REVIEWED_RELEASE' },
      dated_occurrences: occurrences.filter(row => row.timing.state === 'EXACT_DATE'),
      uncertain_occurrences: occurrences.filter(row => row.timing.state !== 'EXACT_DATE') } };
}

const exact = occurrence('1', 'bid.proposal', { bidder: 'Pfizer', target: 'Metsera',
  proposal_date: '2025-09-08', description: 'Pfizer proposed cash and a CVR.' },
{ state: 'EXACT_DATE', field: 'proposal_date', label: '2025-09-08', sort_key: '2025-09-08' });
const unknown = occurrence('2', 'contact.event', { parties: ['Metsera', 'Party 3'],
  contact_date: null, relative_time: 'Shortly thereafter',
  description: 'Pfizer and Metsera spoke.' },
{ state: 'RELATIVE_ONLY', field: 'relative_time', label: 'Shortly thereafter', sort_key: null });

function query(changes = {}) {
  return { schema: 'storylines-ordinary-analysis-search-query/1.0.0',
    scope_keys: ['metsera-pfizer-draft'], bidder: null, event: null,
    date_from: null, date_to: null, cursor: null, limit: 20, ...changes };
}

test('searches all selected saved occurrences and keeps draft authority separate', () => {
  const result = searchOrdinaryAnalysis({ scopes: [scope('DRAFT', [exact, unknown])], query: query() });
  assert.equal(result.coverage.examined_occurrence_count, 2);
  assert.equal(result.coverage.matched_occurrence_count, 2);
  assert.equal(result.coverage.complete, true);
  assert.equal(result.lanes.reviewed.length, 0);
  assert.equal(result.lanes.draft.length, 2);
  assert.equal(result.lanes.draft[0].eligible_for_precedent, false);
  assert.match(result.lanes.draft[0].href, /#occurrence%3A/);
  assert.match(result.lanes.draft[0].source_links[0].href, /evidence_span_id=/);
  assert.equal(JSON.stringify(result).includes('binding'), false);
});

test('date filters expressly exclude occurrences without an exact date', () => {
  const result = searchOrdinaryAnalysis({ scopes: [scope('DRAFT', [exact, unknown])],
    query: query({ date_from: '2025-09-01', date_to: '2025-09-30' }) });
  assert.equal(result.coverage.examined_occurrence_count, 2);
  assert.equal(result.coverage.excluded_unknown_date_count, 1);
  assert.equal(result.coverage.matched_occurrence_count, 1);
  assert.equal(result.lanes.draft[0].date_state, 'EXACT_DATE');
  const bidOnly = searchOrdinaryAnalysis({ scopes: [scope('DRAFT', [exact, unknown])],
    query: query({ event: 'bid.proposal', date_from: '2025-09-01' }) });
  assert.equal(bidOnly.coverage.excluded_unknown_date_count, 0);
});

test('filters by bidder and event, paginates deterministically, and refuses unknown cursors', () => {
  const first = searchOrdinaryAnalysis({ scopes: [scope('DRAFT', [exact, unknown])],
    query: query({ bidder: 'pfizer', event: 'bid.proposal', limit: 1 }) });
  assert.equal(first.lanes.draft.length, 1);
  assert.equal(first.next_cursor, null);
  assert.throws(() => searchOrdinaryAnalysis({ scopes: [scope('DRAFT', [exact, unknown])],
    query: query({ cursor: id('ordinary-analysis-search-cursor', 'f') }) }),
  /ORDINARY_ANALYSIS_SEARCH_QUERY_INVALID/);
});

test('known bidder attribution finds later contacts and reviewed links retain release authority', () => {
  const contact = searchOrdinaryAnalysis({ scopes: [scope('DRAFT', [exact, unknown])],
    query: query({ bidder: 'Pfizer', event: 'contact.event' }) });
  assert.equal(contact.lanes.draft.length, 1);
  const reviewed = searchOrdinaryAnalysis({ scopes: [scope('REVIEWED', [exact])],
    query: query({ scope_keys: ['secureworks-sophos-reviewed'] }) });
  assert.match(reviewed.lanes.reviewed[0].href, /^\/storylines\/deals\//);
  assert.match(reviewed.lanes.reviewed[0].href, /storyline_release_id=/);
});

test('bidder attribution uses exact name boundaries and preserves source-check warnings', () => {
  assert.equal(mentionsExactPartyName('Party 10 made a proposal.', 'Party 1'), false);
  assert.equal(mentionsExactPartyName('Party 1 made a proposal.', 'Party 1'), true);
  const bidderA = occurrence('3', 'bid.proposal', { bidder: 'A', target: 'Target',
    proposal_date: '2025-09-09', description: 'A made a proposal.' },
  { state: 'EXACT_DATE', field: 'proposal_date', label: '2025-09-09', sort_key: '2025-09-09' });
  const unrelated = occurrence('4', 'process.material_event', {
    event_date: '2025-09-10', description: 'Management discussed strategic alternatives.' },
  { state: 'EXACT_DATE', field: 'event_date', label: '2025-09-10', sort_key: '2025-09-10' });
  unrelated.records[0].exception_state = 'FLAGGED';
  const filtered = searchOrdinaryAnalysis({ scopes: [scope('DRAFT', [bidderA, unrelated])],
    query: query({ bidder: 'A', event: 'process.material_event' }) });
  assert.equal(filtered.coverage.matched_occurrence_count, 0);
  const unfiltered = searchOrdinaryAnalysis({ scopes: [scope('DRAFT', [bidderA, unrelated])],
    query: query() });
  assert.equal(unfiltered.lanes.draft.find(item => item.occurrence_id === unrelated.occurrence_id)
    .unresolved_issue, true);
  assert.equal(unfiltered.lanes.draft.find(item => item.occurrence_id === bidderA.occurrence_id)
    .unresolved_issue, false);
});
