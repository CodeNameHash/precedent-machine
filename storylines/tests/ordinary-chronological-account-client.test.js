'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

require.extensions['.css'] = module => { module.exports = {}; };
const { loadOrdinaryChronologicalAccountPage }
  = require('../lib/client/ordinary-analysis-client');
const { appendChronologicalAccountPage, assertChronologicalInspectionPage }
  = require('../components/storylines/ScopedSaleProcessView');
const { appendChronologicalOccurrencePage }
  = require('../components/storylines/ChronologicalDealAccount');
const { assertOrdinaryChronologicalAccountPage, selectOrdinaryChronologicalAccountPage,
  selectOrdinaryChronologicalOccurrencePage }
  = require('../lib/server/ordinary-chronological-account-pages');

const id = (kind, number) => `${kind}:${number.toString(16).padStart(64, '0')}`;
const jobId = id('ordinary-analysis-job', 1);
const runId = id('analysis-run', 2);
const snapshotId = id('analysis-snapshot', 3);

function account() {
  const dated = Array.from({ length: 21 }, (_row, index) => ({
    occurrence_id: id('occurrence', index + 10),
    timing: { state: 'EXACT_DATE', field: 'meeting_date',
      label: `2025-09-${String(index + 1).padStart(2, '0')}`,
      sort_key: `2025-09-${String(index + 1).padStart(2, '0')}` },
    date: `2025-09-${String(index + 1).padStart(2, '0')}`,
    records: [{ record_id: id('candidate', index + 50), record_kind: 'DRAFT_PROPOSAL',
      concept_id: 'meeting.occurrence',
      value: { meeting_date: `2025-09-${String(index + 1).padStart(2, '0')}`,
        meeting_label: `Board meeting ${index + 1}` },
      evidence_span_ids: [id('evidence-span', index + 90)],
      occurrence_id: id('occurrence', index + 10),
      selected_revision_id: id('revision', index + 130), later_revisions: [],
      review_state: 'PROPOSED', qualification: 'UNQUALIFIED', exception_state: null,
      automation_outcome: 'EXCLUDED' }]
  }));
  return { schema: 'storylines-ordinary-chronological-account/1.0.0',
    scope_kind: 'ANALYSIS_RUN', read_scope: { analysis_run_id: runId },
    transaction_id: 'transaction:test', analysis_snapshot_id: snapshotId,
    record_count: 21, occurrence_count: 21,
    coverage: { status: 'COMPLETE', source_gaps_present: false,
      source_scope: null, qualification: 'UNQUALIFIED_DRAFT' },
    dated_occurrences: dated, uncertain_occurrences: [] };
}

function envelope(result) {
  return { status: 'ready', ordinary_analysis_job_id: jobId,
    analysis_run_id: runId, analysis_snapshot_id: snapshotId, result };
}

function reply(body, status = 200) {
  return { status, json: async () => structuredClone(body) };
}

test('browser loader selects bounded account and occurrence pages with exact query identity', async () => {
  const projected = account();
  const first = selectOrdinaryChronologicalAccountPage(projected);
  const second = selectOrdinaryChronologicalAccountPage(projected, first.next_cursor);
  const calls = [];
  const loadedFirst = await loadOrdinaryChronologicalAccountPage({ jobId, fetcher: async url => {
    calls.push(url); return reply(envelope(first));
  } });
  assert.deepEqual(loadedFirst.result, first);
  const loadedSecond = await loadOrdinaryChronologicalAccountPage({ jobId,
    cursor: first.next_cursor, fetcher: async url => {
      calls.push(url); return reply(envelope(second));
    } });
  const complete = appendChronologicalAccountPage(loadedFirst.result, loadedSecond.result);
  assert.equal(complete.occurrences.length, 21);
  assert.equal(complete.next_cursor, null);
  const occurrenceId = first.occurrences[0].occurrence_id;
  const detail = selectOrdinaryChronologicalOccurrencePage(projected, occurrenceId);
  await loadOrdinaryChronologicalAccountPage({ jobId, occurrenceId, fetcher: async url => {
    calls.push(url); return reply(envelope(detail));
  } });
  assert.equal(calls[0], `/api/storylines/analysis-result?job_id=${encodeURIComponent(jobId)}&account_page=1`);
  assert.match(calls[1], /account_cursor=ordinary-chronological-account-page-cursor%3A/);
  assert.match(calls[2], new RegExp(`occurrence_id=${encodeURIComponent(occurrenceId)}`));
});

