'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { CHECKED_PROPOSAL_RESPONSE_PROFILE: profile } = require('../lib/storylines/phase2-checked-proposal-response-profile');
const { DISCLOSURE_PROCESS_PROFILE: historical } = require('../lib/storylines/phase2-disclosure-profile');
const { validateProcessValueForProfile: validate } = require('../lib/storylines/process-profile-runtime');

const passages = [
  { source_unit_id: 'source-unit:c2f3f81f9a02754a8546e19181981cf0ef83be894f06ef7ba1c8db4bb7d6905b',
    quotation: 'Following that call, on October 10, 2020, Marvell and Inphi entered into an amended and restated mutual non-disclosure agreement, which included both a mutual employee non-solicitation provision and a 180-day standstill provision binding on Marvell that automatically terminates in the event a third party enters into an agreement to purchase, or' },
  { source_unit_id: 'source-unit:02abd89579f3fcaba1514d2573f11f61ff60246e19c206d2c3c12ca1c31d4f71',
    quotation: 'commences a tender offer for, or acquires, at least 20% of outstanding Inphi Shares or a substantial portion of Inphi’s assets.' }
];
const standstill = 'A 180-day standstill provision binding on Marvell that automatically terminates in the event a third party enters into an agreement to purchase, or commences a tender offer for, or acquires, at least 20% of outstanding Inphi Shares or a substantial portion of Inphi’s assets.';
const retained = path.resolve(__dirname, '../.extract-runs/inphi-full-source-review-20261019');

test('paired KCS NDA terms fit beneath signing without turning a conditional trigger into another event', () => {
  const trigger = 'The restrictions would terminate in the event any person acquired or became the owner of, or entered into a definitive agreement to acquire or become the owner of, more than 50% of the outstanding voting securities of KCS or assets of KCS representing more than 50% of its consolidated earning power.';
  const cases = [
    { date: '2020-12-04', party: 'Party A', name: 'confidentiality agreement', historical_fit: 'UNCERTAIN' },
    { date: '2020-12-09', party: 'CPRL', name: 'mutual confidentiality agreement', historical_fit: 'SUPPORTED' }
  ];
  const original = JSON.stringify(cases);
  for (const row of cases) {
    const value = { signing_date: row.date, relative_time: null, parties: ['KCS', row.party],
      agreement_name: row.name,
      conditions: [`Customary standstill restrictions on ${row.party}.`, trigger],
      related_event_references: [] };
    assert.deepEqual(validate(profile, 'process.signing', value), value);
    assert.equal(value.conditions[1], trigger);
    assert.equal(Object.hasOwn(value, 'actual_end_at'), false);
    assert.equal(Object.hasOwn(value, 'termination_date'), false);
  }
  assert.equal(JSON.stringify(cases), original);
  assert.match(profile.concepts['exclusivity.termination'].semantics, /actual termination/);
});

const kcsComparison = path.resolve(__dirname,
  '../.extract-runs/kcs-candidate-source-review-attempt2-20261019/standstill-granularity-comparison.json');
test('the paired KCS term comparison retains exact sources, signing links and different historical verdicts',
  { skip: !fs.existsSync(kcsComparison) }, () => {
    const bytes = fs.readFileSync(kcsComparison);
    const receipt = JSON.parse(bytes);
    assert.deepEqual(receipt.cases.map(c => c.concept_fit.state), ['UNCERTAIN', 'SUPPORTED']);
    assert.deepEqual(receipt.cases[0].value.conditions, receipt.cases[1].value.conditions);
    for (const row of receipt.cases) {
      assert.equal(row.value.related_event_references[0].concept_id, 'process.signing');
      assert.ok(row.evidence.quotation.includes('which restrictions would terminate in the event'));
      const condition = row.value.conditions[0].replace(/^The restrictions/, 'which restrictions').replace(/\.$/, '');
      assert.ok(row.evidence.quotation.includes(condition));
      assert.equal(row.evidence.verification_state, 'EXACT_UNIQUE_MATCH');
    }
    assert.equal(receipt.historical_results_changed, false);
    assert.equal(receipt.acceptance, false);
    assert.deepEqual(fs.readFileSync(kcsComparison), bytes);
  });

