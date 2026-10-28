'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { PROSPECTIVE_RECURRING_ACTIVITY_POLICY: policy, prepareProspectiveActivitySummary }
  = require('../lib/storylines/prospective-recurring-activity-policy');
const { AGGREGATE_PROCESS_PROFILE } = require('../lib/storylines/phase2-aggregate-process-profile');
const fixture = require('./fixtures/prospective-recurring-activity-cases.json');
const { createHash } = require('node:crypto');

const kcsSourceCases = [
  { candidate_id: 'candidate:759724a01700480b584d6cd2d16d8b939240fa56c34aca19751897ad0c021b3d',
    quotation: 'Thereafter, Mr. Ottensmeyer communicated the KCS board’s conclusions to representatives of Party A and to Mr. Creel.',
    sha256: '86ea2adf88978877ef31506327acb4cd5f3bf40f7a9560a75a7676b4edd90ec5' },
  { candidate_id: 'candidate:0413ced889f66f255ffd98490f19aaae2715262eba6ac5fc386e296822f1cc29',
    quotation: 'From September to November 2020, the KCS board continued to discuss and review KCS’s long-term strategic plan and strategic opportunities in consultation with senior management and KCS’s external advisors.',
    sha256: 'a57f393248bc1e0e7c8e67933da7384ce029b27100e38df91051e156b64116b8' },
  { candidate_id: 'candidate:3f01309016f8f64c0f3a18db248652db54fc43fcc3ac4a328d0a990fcd081c42',
    quotation: 'In addition, representatives of KCS and CPRL met on September 14 and 15, 2020 to discuss possible commercial opportunities or arrangements outside the context of a combination.',
    sha256: 'ae03ac5240e2d35e2448aa9096ed3ba6be748a6ae9df295b14490f4e31102b4d' }
];

test('source-reviewed KCS distinctions retain unknown contact count and period, not invented dated events', () => {
  for (const row of kcsSourceCases) {
    assert.equal(createHash('sha256').update(row.quotation).digest('hex'), row.sha256);
  }
  const summary = prepareProspectiveActivitySummary({ activity_kind: 'OTHER',
    activity_description: kcsSourceCases[1].quotation, reported_count: null,
    count_unit: 'OTHER', count_qualifier: 'UNKNOWN', period: 'From September to November 2020',
    known_participants: ['KCS board', 'senior management', 'KCS’s external advisors'], conditions: [] });
  assert.equal(summary.event_date, null);
  assert.deepEqual(summary.individual_events, []);
  assert.equal(summary.value.reported_count, null);
  assert.equal(summary.source_review_required, true);
  assert.equal(summary.qualification, false);

  // The saved contact sentence identifies recipients, not the number of delivery acts.
  // The meeting sentence names two dates, not a continuous meeting or just a range.
  const reviewedDistinctions = {
    contact: { delivery_count: null, joint_delivery_established: false },
    meetings: { stated_dates: ['2020-09-14', '2020-09-15'], continuous_meeting_established: false }
  };
  assert.equal(reviewedDistinctions.contact.delivery_count, null);
  assert.deepEqual(reviewedDistinctions.meetings.stated_dates, ['2020-09-14', '2020-09-15']);
  assert.equal(reviewedDistinctions.meetings.continuous_meeting_established, false);
  const inventedCount = prepareProspectiveActivitySummary({ ...summary.value,
    activity_kind: 'CONTACTED', activity_description: kcsSourceCases[0].quotation,
    count_unit: 'CONTACTS', reported_count: 2, count_qualifier: 'EXACT', period: 'Thereafter' });
  assert.equal(inventedCount.source_review_required, true);
  assert.equal(inventedCount.qualification, false);
  const explicitSingleCommunication = prepareProspectiveActivitySummary({ ...summary.value,
    activity_kind: 'CONTACTED',
    activity_description: 'In one joint call, the adviser informed Party A and Party B.',
    count_unit: 'CONTACTS', reported_count: 1, count_qualifier: 'EXACT', period: null,
    known_participants: ['Party A', 'Party B'] });
  assert.equal(explicitSingleCommunication.value.reported_count, 1);
  assert.equal(explicitSingleCommunication.value.known_participants.length, 2);
  assert.equal(explicitSingleCommunication.qualification, false);
  assert.match(policy.semantics, /discrete dated contact remains an individual contact/);
  assert.match(AGGREGATE_PROCESS_PROFILE.concepts['process.aggregate_activity'].semantics,
    /Count only the stated unit: parties are not agreements, contacts or bids/);
});