test('browser loader and assembler reject rebound, private and out-of-sequence pages', async () => {
  const projected = account();
  const first = selectOrdinaryChronologicalAccountPage(projected);
  const second = selectOrdinaryChronologicalAccountPage(projected, first.next_cursor);
  const occurrenceId = first.occurrences[0].occurrence_id;
  const detail = selectOrdinaryChronologicalOccurrencePage(projected, occurrenceId);
  for (const changed of [
    { ...envelope(first), ordinary_analysis_job_id: id('ordinary-analysis-job', 999) },
    envelope({ ...first, reviewer_id: 'private' }),
    envelope({ ...first, coverage: null }),
    envelope({ ...first, occurrences: first.occurrences.map((row, index) => index === 0
      ? { ...row, timing: { ...row.timing, sort_key: '2025-99-99' } } : row) }),
    envelope({ ...first, occurrences: first.occurrences.map((row, index) => index === 0
      ? { ...row, unexpected: true } : row) }),
    envelope({ ...first, next_cursor: null }),
    envelope(detail)
  ]) {
    await assert.rejects(loadOrdinaryChronologicalAccountPage({ jobId,
      fetcher: async () => reply(changed) }), /ORDINARY_CHRONOLOGICAL_ACCOUNT_PAGE_INVALID/);
  }
  const wrongDetail = structuredClone(detail);
  wrongDetail.occurrence_id = id('occurrence', 999);
  await assert.rejects(loadOrdinaryChronologicalAccountPage({ jobId, occurrenceId,
    fetcher: async () => reply(envelope(wrongDetail)) }),
  /ORDINARY_CHRONOLOGICAL_ACCOUNT_PAGE_INVALID/);
  for (const mutate of [
    row => { row.occurrence_id = id('occurrence', 998); },
    row => { row.selected_revision_id = 'not-a-revision'; },
    row => { row.later_revisions = [{}]; }
  ]) {
    const forged = structuredClone(detail);
    mutate(forged.records[0]);
    await assert.rejects(loadOrdinaryChronologicalAccountPage({ jobId, occurrenceId,
      fetcher: async () => reply(envelope(forged)) }),
    /ORDINARY_CHRONOLOGICAL_ACCOUNT_PAGE_INVALID/);
  }
  await assert.rejects(loadOrdinaryChronologicalAccountPage({ jobId,
    cursor: first.next_cursor, fetcher: async () => reply(envelope({ ...second,
      next_cursor: first.next_cursor })) }), /ORDINARY_CHRONOLOGICAL_ACCOUNT_PAGE_INVALID/);
  for (const changed of [{ ...detail, total_records: 2 }, { ...detail, next_cursor:
    `ordinary-chronological-occurrence-page-cursor:${'f'.repeat(64)}` }]) {
    await assert.rejects(loadOrdinaryChronologicalAccountPage({ jobId, occurrenceId,
      fetcher: async () => reply(envelope(changed)) }),
    /ORDINARY_CHRONOLOGICAL_ACCOUNT_PAGE_INVALID/);
  }
  assert.throws(() => appendChronologicalAccountPage(first, { ...second, cursor: null }),
    /ORDINARY_CHRONOLOGICAL_ACCOUNT_PAGE_INVALID/);
  assert.throws(() => appendChronologicalOccurrencePage(detail,
    { ...detail, cursor: detail.next_cursor, start_ordinal: detail.records.length,
      total_records: detail.total_records + 1 }),
  /ORDINARY_CHRONOLOGICAL_ACCOUNT_PAGE_INVALID/);
  for (const changed of [{ ...first, coverage: null }, { ...first, next_cursor: null },
    { ...second, next_cursor: first.next_cursor }, { ...first,
    occurrences: first.occurrences.map((row, index) => index === 0
      ? { ...row, timing: { ...row.timing, sort_key: '2025-99-99' } } : row) },
    { ...detail, total_records: 2 },
    { ...detail, next_cursor:
      `ordinary-chronological-occurrence-page-cursor:${'f'.repeat(64)}` },
    { ...detail, records: detail.records.map((row, index) => index === 0
      ? { ...row, later_revisions: [{}] } : row) }]) {
    assert.throws(() => assertOrdinaryChronologicalAccountPage(changed),
      /ORDINARY_CHRONOLOGICAL_ACCOUNT_PAGE_INVALID/);
  }
});

