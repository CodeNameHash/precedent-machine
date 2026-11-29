'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { createFilePhase1AStore } = require('../lib/storylines/phase1a-store');

const directory = path.resolve(__dirname,
  '../.extract-runs/combined-product-metsera-20260913/analysis');
const runId = 'model-run:396da87b5835efd91c08b08ebef908a6fb03a355a4250a61334f7b3dfc878494';
const groupId = 'structural-group:a553f142fe9b56c4d73bfd2335744a288f1d0f3129679af25c16a920edab09cf';

test('saved Pfizer proposal retains economics, qualifications and linked signing conditions',
  { skip: !fs.existsSync(directory) }, () => {
    const state = createFilePhase1AStore({ directory, readOnly: true }).exportLegacyState();
    const run = state.model_runs[runId];
    assert(run, 'The recorded extraction must exist, not a substitute fixture');
    const group = run.request.groups.find(row => row.structural_group.structural_group_id === groupId);
    const output = run.response.output.group_outputs.find(row => row.structural_group_id === groupId).output;
    const candidates = output.candidates;
    const proposals = candidates.filter(row => row.concept_id === 'bid.proposal');
    assert.equal(proposals.length, 1);
    const proposal = proposals[0];
    assert.equal(proposal.value.bidder, 'Pfizer');
    assert.equal(proposal.value.proposal_date, '2025-08-11');
    assert.equal(proposal.value.source_binding_characterisation, 'non-binding');
    for (const term of ['Up to $39.00', '$34.00 in cash', 'non-tradeable', 'up to $5.00', 'milestones', 'specified deadlines']) {
      assert(proposal.value.consideration.includes(term), term);
    }
    const calculation = candidates.find(row => row.concept_id === 'process.consideration_calculation');
    assert.equal(calculation.value.result_amount, '39.00');
    assert.equal(calculation.value.result_origin, 'SOURCE_REPORTED');
    assert.deepEqual(calculation.value.inputs.map(row => row.amount), ['34.00', '5.00']);
    assert.equal(calculation.value.inputs[1].payment_timing, 'CONTINGENT');
    const condition = candidates.find(row => row.candidate_ref === 'pfizer_support_condition');
    assert(condition.value.conditions.some(text => text.includes('condition to signing')));
    assert(condition.value.disclosed_position.includes('ARCH Venture Partners'));
    assert(condition.value.disclosed_position.includes('Validae Health, L.P.'));
    for (const row of [calculation, condition]) {
      assert(row.value.related_event_references.some(ref =>
        ref.kind === 'GROUP_CANDIDATE' && ref.candidate_ref === proposal.candidate_ref));
    }
    for (const candidate of candidates) {
      const owner = group.source_units.find(unit => unit.source_unit_id === candidate.source_unit_id);
      assert.equal(owner.text.split(candidate.quotation).length - 1, 1);
      for (const keys of Object.values(candidate.field_evidence)) {
        for (const key of keys) {
          const evidence = output.evidence_definitions[key];
          assert(evidence, key);
          for (const citation of evidence.citations || []) {
            const unit = group.source_units.find(item => item.source_unit_id === citation.source_unit_id);
            assert(unit);
            assert.equal(unit.text.split(citation.quotation).length - 1, 1);
          }
          for (const id of evidence.evidence_span_ids || []) {
            const prior = group.available_earlier_source_evidence.find(item => item.evidence.evidence_span_id === id);
            assert(prior);
            assert.notEqual(prior.evidence_role, 'CONTEXT_ONLY');
            assert.equal(createHash('sha256').update(prior.evidence.quotation).digest('hex'), prior.evidence.quotation_sha256);
          }
        }
      }
    }
  });