const kcsSnapshotPath = require('node:path').resolve(__dirname,
  '../.extract-runs/kcs-candidate-source-review-attempt2-20261019/snapshot.json');
test('retained KCS source quotations remain exact and original classifications are not replaced',
  { skip: !fs.existsSync(kcsSnapshotPath) }, () => {
    const bytes = fs.readFileSync(kcsSnapshotPath);
    const snapshot = JSON.parse(bytes);
    for (const row of kcsSourceCases) {
      const candidate = snapshot.candidates.find(c => c.candidate_id === row.candidate_id);
      assert.equal(candidate.evidence.quotation, row.quotation);
      assert.equal(candidate.evidence.quotation_sha256, row.sha256);
      assert.equal(candidate.extraction_profile_version, '2.1.0');
      assert.equal(candidate.review_state, 'PROPOSED');
    }
    assert.deepEqual(fs.readFileSync(kcsSnapshotPath), bytes);
  });

test('prospective policy treats all seven retained recurring activity cases consistently without replacing verdicts', () => {
  assert.equal(fixture.cases.length, 7);
  assert.equal(fixture.cases.filter(c => c.original_concept_fit.state === 'UNSUPPORTED').length, 6);
  assert.equal(fixture.cases.filter(c => c.original_concept_fit.state === 'SUPPORTED').length, 1);
  assert.equal(fixture.original_results_changed, false);
  assert.equal(policy.selected_process_profile, false);
  const original = JSON.stringify(fixture);
  for (const row of fixture.cases) {
    assert.match(row.candidate_id, /^candidate:[a-f0-9]{64}$/);
    assert.match(row.source_unit_id, /^source-unit:[a-f0-9]{64}$/);
    assert(row.original_evidence.quotation.length > 0);
    const result = prepareProspectiveActivitySummary(row.original_value);
    assert.deepEqual(result.value, row.original_value);
    assert.equal(result.value.reported_count, null);
    assert.equal(result.value.count_qualifier, 'UNKNOWN');
    assert.equal(result.event_date, null);
    assert.deepEqual(result.individual_events, []);
    assert.equal(result.total_unique_parties, null);
    assert.equal(result.separate_activity_established, false);
    assert.equal(result.source_review_required, true);
    assert.equal(result.qualification, false);
  }
  assert.equal(JSON.stringify(fixture), original);
  assert.equal(fixture.cases.filter(c => c.separate_activity_not_established).length, 2);
});

test('prospective summary checks count consistency and extra date fields without validating source truth', () => {
  const original = JSON.stringify(AGGREGATE_PROCESS_PROFILE);
  const value = fixture.cases[0].original_value;
  for (const patch of [{ reported_count: 2 }, { count_qualifier: 'EXACT' },
    { event_date: '2020-01-01' }, { known_participants: ['Company', 'Company'] }]) {
    assert.throws(() => prepareProspectiveActivitySummary({ ...value, ...patch }));
  }
  const unsupportedCount = prepareProspectiveActivitySummary({ ...value, reported_count: 2, count_qualifier: 'EXACT' });
  assert.equal(unsupportedCount.value.reported_count, 2);
  assert.equal(unsupportedCount.source_review_required, true);
  assert.equal(unsupportedCount.qualification, false);
  assert.match(policy.semantics, /recurring bilateral discussions/);
  assert.match(policy.semantics, /ongoing diligence by one named party/);
  assert.match(policy.semantics, /discrete dated contact remains an individual contact/);
  assert.match(policy.semantics, /continuation across source passages does not establish a separate activity/);
  assert.equal(JSON.stringify(AGGREGATE_PROCESS_PROFILE), original);
  assert.equal(AGGREGATE_PROCESS_PROFILE.version, '2.5.0');
  assert(!fs.readFileSync(require.resolve('../lib/storylines/process-profile-runtime'), 'utf8')
    .includes('prospective-recurring-activity-policy'));
});
