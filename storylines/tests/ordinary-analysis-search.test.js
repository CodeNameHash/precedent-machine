'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { searchOrdinaryAnalysis } = require('../lib/storylines/ordinary-analysis-search');
const { mentionsExactPartyName } = require('../lib/storylines/ordinary-analysis-search');
const { decodeOrdinaryAnalysisSearchResult }
  = require('../lib/client/ordinary-analysis-search-client');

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
    background_record_ids: occurrences.flatMap(row => row.records.map(record => record.record_id)),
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

test('meeting-owned discussion remains searchable as a draft detail with its original record link',()=>{
  const row=occurrence('7','process.material_event',{occurrence_scope:'MEETING_DETAIL',
    meeting_reference:{kind:'CANDIDATE',concept_id:'meeting.occurrence',candidate_id:id('candidate','8'),
      evidence_span_id:id('evidence-span','8')},subject:'Business prospects',
    description:'The directors discussed independent prospects and customer disruption.'},
    {state:'EXACT_DATE',label:'2025-09-08',sort_key:'2025-09-08'});
  const result=searchOrdinaryAnalysis({scopes:[scope('DRAFT',[row])],
    query:query({schema:'storylines-ordinary-analysis-search-query/1.2.0',text:'customer disruption',topic:null,response_category:null})});
  assert.equal(result.lanes.draft.length,1);
  assert.equal(result.lanes.draft[0].eligible_for_precedent,false);
  assert.match(JSON.stringify(result.lanes.draft[0]),/7777777777777777/);
});

