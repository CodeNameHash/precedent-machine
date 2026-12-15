'use strict';
const { skipWithoutLocalRun } = require('./helpers/local-artefacts');

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const { priorProposalEvent }
  = require('../lib/storylines/lawyer-proposal-comparison');
const { CHECKED_PROPOSAL_RESPONSE_PROFILE }
  = require('../lib/storylines/phase2-checked-proposal-response-profile');
const { validateProcessValueForProfile }
  = require('../lib/storylines/process-profile-runtime');
const { QTS_SUPPLEMENT_STRUCTURAL_RANGE_PROFILE }
  = require('../lib/storylines/process-structural-range-profiles');
const { fixture: semanticReviewFixture }
  = require('./helpers/combined-semantic-review-fixture');
const { importCombinedSemanticReview, projectCombinedSemanticFacts }
  = require('../lib/server/combined-semantic-review');
const { prepare: prepareNarrativeFixture }
  = require('../scripts/experiments/prepare-narrative-support-review.cjs');
const { recordNarrativeSupportReview }
  = require('../lib/storylines/narrative-support-review');
const { prepareSemanticInputs, buildSemanticPackage, rankSemanticMatches }
  = require('../lib/server/combined-semantic-retrieval');
const { createSemanticEncoderIdentity, encodeSemanticVector, createSemanticQueryVector }
  = require('../lib/storylines/ordinary-analysis-semantic-search');

const semanticIndexPath = '.extract-runs/combined-product-metsera-20260913/'
  + 'combined-search-versions/ad83d5678e45b3e4ad693ef863695bdfa9b46db8c9470b71754d94918fdbf396/'
  + 'search-index.json';
const inphiAuditPath = path.resolve(__dirname, '../.extract-runs/'
  + 'inphi-ordinary214-audit27-20261020-v2/registry/intake/'
  + '7d2f750640528fa469ea536d709002bf53dfa84f1fe5050c8990f5bce0f003f0/'
  + 'source/analysis/candidate-source-audit.json');

const digest = text => crypto.createHash('sha256').update(text).digest('hex');
const proposalEvent = (id, party, start, end = start, terms = []) => ({
  id,
  date: { precision: start === end ? 'DAY' : 'RANGE', start, end, label: start },
  card: { kind: 'proposal', partyLabel: 'FROM', party, terms }
});

test('a proposal range retains its conditions but cannot produce a point-date comparison', () => {
  const prior = proposalEvent('prior', 'Party A', '2025-09-01');
  const current = proposalEvent('current', 'Party A', '2025-09-03', '2025-09-05', [
    { label: 'CONDITION', value: 'Subject to confirmatory diligence.' }
  ]);
  const before = structuredClone(current);
  const selected = priorProposalEvent(current, [prior, current]);
  assert.equal(selected.status, 'AMBIGUOUS_PRIOR');
  assert.equal(selected.prior_event, null);
  assert.deepEqual(current, before);
  assert.equal(current.card.terms[0].value, 'Subject to confirmatory diligence.');
});

test('changed bidder aliases do not merge without a prepared origin identity', () => {
  const exactPrior = proposalEvent('exact-prior', 'Party A', '2025-09-01');
  const alias = proposalEvent('alias', 'Alpha Acquisition LLC', '2025-09-02');
  const current = proposalEvent('current', 'Party A', '2025-09-03');
  const selected = priorProposalEvent(current, [exactPrior, alias, current]);
  assert.equal(selected.status, 'PRIOR_AVAILABLE');
  assert.equal(selected.prior_event.id, exactPrior.id);
  assert.deepEqual(selected.candidate_event_ids, [exactPrior.id]);
  assert.match(selected.selection_basis, /REQUIRES_PREPARED_ORIGIN_CHECK/);
});

test('a filing supplement amendment and an amended agreement stay in separate domains', () => {
  const filingRange = QTS_SUPPLEMENT_STRUCTURAL_RANGE_PROFILE.ranges[0];
  assert.equal(filingRange.scope_role, 'SUPPLEMENT_UPDATE');
  assert.equal(filingRange.range_key, 'BACKGROUND_AMENDMENT');
  assert.equal(Object.hasOwn(filingRange, 'agreement_name'), false);

  const agreement = {
    signing_date: '2020-10-10',
    relative_time: 'Following that call',
    parties: ['Marvell', 'Inphi'],
    agreement_name: 'amended and restated mutual non-disclosure agreement',
    conditions: ['A mutual employee non-solicitation provision.'],
    related_event_references: []
  };
  assert.deepEqual(validateProcessValueForProfile(
    CHECKED_PROPOSAL_RESPONSE_PROFILE, 'process.signing', agreement), agreement);
  assert.throws(() => validateProcessValueForProfile(
    CHECKED_PROPOSAL_RESPONSE_PROFILE, 'process.signing', filingRange));
});

test('a field conflict masks only the disputed fields', () => {
  const fixture = semanticReviewFixture();
  const review = importCombinedSemanticReview(fixture);
  const output = projectCombinedSemanticFacts({
    ...fixture, review, expected_review_id: review.review_id
  });
  const engagement = output.records.find(row =>
    row.record_ref.concept_id === 'adviser.engagement');
  const fee = output.records.find(row => row.record_ref.concept_id === 'adviser.fee');
  assert.equal(engagement.safe_value.disclosed_role, null);
  assert.equal(engagement.safe_value.engagement_date, null);
  assert.equal(engagement.safe_value.adviser, 'BofA');
  assert.deepEqual(engagement.safe_value.conditions, ['Expense reimbursement.']);
  assert.equal(fee.safe_value.amount, '10000000');
});

