'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { selectReadingPage } = require('../lib/server/ordinary-reading-pages');
const { decodeReadingPage } = require('../lib/client/ordinary-reading-client');
const { createOrdinaryReadingHandler } = require('../lib/server/ordinary-reading-route');

const id = (kind, number) => `${kind}:${number.toString(16).padStart(64, '0')}`;
function occurrence(number) {
  return { occurrence_id: id('occurrence', number), timing: { state: 'EXACT_DATE',
    field: 'event_date', label: `2025-09-${String(number).padStart(2, '0')}`,
    sort_key: `2025-09-${String(number).padStart(2, '0')}` }, records: [{
    record_id: id('candidate', number), occurrence_id: id('occurrence', number),
    concept_id: 'process.material_event', value: { event_date: `2025-09-${String(number).padStart(2, '0')}`,
      actors: ['Metsera'], description: `Event ${number}` }, record_kind: 'DRAFT_PROPOSAL',
    selected_revision_id: id('revision', number), evidence_span_ids: [id('evidence-span', number)],
    later_revisions: [], review_state: 'PROPOSED', qualification: 'UNQUALIFIED',
    exception_state: null, automation_outcome: 'EXCLUDED' }] };
}
function account() {
  const rows = [occurrence(1), occurrence(2), occurrence(3)];
  return { schema: 'storylines-ordinary-chronological-account/1.0.0',
    scope_kind: 'ANALYSIS_RUN', read_scope: { analysis_run_id: id('analysis-run', 1) },
    transaction_id: 'a'.repeat(64), analysis_snapshot_id: id('analysis-snapshot', 1),
    record_count: 3, occurrence_count: 3, dated_occurrences: rows,
    uncertain_occurrences: [], coverage: { status: 'COMPLETE', source_gaps_present: false,
      source_scope: null, qualification: 'UNQUALIFIED_DRAFT' } };
}
function scope() {
  return { contract_version: 'storylines-ordinary-background-record-scope/1.0.0',
    ordinary_background_record_scope_id: id('ordinary-background-record-scope', 1),
    analysis_snapshot_id: id('analysis-snapshot', 1), analysis_run_id: id('analysis-run', 1),
    transaction_id: 'a'.repeat(64), document_id: 'b'.repeat(64),
    section_manifest_id: id('ordered-section-manifest', 1),
    background_range: { range_id: id('structural-range', 1), range_key: 'BACKGROUND',
      scope_role: 'BACKGROUND', start_byte: 139265, end_byte: 196515,
      text_sha256: 'c'.repeat(64), source_unit_ids: [id('source-unit', 1)] },
    background_candidate_ids: [id('candidate', 1)],
    outside_background_ranges: [], outside_background_candidate_ids: [id('candidate', 2)],
    unknown_scope_candidate_ids: [id('candidate', 3)],
    candidate_counts: { all: 3, background: 1, outside_background: 1, unknown_scope: 1 },
    disclosure_chain_state: 'SELECTED_BASE_FILING_ONLY', latest_disclosure_complete: false,
    whole_filing_complete: false };
}

test('Background product includes only proved Background records and preserves saved data', () => {
  const full = account();
  const before = structuredClone(full);
  const unscoped = selectReadingPage(full);
  const page = selectReadingPage(full, {}, [], [], [], scope());
  assert.deepEqual(full, before);
  assert.equal(unscoped.schema, 'storylines-reading-page/1.2.0');
  assert.equal(unscoped.groups.length, 3);
  assert.equal(Object.hasOwn(unscoped, 'timeline_scope'), false);
  assert.equal(page.schema, 'storylines-reading-page/1.3.0');
  assert.equal(page.ordinary_chronological_account_id,
    unscoped.ordinary_chronological_account_id);
  assert.deepEqual(page.groups.map(group => group.group_id),
    [id('occurrence', 1)]);
  assert.equal(page.groups[0].members[0].scope_unknown, false);
  assert.deepEqual(page.timeline_scope, { basis: 'VERIFIED_BACKGROUND_RANGE',
    included_record_ids: [id('candidate', 1)],
    background_range: { range_id: id('structural-range', 1), start_byte: 139265,
      end_byte: 196515, text_sha256: 'c'.repeat(64) },
    outside_background_record_count: 1, unknown_scope_record_count: 1,
    qualification: 'SELECTED_BASE_FILING_ONLY', latest_disclosure_complete: false });
  assert.equal(page.total_records, 1);
  assert.doesNotThrow(() => decodeReadingPage({ job_id: 'job', result: page }, {
    jobId: 'job', accountId: page.ordinary_chronological_account_id,
    snapshotId: page.analysis_snapshot_id, readScope: page.read_scope,
    timelineScope: 'background' }));
  for (const total of [undefined, -1, 1.5, 3]) {
    assert.throws(() => decodeReadingPage({ job_id: 'job', result: { ...page, total_records: total } }, {
      jobId: 'job', accountId: page.ordinary_chronological_account_id,
      snapshotId: page.analysis_snapshot_id, readScope: page.read_scope,
      timelineScope: 'background' }), /READING_PAGE_INVALID/);
  }
});