test('response category search uses saved per-decision values, never matching words', () => {
  const proposal = structuredClone(exact);
  const categories = ['OUTRIGHT_REJECTION', 'CONDITIONAL_REFUSAL', 'CONCERN_WITHOUT_REJECTION'];
  const decisions = [...categories, null].map((category, index) => occurrence(String(index + 3),
    'governance.decision', { decision_body: 'Board', decision_action: 'Discussed the proposal.',
      subject: 'Proposal response', conditions: ['Subject to the stated condition.'],
      proposal_response_category: category,
      proposal_response_stated_reason: 'The price was insufficient.',
      related_event_references: [{ kind: 'CANDIDATE', candidate_id: proposal.records[0].record_id,
        concept_id: 'bid.proposal', evidence_span_id: proposal.records[0].evidence_span_ids[0] }] },
    { state: 'EXACT_DATE', label: '2025-09-10', sort_key: '2025-09-10' }));
  const current = scope('DRAFT', [proposal, ...decisions]);
  const selected = query({ schema: 'storylines-ordinary-analysis-search-query/1.2.0',
    text: null, topic: 'PROPOSAL_RESPONSE', response_category: null });
  for (const category of categories) {
    const result = searchOrdinaryAnalysis({ scopes: [current],
      query: { ...selected, response_category: category } });
    assert.equal(result.schema, 'storylines-ordinary-analysis-search-result/1.2.0');
    assert.equal(result.lanes.draft.length, 1);
    const row = result.lanes.draft[0];
    assert.equal(row.eligible_for_precedent, false);
    assert.equal(row.proposal_responses[0].category, category);
    assert.equal(row.proposal_responses[0].stated_reason, 'The price was insufficient.');
    assert.deepEqual(row.proposal_responses[0].conditions, ['Subject to the stated condition.']);
    assert.equal(row.proposal_responses[0].referenced_proposals[0].occurrence_id,
      proposal.occurrence_id);
    const link = new URL(row.proposal_responses[0].source_links[0].href, 'http://test.local');
    assert.equal(link.searchParams.get('record_id'), row.proposal_responses[0].record_id);
    assert.equal(link.searchParams.get('occurrence_id'), row.occurrence_id);
    assert.match(row.match_explanation, /saved response category/i);
    const catalogue = { scopes: [{ scope_key: current.scope_key, result_locator: {
      transaction_id: current.account.transaction_id,
      ordinary_analysis_job_id: current.ordinary_analysis_job_id, storyline_release_id: null } }] };
    assert.deepEqual(decodeOrdinaryAnalysisSearchResult(result, result.query, catalogue), result);
  }
  const all = searchOrdinaryAnalysis({ scopes: [current], query: selected });
  assert.equal(all.lanes.draft.length, 4);
  assert.equal(all.lanes.draft.filter(row => row.proposal_responses[0].category === null).length, 1);
  const bounded = structuredClone(current);
  bounded.background_record_ids = decisions.map(row => row.records[0].record_id);
  assert.equal(searchOrdinaryAnalysis({ scopes: [bounded],
    query: { ...selected, response_category: categories[0] } }).lanes.draft.length, 0);
  const unlinked = searchOrdinaryAnalysis({ scopes: [bounded], query: selected });
  assert.ok(unlinked.lanes.draft.every(row => row.proposal_responses[0].category === null));
  assert.ok(unlinked.lanes.draft.every(row => row.proposal_responses[0].stated_reason));
  const oldQuery = { ...selected, schema: 'storylines-ordinary-analysis-search-query/1.1.0' };
  delete oldQuery.response_category;
  assert.ok(searchOrdinaryAnalysis({ scopes: [current], query: oldQuery }).lanes.draft
    .every(row => !Object.hasOwn(row, 'proposal_responses')));
  assert.throws(() => searchOrdinaryAnalysis({ scopes: [current],
    query: { ...selected, response_category: 'REJECTED' } }), /QUERY_INVALID/);
  const invalid = structuredClone(current);
  invalid.account.dated_occurrences[1].records[0].value.proposal_response_category = 'REJECTED';
  assert.throws(() => searchOrdinaryAnalysis({ scopes: [invalid], query: selected }), /INPUT_INVALID/);
  const reviewedOccurrences = structuredClone([proposal, ...decisions]);
  const bindings = reviewedOccurrences.map(item => {
    const record = item.records[0];
    const candidate = record.record_id;
    record.record_id = candidate.replace('candidate:', 'reviewed-revision:');
    record.selected_revision_id = record.record_id;
    record.record_kind = 'REVIEWED_FACT';
    record.review_state = 'ACCEPTED';
    return { candidate_id: candidate, record_id: record.record_id };
  });
  const reviewedScope = scope('REVIEWED', reviewedOccurrences);
  reviewedScope.record_reference_bindings = bindings;
  const reviewed = searchOrdinaryAnalysis({ scopes: [reviewedScope], query: { ...selected,
    scope_keys: [reviewedScope.scope_key], response_category: categories[0] } });
  const reviewedCatalogue = { scopes: [{ scope_key: reviewedScope.scope_key, result_locator: {
    transaction_id: reviewedScope.account.transaction_id,
    ordinary_analysis_job_id: reviewedScope.ordinary_analysis_job_id,
    storyline_release_id: reviewedScope.storyline_release_id } }] };
  assert.deepEqual(decodeOrdinaryAnalysisSearchResult(reviewed, reviewed.query, reviewedCatalogue), reviewed);
  assert.equal(reviewed.lanes.reviewed[0].eligible_for_precedent, true);
  assert.match(reviewed.lanes.reviewed[0].proposal_responses[0].revision_id, /^reviewed-revision:/);
  const otherProposal = occurrence('9', 'bid.proposal', { bidder: 'Party 2', target: 'Metsera',
    proposal_date: '2025-09-08', description: 'Party 2 proposed cash.' }, proposal.timing);
  const mixed = structuredClone(decisions[0]);
  const sibling = structuredClone(decisions[3].records[0]);
  sibling.occurrence_id = mixed.occurrence_id;
  sibling.value.proposal_response_stated_reason = 'Regulatory concerns about Party 2.';
  sibling.value.related_event_references = [{ kind: 'CANDIDATE', concept_id: 'bid.proposal',
    candidate_id: otherProposal.records[0].record_id,
    evidence_span_id: otherProposal.records[0].evidence_span_ids[0] }];
  mixed.records.push(sibling);
  const mixedScope = scope('DRAFT', [proposal, otherProposal, mixed]);
  for (const filters of [{ bidder: 'Party 2' }, { text: 'regulatory' }]) {
    assert.equal(searchOrdinaryAnalysis({ scopes: [mixedScope], query: { ...selected,
      response_category: categories[0], ...filters } }).lanes.draft.length, 0);
  }
  const concern = structuredClone(decisions[2]);
  concern.records[0].concept_id = 'process.material_event';
  concern.records[0].value.description = 'The Board discussed closing concerns.';
  delete concern.records[0].value.decision_action;
  const concernScope = scope('DRAFT', [proposal, concern]);
  const concerns = searchOrdinaryAnalysis({ scopes: [concernScope], query: { ...selected,
    response_category: 'CONCERN_WITHOUT_REJECTION' } });
  assert.deepEqual(concerns.lanes.draft[0].event_types, ['process.material_event']);
  assert.equal(concerns.lanes.draft[0].proposal_responses[0].action,
    'The Board discussed closing concerns.');
  const broadConcerns = searchOrdinaryAnalysis({ scopes: [concernScope], query: selected });
  assert.match(broadConcerns.lanes.draft[0].match_explanation, /proposal response or stated concern/);
  assert.doesNotMatch(broadConcerns.lanes.draft[0].match_explanation, /Board-decision/);
  const concernCatalogue = { scopes: [{ scope_key: concernScope.scope_key, result_locator: {
    transaction_id: concernScope.account.transaction_id,
    ordinary_analysis_job_id: concernScope.ordinary_analysis_job_id, storyline_release_id: null } }] };
  assert.deepEqual(decodeOrdinaryAnalysisSearchResult(concerns, concerns.query, concernCatalogue), concerns);
  const invalidConcern = structuredClone(concernScope);
  invalidConcern.account.dated_occurrences[1].records[0].value.proposal_response_category = 'OUTRIGHT_REJECTION';
  assert.throws(() => searchOrdinaryAnalysis({ scopes: [invalidConcern], query: selected }), /INPUT_INVALID/);
  const anchor = { kind: 'SOURCE_ANCHOR', concept_id: 'bid.proposal',
    document_id: 'd'.repeat(64), source_unit_id: id('source-unit', 'd'),
    evidence_span_id: proposal.records[0].evidence_span_ids[0] };
  const anchoredDecision = structuredClone(decisions[0]);
  anchoredDecision.records[0].value.related_event_references = [anchor];
  const contextOnlyProposal = structuredClone(otherProposal);
  contextOnlyProposal.records[0].evidence_span_ids.push(anchor.evidence_span_id);
  const anchoredScope = scope('DRAFT', [proposal, contextOnlyProposal, anchoredDecision]);
  anchoredScope.proposal_source_bindings = [{ candidate_id: proposal.records[0].record_id,
    document_id: anchor.document_id, source_unit_id: anchor.source_unit_id,
    evidence_span_id: anchor.evidence_span_id }];
  const anchoredQuery = { ...selected, response_category: categories[0], bidder: 'Pfizer' };
  const anchoredResult = searchOrdinaryAnalysis({ scopes: [anchoredScope], query: anchoredQuery });
  assert.equal(anchoredResult.lanes.draft.length, 1);
  assert.equal(anchoredResult.lanes.draft[0].proposal_responses[0].referenced_proposals[0]
    .occurrence_id, proposal.occurrence_id);
  const outsidePrimary = structuredClone(anchoredScope);
  outsidePrimary.background_record_ids = outsidePrimary.background_record_ids
    .filter(value => value !== proposal.records[0].record_id);
  assert.equal(searchOrdinaryAnalysis({ scopes: [outsidePrimary], query: anchoredQuery }).lanes.draft.length, 0);
  const ambiguousAnchor = structuredClone(anchoredScope);
  ambiguousAnchor.proposal_source_bindings.push({ ...ambiguousAnchor.proposal_source_bindings[0],
    candidate_id: contextOnlyProposal.records[0].record_id });
  assert.equal(searchOrdinaryAnalysis({ scopes: [ambiguousAnchor], query: anchoredQuery }).lanes.draft.length, 0);
  const wrongLocation = structuredClone(anchoredScope);
  wrongLocation.proposal_source_bindings[0].source_unit_id = id('source-unit', 'c');
  assert.equal(searchOrdinaryAnalysis({ scopes: [wrongLocation], query: anchoredQuery }).lanes.draft.length, 0);
});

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

