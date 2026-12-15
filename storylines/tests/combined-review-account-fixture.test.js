'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { contentId } = require('../lib/storylines/phase0-analysis');
const { sha256 } = require('../lib/storylines/utf8-coordinates');
const { classifyOrdinaryBackgroundRecordScope }
  = require('../lib/storylines/ordinary-background-record-scope');
const { assertStorylineReleaseEntry }
  = require('../lib/storylines/read-scope');
const { createCombinedFactAccount }
  = require('../lib/server/combined-fact-account');
const { createCombinedReviewAccountFixture }
  = require('./helpers/combined-review-account-fixture');

test('combined review fixture seals one exact Background range before review', async t => {
  const fixture = await createCombinedReviewAccountFixture(t);
  const { snapshot, background_range: range, canonical_bytes: bytes } = fixture;
  const snapshotBody = structuredClone(snapshot);
  delete snapshotBody.analysis_snapshot_id;
  assert.equal(snapshot.analysis_snapshot_id, contentId('analysis-snapshot', snapshotBody));
  const manifestBody = structuredClone(snapshot.section_manifest);
  delete manifestBody.section_manifest_id;
  assert.equal(snapshot.section_manifest.section_manifest_id,
    contentId('ordered-section-manifest', manifestBody));
  assert.deepEqual(snapshot.source_scope, {
    state: 'PARTIAL',
    basis: 'SELECTED_STRUCTURAL_RANGES',
    whole_filing_complete: false,
    document_id: snapshot.section_manifest.document_id,
    selected_source_unit_ids: snapshot.section_manifest.units.map(row => row.source_unit_id),
    selected_ranges: [range]
  });
  assert.deepEqual(snapshot.section_manifest.ranges, [range]);
  assert.equal(range.text_sha256, sha256(bytes.subarray(range.start_byte, range.end_byte)));
  assert.equal(fixture.document.canonical_sha256, sha256(bytes));
  assert.equal(fixture.document.canonical_byte_derivation.canonical_byte_length, bytes.length);
  assert.deepEqual(fixture.background_scope,
    classifyOrdinaryBackgroundRecordScope({ analysis_snapshot: snapshot }));
  assert.deepEqual(fixture.earlier.release_entry.state.analysis_snapshot, snapshot);
  assert.deepEqual(fixture.later.release_entry.state.analysis_snapshot, snapshot);
});

test('combined review fixture uses genuine accepted review and authored lineage', async t => {
  const fixture = await createCombinedReviewAccountFixture(t);
  const earlier = assertStorylineReleaseEntry(fixture.earlier.release_entry,
    fixture.earlier.release.storyline_release_id);
  const later = assertStorylineReleaseEntry(fixture.later.release_entry,
    fixture.later.release.storyline_release_id);
  assert.equal(fixture.accepted_reviewed_fact.review_state, 'ACCEPTED');
  assert.equal(fixture.added_lawyer_fact.effect, 'ADD_MISSING_FACT');
  assert.equal(fixture.added_lawyer_fact.review_state, 'ACCEPTED');
  assert.equal(fixture.corrected_lawyer_fact.effect, 'REVISE_AUTHORED_FACT');
  assert.equal(fixture.corrected_lawyer_fact.prior_lawyer_fact_id,
    fixture.added_lawyer_fact.lawyer_fact_id);
  assert.equal(fixture.corrected_lawyer_fact.prior_authored_revision_id,
    fixture.added_lawyer_fact.authored_revision_id);
  assert.equal(fixture.earlier.release.parent_release_id, null);
  assert.equal(fixture.later.release.parent_release_id,
    fixture.earlier.release.storyline_release_id);
  assert.deepEqual(earlier.reviewed.accepted_lawyer_facts.map(row => row.lawyer_fact_id),
    [fixture.added_lawyer_fact.lawyer_fact_id]);
  assert.deepEqual(later.reviewed.accepted_lawyer_facts.map(row => row.lawyer_fact_id),
    [fixture.corrected_lawyer_fact.lawyer_fact_id]);
  assert.equal(fixture.earlier.public_read_scope.scope_kind, 'STORYLINE_RELEASE');
  assert.equal(fixture.later.public_read_scope.scope_kind, 'STORYLINE_RELEASE');
  assert(!JSON.stringify([fixture.added_lawyer_fact, fixture.corrected_lawyer_fact])
    .includes('Metsera'));
  assert.equal(fixture.added_lawyer_fact.value.meeting_label, 'The board met');
  assert.equal(fixture.corrected_lawyer_fact.value.meeting_label,
    'The board met and discussed several paths.');
});

test('each release exposes exact public evidence and complete combined-account input', async t => {
  const fixture = await createCombinedReviewAccountFixture(t);
  for (const selected of [fixture.earlier, fixture.later]) {
    assert.deepEqual(selected.analysis_snapshot, fixture.snapshot);
    assert.equal(selected.reviewed_snapshot.analysis_snapshot_id,
      fixture.snapshot.analysis_snapshot_id);
    assert.equal(selected.trust_envelope.analysis_snapshot_id,
      fixture.snapshot.analysis_snapshot_id);
    assert(selected.canonical_bytes.equals(fixture.canonical_bytes));
    assert.deepEqual(selected.combined_account_input.read_scope, selected.public_read_scope);
    assert.deepEqual(selected.combined_account_input.snapshot, fixture.snapshot);
    assert.deepEqual(selected.combined_account_input.background_scope, fixture.background_scope);
    assert.deepEqual(selected.combined_account_input.evidence_catalog, selected.evidence_catalog);
    assert.deepEqual(selected.combined_account_input.review_entry, selected.release_entry);
    assert(selected.combined_account_input.canonical_bytes.equals(fixture.canonical_bytes));
    assert.deepEqual(selected.evidence_catalog.map(row => row.evidence_span_id),
      selected.public_read_scope.evidence_span_ids);
    for (const evidence of selected.evidence_catalog) {
      assert.deepEqual(evidence.read_scope, {
        storyline_release_id: selected.release.storyline_release_id
      });
      assert.equal(evidence.quotation,
        fixture.canonical_bytes.subarray(evidence.start_byte, evidence.end_byte).toString('utf8'));
      assert(fixture.background_scope.background_range.source_unit_ids
        .includes(evidence.source_unit_id));
    }
  }
});

test('both reviewed releases run through the combined fact account end to end', async t => {
  const fixture = await createCombinedReviewAccountFixture(t);
  const earlier = createCombinedFactAccount(fixture.earlier.combined_account_input);
  const later = createCombinedFactAccount(fixture.later.combined_account_input);
  assert.equal(earlier.held_records.length, 0);
  assert.equal(later.held_records.length, 0);
  assert.deepEqual(earlier.records.map(row => row.record_ref.record_kind),
    ['REVIEWED_FACT', 'LAWYER_AUTHORED_FACT']);
  assert.deepEqual(later.records.map(row => row.record_ref.record_kind),
    ['REVIEWED_FACT', 'REVIEWED_FACT', 'LAWYER_AUTHORED_FACT']);
  assert(earlier.records.every(row => row.checks.human.state === 'ACCEPTED'));
  assert(later.records.every(row => row.checks.human.state === 'ACCEPTED'));
  assert.equal(earlier.records.find(row => row.record_ref.record_kind === 'LAWYER_AUTHORED_FACT')
    .record_ref.record_id, fixture.added_lawyer_fact.lawyer_fact_id);
  assert.equal(later.records.find(row => row.record_ref.record_kind === 'LAWYER_AUTHORED_FACT')
    .record_ref.record_id, fixture.corrected_lawyer_fact.lawyer_fact_id);
});