test('the two prospective source fragments are exact unique quotations from retained Inphi units',
  { skip: !fs.existsSync(path.join(retained, 'prepared.json')) }, () => {
    const prepared = require(path.join(retained, 'prepared.json'));
    const store = require(path.join(retained, 'runtime/lib/storylines/phase1a-store'))
      .createFilePhase1AStore({ directory: path.resolve(__dirname,
        '../.extract-runs/inphi-marvell-2020-source-evaluation-yxLSxI/analysis'), readOnly: true });
    const snapshot = store.getSnapshot(prepared.snapshot_id);
    for (const passage of passages) {
      const source = snapshot.source_units.find(unit => unit.source_unit_id === passage.source_unit_id);
      assert.equal(source.text.split(passage.quotation).length - 1, 1);
    }
    const original = snapshot.candidates.find(candidate => candidate.candidate_id ===
      'candidate:6c0e50183ee6df65f82933a705410b5304c4636ed574481bd7183584dca1a69c');
    assert.deepEqual(original.value.conditions, []);
    assert.equal(snapshot.extraction_profile.version, '2.1.0');
  });

test('prospective NDA signing retains the complete cross-page conditional term in an existing field', () => {
  assert.equal(profile.version, '2.6.0');
  const value = { signing_date: 'October 10, 2020', relative_time: 'Following that call',
    parties: ['Marvell', 'Inphi'], agreement_name: 'amended and restated mutual non-disclosure agreement',
    conditions: ['A mutual employee non-solicitation provision', standstill], related_event_references: [] };
  assert.deepEqual(validate(profile, 'process.signing', value), value);
  assert.deepEqual(historical.concepts['process.signing'].value_schema.conditions,
    profile.concepts['process.signing'].value_schema.conditions);
  assert.equal(passages.length, 2);
  assert.match(passages[0].quotation, /purchase, or$/);
  assert.match(passages[1].quotation, /^commences a tender offer/);
  for (const text of ['180-day', 'binding on Marvell', 'enters into an agreement to purchase',
    'commences a tender offer', 'or acquires', 'at least 20%', 'or a substantial portion']) {
    assert.ok(standstill.includes(text));
  }
});

test('a conditional NDA trigger is not proof of realised exclusivity termination', () => {
  assert.match(profile.concepts['exclusivity.termination'].semantics, /actual termination/);
  assert.equal(passages.some(p => /actually terminated|was terminated/.test(p.quotation)), false);
  const invented = { termination_date: 'October 10, 2020', parties: ['Marvell', 'Inphi'],
    agreement_reference: null, prior_scheduled_end_at: null, actual_end_at: 'October 10, 2020',
    prior_scheduled_duration: null };
  // Shape validation cannot decide whether a conditional event happened.
  assert.deepEqual(validate(profile, 'exclusivity.termination', invented), invented);
  const prospectiveReview = { source_supported: false, reason: 'Conditional NDA term, not actual exclusivity termination',
    model_review: false, qualification: false, acceptance: false };
  assert.equal(prospectiveReview.source_supported, false);
  assert.equal(prospectiveReview.qualification, false);
});

test('current exclusivity entry preserves its end but cannot carry the disclosed restriction without a schema change', () => {
  const value = { entered_date: 'October 10, 2020', parties: ['Marvell', 'Inphi'],
    related_bid_reference: null, scheduled_end_at: 'November 3, 2020', scheduled_duration: null };
  const condition = 'Inphi would not solicit or participate in discussions with any third party regarding a potential strategic transaction through November 3, 2020.';
  assert.deepEqual(validate(profile, 'exclusivity.entered', value), value);
  assert.equal(Object.hasOwn(profile.concepts['exclusivity.entered'].value_schema, 'conditions'), false);
  assert.throws(() => validate(profile, 'exclusivity.entered', { ...value, conditions: [condition] }));
  assert.equal(Object.hasOwn(historical.concepts['exclusivity.entered'].value_schema, 'conditions'), false);
});