test('event filter displays only matching record wording and source within a mixed occurrence', () => {
  const sibling = occurrence('3', 'process.material_event', {
    event_date: '2025-09-10', description: 'Management discussed a separate process update.'
  }, { state: 'EXACT_DATE', field: 'event_date', label: '2025-09-10',
    sort_key: '2025-09-10' });
  const decision = occurrence('4', 'governance.decision', {
    decision_body: 'Board', decision_action: 'The Board authorised further discussions.',
    subject: 'Party 1 proposal', conditions: [], qualifications: ['Subject to fiduciary duties.']
  }, sibling.timing).records[0];
  decision.occurrence_id = sibling.occurrence_id;
  const laterDecision = occurrence('5', 'governance.decision', {
    decision_body: 'Board', decision_action: 'The Board requested revised terms.',
    subject: 'Party 2 proposal', conditions: ['Improved price.'], qualifications: []
  }, sibling.timing).records[0];
  laterDecision.occurrence_id = sibling.occurrence_id;
  sibling.records.push(decision, laterDecision);
  const nonmatch = occurrence('6', 'contact.event', { parties: ['Target', 'Party 3'],
    contact_date: '2025-09-10', relative_time: null,
    description: 'The parties held an unrelated call.' }, sibling.timing);
  const selectedScope = scope('DRAFT', [sibling, nonmatch]);
  const selected = query({ schema: 'storylines-ordinary-analysis-search-query/1.1.0',
    event: 'governance.decision', text: null, topic: null });
  const result = searchOrdinaryAnalysis({ scopes: [selectedScope], query: selected });
  assert.equal(result.coverage.examined_occurrence_count, 2);
  assert.equal(result.coverage.matched_occurrence_count, 1);
  const row = result.lanes.draft[0];
  assert.equal(row.heading, 'Governance action');
  assert.match(row.lead, /authorised further discussions/i);
  assert.deepEqual(row.event_types, ['process.material_event', 'governance.decision']);
  assert.deepEqual(row.source_links.map(link => link.evidence_span_id),
    [...decision.evidence_span_ids, ...laterDecision.evidence_span_ids]);
  const source = new URL(row.source_links[0].href, 'https://search.example');
  assert.equal(source.searchParams.get('occurrence_id'), sibling.occurrence_id);
  assert.equal(source.searchParams.get('record_id'), decision.record_id);
  assert.equal(row.href.endsWith(`#${encodeURIComponent(sibling.occurrence_id)}`), true);
  assert.equal(row.unresolved_issue, false);
  assert.ok(row.decision_details.some(detail => detail.text === 'Subject to fiduciary duties.'));
  assert.ok(row.decision_details.some(detail => detail.text === 'Improved price.'));

  const unfiltered = searchOrdinaryAnalysis({ scopes: [selectedScope], query: {
    ...selected, event: null } }).lanes.draft[0];
  assert.notEqual(unfiltered.heading, row.heading);
  assert.match(unfiltered.lead, /separate process update/i);
  assert.deepEqual(unfiltered.source_links.map(link => link.evidence_span_id),
    sibling.records.flatMap(record => record.evidence_span_ids));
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

test('proposal-response search retains outright, conditional and concern wording without inventing a rejection classification', () => {
  const proposal = occurrence('7', 'bid.proposal', { bidder: 'Party 1', target: 'Metsera',
    proposal_date: '2025-01-23', proposal_label: 'January 23 Party 1 Proposal',
    consideration: '$2.0 billion in cash, representing a price of $21.13 per share',
    source_binding_characterisation: 'non-binding proposal' },
  { state: 'EXACT_DATE', label: '2025-01-23', sort_key: '2025-01-23' });
  proposal.records[0].exception_state = 'FLAGGED';
  const examples = [
    ['3', 'Rejected the proposal because the price was inadequate.', []],
    ['4', 'Proceed with the IPO unless the proposal is materially improved.', ['Unless materially improved.']],
    ['5', 'Discussed regulatory concerns about the proposal without deciding whether to reject it.', []]
  ].map(([key, decision_action, conditions]) => occurrence(key, 'governance.decision', {
    decision_body: 'Board', decision_action, subject: 'Party 1 proposal', conditions,
    decision_date: '2025-09-10', related_event_references: key === '4' ? [{ kind: 'CANDIDATE',
      candidate_id: proposal.records[0].record_id, concept_id: 'bid.proposal',
      evidence_span_id: proposal.records[0].evidence_span_ids[0] }] : []
  }, { state: 'EXACT_DATE', label: '2025-09-10', sort_key: '2025-09-10' }));
  const unrelated = occurrence('6', 'governance.decision', { decision_body: 'Board',
    decision_action: 'Approved minutes.', subject: 'Prior meeting', conditions: [] },
  { state: 'EXACT_DATE', label: '2025-09-10', sort_key: '2025-09-10' });
  const selected = query({ schema: 'storylines-ordinary-analysis-search-query/1.1.0',
    text: null, topic: 'PROPOSAL_RESPONSE' });
  const result = searchOrdinaryAnalysis({ scopes: [scope('DRAFT', [...examples, unrelated, proposal])], query: selected });
  assert.equal(result.schema, 'storylines-ordinary-analysis-search-result/1.1.0');
  assert.equal(result.lanes.draft.length, 3);
  for (const [index, row] of result.lanes.draft.entries()) {
    assert.match(row.match_explanation, /does not establish rejection/);
    assert.deepEqual(row.decision_details.find(detail => detail.label === 'Board action'), {
      label: 'Board action', text: examples[index].records[0].value.decision_action });
    assert.equal(Object.hasOwn(row, 'rejection_state'), false);
    assert.equal(row.eligible_for_precedent, false);
  }
  assert.deepEqual(result.lanes.draft[0].referenced_proposals, []);
  assert.deepEqual(result.lanes.draft[2].referenced_proposals, []);
  assert.deepEqual(result.lanes.draft[1].referenced_proposals.map(row => ({
    occurrence_id: row.occurrence_id, heading: row.heading, lead: row.lead,
    unresolved_issue: row.unresolved_issue, date_state: row.date_state, date: row.date,
    evidence_span_id: row.source_link.evidence_span_id
  })), [{ occurrence_id: proposal.occurrence_id, heading: 'Non-binding proposal',
    lead: 'Party 1 proposed to acquire Metsera for $21.13 per share ($2.0 billion in total) in cash (the “January 23 Party 1 Proposal”).',
    unresolved_issue: true, date_state: 'EXACT_DATE', date: '2025-01-23',
    evidence_span_id: proposal.records[0].evidence_span_ids[0] }]);
  const proposalSource = new URL(result.lanes.draft[1].referenced_proposals[0].source_link.href,
    'https://search.example');
  assert.equal(proposalSource.searchParams.get('occurrence_id'), proposal.occurrence_id);
  assert.equal(proposalSource.searchParams.get('record_id'), proposal.records[0].record_id);
  assert.ok(result.lanes.draft[1].decision_details.some(detail => detail.text === 'Unless materially improved.'));
  const refined = searchOrdinaryAnalysis({ scopes: [scope('DRAFT', examples)],
    query: { ...selected, text: 'regulatory concerns' } });
  assert.equal(refined.lanes.draft.length, 1);
  assert.match(refined.lanes.draft[0].lead, /without deciding whether to reject/);
  assert.match(refined.lanes.draft[0].match_explanation, /text match, not a legal classification/);

  const outside = scope('DRAFT', [examples[1], proposal]);
  outside.background_record_ids = [examples[1].records[0].record_id];
  const bounded = searchOrdinaryAnalysis({ scopes: [outside], query: selected });
  assert.deepEqual(bounded.lanes.draft[0].referenced_proposals, []);

  const rebound = structuredClone(examples[1]);
  rebound.records[0].value.related_event_references[0].evidence_span_id = id('evidence-span', '8');
  assert.throws(() => searchOrdinaryAnalysis({
    scopes: [scope('DRAFT', [rebound, proposal])], query: selected
  }), /ORDINARY_ANALYSIS_SEARCH_INPUT_INVALID/);
});

test('reviewed proposal context resolves only an exact included candidate-to-revision binding', () => {
  const proposal = occurrence('7', 'bid.proposal', { bidder: 'Party 1', target: 'Target',
    proposal_date: '2025-01-23', description: 'Party 1 submitted a proposal.' },
  { state: 'EXACT_DATE', label: '2025-01-23', sort_key: '2025-01-23' });
  const proposalCandidateId = proposal.records[0].record_id;
  const proposalRevisionId = id('revision', '7');
  proposal.records[0].record_id = proposalRevisionId;
  proposal.records[0].record_kind = 'REVIEWED_FACT';
  proposal.records[0].review_state = 'ACCEPTED';
  const decision = occurrence('8', 'governance.decision', { decision_body: 'Board',
    decision_action: 'Declined to proceed on the stated terms.', subject: 'Party 1 proposal',
    conditions: [], decision_date: '2025-01-24', related_event_references: [{ kind: 'CANDIDATE',
      candidate_id: proposalCandidateId, concept_id: 'bid.proposal',
      evidence_span_id: proposal.records[0].evidence_span_ids[0] }] },
  { state: 'EXACT_DATE', label: '2025-01-24', sort_key: '2025-01-24' });
  decision.records[0].record_id = id('revision', '8');
  decision.records[0].record_kind = 'REVIEWED_FACT';
  decision.records[0].review_state = 'ACCEPTED';
  const reviewed = scope('REVIEWED', [decision, proposal]);
  reviewed.record_reference_bindings = [{ candidate_id: proposalCandidateId,
    record_id: proposalRevisionId }];
  const selected = query({ schema: 'storylines-ordinary-analysis-search-query/1.1.0',
    scope_keys: [reviewed.scope_key], text: null, topic: 'PROPOSAL_RESPONSE' });
  const found = searchOrdinaryAnalysis({ scopes: [reviewed], query: selected });
  assert.equal(found.lanes.reviewed[0].referenced_proposals[0].heading, 'Proposal');
  const source = new URL(found.lanes.reviewed[0].referenced_proposals[0].source_link.href,
    'https://search.example');
  assert.equal(source.searchParams.get('record_id'), proposalRevisionId);

  const outside = structuredClone(reviewed);
  outside.background_record_ids = [decision.records[0].record_id];
  outside.record_reference_bindings = [];
  assert.deepEqual(searchOrdinaryAnalysis({ scopes: [outside], query: selected })
    .lanes.reviewed[0].referenced_proposals, []);

  for (const bindings of [
    [{ candidate_id: proposalCandidateId, record_id: id('revision', '9') }],
    [{ candidate_id: proposalCandidateId, record_id: proposalRevisionId },
      { candidate_id: proposalCandidateId, record_id: proposalRevisionId }]
  ]) {
    assert.throws(() => searchOrdinaryAnalysis({ scopes: [{ ...reviewed,
      record_reference_bindings: bindings }], query: selected }),
    /ORDINARY_ANALYSIS_SEARCH_INPUT_INVALID/);
  }
  const wrongEvidence = structuredClone(reviewed);
  wrongEvidence.account.dated_occurrences[0].records[0].value
    .related_event_references[0].evidence_span_id = id('evidence-span', '9');
  assert.throws(() => searchOrdinaryAnalysis({ scopes: [wrongEvidence], query: selected }),
  /ORDINARY_ANALYSIS_SEARCH_INPUT_INVALID/);
});

test('text and topic search refuse malformed criteria and bind pagination to the actual words', () => {
  const selected = query({ schema: 'storylines-ordinary-analysis-search-query/1.1.0',
    text: 'Pfizer', topic: null, limit: 1 });
  const scopes = [scope('DRAFT', [exact, unknown])];
  const first = searchOrdinaryAnalysis({ scopes, query: selected });
  assert.ok(first.next_cursor);
  const second = searchOrdinaryAnalysis({ scopes, query: { ...selected, cursor: first.next_cursor } });
  assert.equal(second.lanes.draft.length, 1);
  assert.throws(() => searchOrdinaryAnalysis({ scopes, query: {
    ...selected, text: 'unrelated', cursor: first.next_cursor } }), /QUERY_INVALID/);
  for (const change of [{ text: '' }, { text: 'x'.repeat(201) }, { text: ['Pfizer'] },
    { topic: 'REJECTED' }, { text: 'bad\ntext' }]) {
    assert.throws(() => searchOrdinaryAnalysis({ scopes, query: { ...selected, ...change } }), /QUERY_INVALID/);
  }
});

test('search cursors bind Background membership rather than accepting a former full-filing offset', () => {
  const selected = query({ limit: 1 });
  const scopes = [scope('DRAFT', [exact, unknown])];
  const first = searchOrdinaryAnalysis({ scopes, query: selected });
  assert.ok(first.next_cursor);
  const changed = structuredClone(scopes);
  changed[0].background_record_ids = [changed[0].background_record_ids[0]];
  assert.throws(() => searchOrdinaryAnalysis({ scopes: changed,
    query: { ...selected, cursor: first.next_cursor } }), /QUERY_INVALID/);
  const { contentId } = require('../lib/storylines/phase0-analysis');
  const legacy = contentId('ordinary-analysis-search-cursor', { query: selected, offset: 1 });
  assert.throws(() => searchOrdinaryAnalysis({ scopes,
    query: { ...selected, cursor: legacy } }), /QUERY_INVALID/);
});