test('Background scope refuses missing membership and a different saved snapshot', () => {
  const incomplete = scope();
  incomplete.unknown_scope_candidate_ids = [];
  assert.throws(() => selectReadingPage(account(), {}, [], [], [], incomplete),
    /READING_BACKGROUND_SCOPE_INVALID/);
  const rebound = account();
  rebound.analysis_snapshot_id = id('analysis-snapshot', 2);
  assert.throws(() => selectReadingPage(rebound, {}, [], [], [], scope()),
    /READING_BACKGROUND_SCOPE_INVALID/);
});

test('reviewed Background scope maps accepted revisions and excludes outside, unknown and unbound additions', () => {
  const reviewed = account();
  reviewed.scope_kind = 'STORYLINE_RELEASE';
  reviewed.read_scope = { storyline_release_id: id('storyline-release', 1) };
  const facts = reviewed.dated_occurrences.map(row => {
    const record = row.records[0];
    const fact = { candidate_id: record.record_id, revision_id: record.selected_revision_id,
      occurrence_id: row.occurrence_id, concept_id: record.concept_id };
    record.record_id = fact.revision_id;
    record.record_kind = 'REVIEWED_FACT';
    return fact;
  });
  const added = occurrence(4);
  added.records[0].record_id = id('lawyer-fact', 4);
  added.records[0].record_kind = 'LAWYER_AUTHORED_FACT';
  reviewed.dated_occurrences.push(added);
  reviewed.record_count += 1; reviewed.occurrence_count += 1;
  const lawyer = { lawyer_fact_id: id('lawyer-fact', 4),
    occurrence_id: added.occurrence_id, concept_id: added.records[0].concept_id,
    reclassified_source: null };
  const before = structuredClone(reviewed);
  const page = selectReadingPage(reviewed, {}, facts, [], [], scope(), [lawyer]);
  assert.deepEqual(page.groups.map(row => row.group_id), [id('occurrence', 1)]);
  assert.deepEqual(reviewed, before);
  assert.equal(page.read_scope.storyline_release_id, reviewed.read_scope.storyline_release_id);
  const reclassified = { ...lawyer, reclassified_source: { candidate_id: id('candidate', 1) } };
  assert.equal(selectReadingPage(reviewed, {}, facts, [], [], scope(), [reclassified]).groups.length, 2);
  assert.throws(() => selectReadingPage(reviewed, {}, [...facts, facts[0]], [], [], scope()),
    /READING_BACKGROUND_SCOPE_INVALID/);
  assert.throws(() => selectReadingPage(reviewed, {}, [{ ...facts[0], revision_id: id('revision', 99) }], [], [], scope()),
    /READING_BACKGROUND_SCOPE_INVALID/);
});