test('lazy Inspection remains bound to the draft account run and snapshot', () => {
  const projected = account();
  const accountPage = selectOrdinaryChronologicalAccountPage(projected);
  const page = { analysis_run_id: runId, analysis_snapshot_id: snapshotId,
    result: { analysis_snapshot_id: snapshotId, read_scope: { analysis_run_id: runId } } };
  assert.equal(assertChronologicalInspectionPage(page, accountPage), page);
  for (const changed of [{ ...page, analysis_run_id: id('analysis-run', 999) },
    { ...page, analysis_snapshot_id: id('analysis-snapshot', 999) },
    { ...page, result: { ...page.result,
      read_scope: { analysis_run_id: id('analysis-run', 999) } } }]) {
    assert.throws(() => assertChronologicalInspectionPage(changed, accountPage),
      /ORDINARY_CHRONOLOGICAL_ACCOUNT_PAGE_INVALID/);
  }
});

test('an oversized saved record keeps its occurrence identity and moves full reading to Inspection', () => {
  const projected = account();
  const occurrence = projected.dated_occurrences[0];
  occurrence.records[0].value.meeting_label = 'x'.repeat(300000);
  projected.dated_occurrences = [occurrence];
  projected.record_count = 1;
  projected.occurrence_count = 1;
  const page = selectOrdinaryChronologicalAccountPage(projected);
  assert.equal(page.occurrences.length, 1);
  assert.equal(page.occurrences[0].occurrence_id, occurrence.occurrence_id);
  assert.equal(page.occurrences[0].lead, null);
  assert.ok(Buffer.byteLength(JSON.stringify(page), 'utf8') <= 250000);
  const detail = selectOrdinaryChronologicalOccurrencePage(projected,
    occurrence.occurrence_id);
  assert.equal(detail.records.length, 1);
  assert.deepEqual(detail.records[0], {
    record_id: occurrence.records[0].record_id, record_kind: 'DRAFT_PROPOSAL',
    concept_id: 'meeting.occurrence', occurrence_id: occurrence.occurrence_id,
    selected_revision_id: occurrence.records[0].selected_revision_id,
    review_state: 'PROPOSED', qualification: 'UNQUALIFIED', exception_state: null,
    automation_outcome: 'EXCLUDED', value: null, evidence_span_ids: [],
    later_revisions: [], inspection_required: true
  });
  assert.ok(Buffer.byteLength(JSON.stringify(detail), 'utf8') <= 250000);
});

test('summary keeps a material condition stated only by a second record in one occurrence', () => {
  const projected = account();
  const occurrence = projected.dated_occurrences[0];
  occurrence.records.push({ ...structuredClone(occurrence.records[0]),
    record_id: id('candidate', 999), selected_revision_id: id('revision', 999),
    concept_id: 'governance.decision', value: { decision_date: '2025-09-01',
      relative_time: null, decision_body: 'Board', decision_action: 'Proceed',
      subject: 'Transaction', conditions: ['Only if financing is available.'] } });
  projected.dated_occurrences = [occurrence];
  projected.record_count = 2;
  projected.occurrence_count = 1;
  const page = selectOrdinaryChronologicalAccountPage(projected);
  assert.equal(page.occurrences[0].record_count, 2);
  assert.deepEqual(page.occurrences[0].qualifiers,
    [{ field: 'conditions', text: 'Only if financing is available.' }]);
  assert.equal(page.occurrences[0].summary_requires_details, false);
});

test('browser loader retains the exact selected reviewed release scope', async () => {
  const projected = account();
  const releaseId = id('storyline-release', 777);
  projected.scope_kind = 'STORYLINE_RELEASE';
  projected.read_scope = { storyline_release_id: releaseId };
  projected.coverage.qualification = 'REVIEWED_RELEASE';
  const page = selectOrdinaryChronologicalAccountPage(projected);
  let selectedUrl = null;
  const loaded = await loadOrdinaryChronologicalAccountPage({ jobId,
    storylineReleaseId: releaseId, fetcher: async url => {
      selectedUrl = url; return reply(envelope(page));
    } });
  assert.deepEqual(loaded.result.read_scope, { storyline_release_id: releaseId });
  assert.match(selectedUrl, new RegExp(`storyline_release_id=${encodeURIComponent(releaseId)}`));
  await assert.rejects(loadOrdinaryChronologicalAccountPage({ jobId,
    storylineReleaseId: id('storyline-release', 778), fetcher: async () => reply(envelope(page)) }),
  /ORDINARY_CHRONOLOGICAL_ACCOUNT_PAGE_INVALID/);
});
