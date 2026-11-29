'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { createOrdinaryAnalysisResultFixture } = require('./helpers/ordinary-analysis-result-fixture');
const api = require('../lib/server/ordinary-analysis-result-package');
const { contentId } = require('../lib/storylines/phase0-analysis');
const { RECENT_MEETING_OCCURRENCE_PROCESS_PROFILE: extractionProfile } = require('../lib/storylines/phase2-recent-meeting-occurrence-profile');
const { DEVELOPMENT_SIXTEEN_SOURCE_AUDIT_PROFILE: sourceAuditProfile } = require('../lib/server/ordinary-analysis-profile-resolver');
const good = 'The offer represented (a 22% premium to closing price and a 20.5% premium to VWAP) and included a dividend.';
const bad = 'The offer represented (a 22% premium to closing price and a 20.5% premium to VWAP (May 6) and May 7) and included cash.';
test('job1.8 package1.4 retains complete new proof and original held comparison on cold reopen', async t => {
  const sourceText = `${good} ${bad}`;
  const saved = await createOrdinaryAnalysisResultFixture(t, {
    extractionProfile, sourceAuditProfile, extractionPromptVersion: '1.5.0',
    assessmentPartition: 'DEVELOPMENT', roleSourceSelection: true,
    roleSourceSelectionVersion: 'ordinary-role-source-selection/2',
    candidateProofProcessing: { version: 'reported-occurrence-candidate-disposition/1', mode: 'DEVELOPMENT' },
    sourceText, extractionCandidateFactory: request => request.source_unit.text === sourceText
      ? [false, true].map(invalid => {
        const text = invalid ? bad : good;
        const value = { calculation_kind: 'PREMIUM', subject: 'Reported premium', inputs: [], formula: null,
          result_amount: '20.5', result_unit: 'PERCENT', result_currency: null, result_basis: null,
          conversion_inputs: [], conversion_formula: null, result_origin: 'SOURCE_REPORTED', related_event_references: [],
          reported_result_text: text,
          reported_result_clause: invalid ? 'a 20.5% premium to VWAP (May 6)' : 'a 20.5% premium to VWAP)',
          reported_comparison_text: invalid ? 'VWAP (May 6)' : 'VWAP)' };
        return { concept_id: 'process.consideration_calculation', value, quotation: text,
          field_evidence: Object.fromEntries(Object.keys(value).map(key => [key,
            { origin: 'CURRENT_EVIDENCE', evidence_span_ids: [] }])) };
      }) : [],
    sourceAuditFindingFactory: finding => ({ ...finding, concept_fit: { ...finding.concept_fit, state: 'SUPPORTED' } })
  });
  assert.equal(saved.job.schema, 'storylines-ordinary-analysis-job/1.8.0');
  const outputDirectory = path.join(saved.root, 'recent-package');
  const receipt = await api.prepareOrdinaryAnalysisResultPackage({ job: saved.job,
    sourceDirectory: saved.sourceDirectory, outputDirectory, extractionProfile, sourceAuditProfile });
  assert.equal(receipt.schema, api.RECENT_MEETING_RESULT_PACKAGE_SCHEMA);
  assert.equal(receipt.files.length, 5);
  const calls = saved.provider.callCount;
  const input = { job: saved.job, directory: outputDirectory, receipt, extractionProfile, sourceAuditProfile };
  const opened = await api.reopenOrdinaryAnalysisResultPackageWithArtifact(input);
  const candidates = opened.verified_artifact.snapshot.candidates;
  assert.equal(candidates.length, 2);
  assert.equal(candidates[0].reported_result_proof.schema, 'canonical-reported-result-occurrence-proof/2');
  assert.equal(candidates[0].disposition, 'resolved');
  assert.equal(candidates[1].disposition, 'review_queue');
  assert.match(candidates[1].disposition_reason, /PARENTHESIS_END/);
  assert.equal(candidates[1].reported_result_proof, undefined);
  assert.equal(saved.provider.callCount, calls);
  for (const schema of [api.PROOF_RESULT_PACKAGE_SCHEMA, api.REGISTERED_RESULT_PACKAGE_SCHEMA]) {
    const { receipt_id, ...body } = { ...receipt, schema };
    const altered = { ...body, receipt_id: contentId('ordinary-analysis-result-package-receipt', body) };
    await assert.rejects(api.reopenOrdinaryAnalysisResultPackage({ ...input, receipt: altered }), /RESULT_PACKAGE_JOB_MISMATCH/);
  }
  assert(!JSON.stringify(opened.verified_artifact.projection).includes('raw_proposal'));
});