test('reading route applies Background scope only for the explicit draft timeline request', async () => {
  const jobId = id('ordinary-analysis-job', 1);
  const projection = { schema: 'storylines-read-scope/1.0.0',
    scope_kind: 'ANALYSIS_RUN', read_scope: { analysis_run_id: id('analysis-run', 1) },
    transaction_id: 'a'.repeat(64), analysis_snapshot_id: id('analysis-snapshot', 1),
    status: 'ready', release: null, facts: [], execution_coverage: {}, trust: {},
    evidence_span_ids: [], proposals: [1, 2, 3].map(number => ({
      candidate_id: id('candidate', number), concept_id: 'process.material_event',
      value: { event_date: `2025-09-0${number}`, actors: ['Metsera'], description: `Event ${number}` },
      evidence_span_ids: [id('evidence-span', number)], disposition: 'resolved',
      review_state: 'PROPOSED', revisions: [{ candidate_id: id('candidate', number),
        occurrence_id: id('occurrence', number), revision_id: id('revision', number),
        proposed_value: { event_date: `2025-09-0${number}`, actors: ['Metsera'],
          description: `Event ${number}` } }] })) };
  const loaded = { state: 'READY', ordinary_analysis_job_id: jobId,
    analysis_run_id: id('analysis-run', 1), analysis_snapshot_id: id('analysis-snapshot', 1),
    result: projection };
  const secret = 'test-only-private-review-secret';
  const credentials = `Basic ${Buffer.from(`ben:${secret}`).toString('base64')}`;
  const env = { VERCEL_ENV: 'preview', STORYLINES_REVIEWER_CREDENTIALS_JSON:
    JSON.stringify([{ login: 'ben', reviewer_id: 'reviewer-ben', secret }]) };
  let scopeReads = 0;
  let fullDraftReads = 0;
  let anchoredDraftReads = 0;
  let resultProviderCalls = 0;
  let fastScopeReader = null;
  const handler = createOrdinaryReadingHandler({ env,
    servingProvider: () => ({
      ...(fastScopeReader ? { readBackgroundRecordScope: fastScopeReader } : {}),
      readDraft: async () => { fullDraftReads += 1; return structuredClone(loaded); },
      readDraftWithMeetingAnchors: async () => {
        anchoredDraftReads += 1;
        return { ...structuredClone(loaded), meeting_anchors: { anchors: [], source_links: [] } };
      }
    }),
    resultProvider: () => { resultProviderCalls += 1; return {
      async read({ storyline_release_id }) {
        const reviewed = structuredClone(loaded);
        reviewed.result.scope_kind = 'STORYLINE_RELEASE';
        reviewed.result.read_scope = { storyline_release_id };
        reviewed.result.release = {};
        reviewed.result.facts = reviewed.result.proposals.map(proposal => ({
          candidate_id: proposal.candidate_id, revision_id: proposal.revisions[0].revision_id,
          occurrence_id: proposal.revisions[0].occurrence_id, concept_id: proposal.concept_id,
          value: proposal.value, evidence_span_ids: proposal.evidence_span_ids }));
        reviewed.result.proposals = [];
        return reviewed;
      }, async readBackgroundRecordScope() {
      scopeReads += 1;
      return { state: 'READY', ordinary_analysis_job_id: jobId,
        analysis_run_id: loaded.analysis_run_id, analysis_snapshot_id: loaded.analysis_snapshot_id,
        result: scope() };
    } }; } });
  const response = { headers: {}, setHeader(key, value) { this.headers[key] = value; },
    status(value) { this.statusCode = value; return this; }, json(value) { this.body = value; return this; } };
  await handler({ method: 'GET', headers: { authorization: credentials },
    query: { job_id: jobId, timeline_scope: 'background' } }, response);
  assert.equal(response.statusCode, 200);
  assert.equal(scopeReads, 1);
  assert.equal(anchoredDraftReads, 1);
  assert.equal(fullDraftReads, 0);
  assert.equal(response.body.result.groups.length, 1);
  assert.equal(response.body.result.timeline_scope.outside_background_record_count, 1);
  const repeated = { ...response, body: null, statusCode: null };
  await handler({ method: 'GET', headers: { authorization: credentials },
    query: { job_id: jobId, timeline_scope: 'background' } }, repeated);
  assert.equal(repeated.statusCode, 200);
  assert.equal(resultProviderCalls, 1);
  assert.equal(scopeReads, 2);

  const reviewedResponse = { ...response, body: null, statusCode: null };
  await handler({ method: 'GET', headers: { authorization: credentials }, query: {
    job_id: jobId, timeline_scope: 'background', storyline_release_id: id('storyline-release', 1)
  } }, reviewedResponse);
  assert.equal(reviewedResponse.statusCode, 200);
  assert.equal(reviewedResponse.body.result.groups.length, 1);
  assert.equal(reviewedResponse.body.result.read_scope.storyline_release_id, id('storyline-release', 1));
  assert.equal(scopeReads, 3);
  fastScopeReader = async () => ({ state: 'READY', ordinary_analysis_job_id: jobId,
    analysis_run_id: loaded.analysis_run_id, analysis_snapshot_id: loaded.analysis_snapshot_id,
    result: scope() });
  const fastResponse = { ...response, body: null, statusCode: null };
  await handler({ method: 'GET', headers: { authorization: credentials },
    query: { job_id: jobId, timeline_scope: 'background' } }, fastResponse);
  assert.equal(fastResponse.statusCode, 200);
  assert.deepEqual(fastResponse.body, response.body);
  assert.equal(scopeReads, 3, 'pinned draft membership must not reopen the full package');
  fastScopeReader = async () => { throw Error('CORRUPT_PINNED_BYTES'); };
  const refused = { ...response, body: null, statusCode: null };
  await handler({ method: 'GET', headers: { authorization: credentials },
    query: { job_id: jobId, timeline_scope: 'background' } }, refused);
  assert.equal(refused.statusCode, 503);
  assert.equal(scopeReads, 3, 'corrupt pinned bytes must not trigger a fallback');
});