test('one mixed-support narrative sentence remains atomic and keeps the draft unaccepted', (t) => {
  if (skipWithoutLocalRun(t, '.extract-runs/phase1c-preview-parent-v9.json')) return;
  const proof = prepareNarrativeFixture();
  const revision = proof.state.narrative_revisions[proof.request.narrative_revision_id];
  const generated = proof.state.narrative_revisions[revision.parent_narrative_revision_id];
  const facts = generated.narrative_input.facts;
  const mixed = revision.assertions[1];
  const response = {
    request_digest: proof.request.request_digest,
    provider: 'synthetic-test-only',
    model: 'not-a-model-call',
    parameters: { synthetic: true },
    usage: { input_tokens: 0, output_tokens: 0, cost_usd: 0 },
    output: {
      assertion_checks: revision.assertions.map(row => ({
        assertion_id: row.assertion_id,
        outcome: row.assertion_id === mixed.assertion_id ? 'UNCERTAIN' : 'SUPPORTED',
        explanation: row.assertion_id === mixed.assertion_id
          ? 'The date is supported, but the combined basis statement is not fully established.'
          : 'Synthetic development-regression result.',
        references: structuredClone(row.references)
      })),
      fact_coverage: facts.map(fact => {
        const assertionIds = revision.assertions.filter(row => row.references.some(ref =>
          ref.occurrence_id === fact.occurrence_id)).map(row => row.assertion_id);
        return {
          occurrence_id: fact.occurrence_id,
          revision_id: fact.revision_id,
          outcome: assertionIds.includes(mixed.assertion_id) ? 'UNCERTAIN' : 'COVERED',
          assertion_ids: assertionIds,
          evidence_span_ids: [...fact.evidence_span_ids],
          explanation: assertionIds.includes(mixed.assertion_id)
            ? 'The mixed sentence needs review as one assertion.'
            : 'Synthetic development-regression coverage.'
        };
      })
    }
  };
  const assessment = recordNarrativeSupportReview({
    state: proof.state,
    request: proof.request,
    response,
    reviewed_at: '2026-10-18T23:00:00.000Z'
  });
  assert.equal(assessment.response.output.assertion_checks.find(row =>
    row.assertion_id === mixed.assertion_id).outcome, 'UNCERTAIN');
  assert.equal(proof.state.narrative_revisions[revision.narrative_revision_id].support_status, 'DRAFT');
  assert.equal(assessment.human_acceptance, false);
  assert.equal(assessment.publication, false);
});

test('a high semantic score cannot turn a wrong-concept result into an accepted fact', async (t) => {
  if (skipWithoutLocalRun(t, semanticIndexPath)) return;
  const semanticIndex = require(path.join('..', semanticIndexPath));
  const input = prepareSemanticInputs(semanticIndex);
  const wrong = input.entries.find(row =>
    row.kind === 'SAVED_FACT' && row.record_ref.concept_id === 'adviser.fee');
  assert.ok(wrong);
  const encoder = createSemanticEncoderIdentity({ model: 'test-only-wrong-concept', dimensions: 2 });
  const provider = {
    encoder,
    async encode(texts) {
      return texts.map(text => ({
        text,
        text_sha256: digest(text),
        encoder_identity_digest: encoder.encoder_identity_digest,
        vector: encodeSemanticVector(text === wrong.text ? [1, 0] : [0, 1], encoder)
      }));
    }
  };
  const semanticPackage = await buildSemanticPackage({ index: semanticIndex, provider });
  const queryVector = createSemanticQueryVector({
    text: 'What cash merger consideration was offered?', encoder, vector: [1, 0]
  });
  const matches = rankSemanticMatches({
    index: semanticIndex, semanticPackage, queryVector, kind: 'SAVED_FACT', limit: 1
  });
  assert.equal(matches.results[0].id, wrong.id);
  assert.equal(matches.results[0].record_ref.concept_id, 'adviser.fee');
  assert.equal(matches.results[0].score, 1);
  assert.equal(matches.fact_acceptance, false);
  assert.match(matches.limitation, /does not verify an answer/);
});

test('processing commentary stays unsupported while financial content keeps literal support', (t) => {
  if (skipWithoutLocalRun(t, path.relative(path.resolve(__dirname, '..'), inphiAuditPath))) return;
  const registry = JSON.parse(fs.readFileSync(inphiAuditPath, 'utf8'));
  const audit = Object.values(registry.audits)[0];
  const commentary = audit.field_support_assessments.find(row =>
    row.candidate_id === 'candidate:69150f68a0b4fd8e8ce43fb743ae42c7603a17e8cd9f9ede0475911abb0e470f');
  const financial = audit.field_support_assessments.find(row =>
    row.candidate_id === 'candidate:88c9538594cc798abbd6b8969bc4308adb73baae7064578d0c3f161242a2ed16');
  assert.equal(commentary.evidence_state, 'PARTIAL');
  assert.deepEqual(commentary.field_support.find(row => row.json_pointer === '/conditions/2'), {
    json_pointer: '/conditions/2', origin: 'UNSUPPORTED', evidence_span_ids: []
  });
  assert.match(commentary.concept_fit.reason, /unsupported processing commentary/);
  assert.equal(financial.evidence_state, 'SUPPORTED');
  for (const pointer of ['/result_amount', '/result_currency', '/inputs/0/amount', '/inputs/1/amount']) {
    const support = financial.field_support.find(row => row.json_pointer === pointer);
    assert.equal(support.origin, 'CANDIDATE_QUOTATION');
    assert.ok(support.evidence_span_ids.length > 0);
  }
});
