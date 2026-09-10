'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const { contentId } = require('../lib/storylines/phase0-analysis');
const { modelRequestDigest } = require('../lib/storylines/phase1a-model-provider');
const recorded = require('./fixtures/phase2-recorded-constellation-projection-count.json');

const priorCssLoader = require.extensions['.css'];
require.extensions['.css'] = module => { module.exports = new Proxy({}, {
  get: (_target, key) => String(key)
}); };
const { ProcessValueList, processConceptTitle } = require('../components/storylines/ReadScopeView');
if (priorCssLoader) require.extensions['.css'] = priorCssLoader;
else delete require.extensions['.css'];

function sha256(value) {
  return crypto.createHash('sha256').update(value).digest('hex');
}

test('recorded Constellation count is the two Board-directed projection sets for Centerview', () => {
  const { candidate, source_unit: sourceUnit, original_bundle_source_unit: bundleSourceUnit,
    completed_model_record: modelRun } = recorded;
  assert.equal(candidate.candidate_id,
    'candidate:30566fb415b8c8131d2a38f2eec0e8eb3dab042e9fdd6e80a98b1645c601dea6');
  assert.equal(modelRun.model_run_id,
    'model-run:a5f7fca705cb92bde4759859e8191952b52e0643dddb95a80eb0c06ced3664ff');

  assert.deepEqual(recorded.development_scope, {
    kind: 'SELECTED_PARAGRAPH', source_unit_index: 41,
    included_source_unit_ids: [sourceUnit.source_unit_id],
    whole_background_section_complete: false, whole_filing_complete: false
  });
  assert.equal(recorded.count_scope,
    'BOARD_DIRECTED_SETS_FOR_CENTERVIEW_FAIRNESS_ANALYSES_NOT_TOTAL_HISTORICAL_REVISIONS');
  assert.equal(recorded.use, 'DEVELOPMENT_RECORDED_NOT_LEGALLY_ADJUDICATED');
  assert.equal(recorded.human_adjudication, 'NO_HUMAN_ADJUDICATION');
  assert.equal(recorded.acceptance_state, 'NOT_ACCEPTED');
  assert.equal(recorded.qualification_eligibility, 'INELIGIBLE_FOR_QUALIFICATION');
  assert.equal(recorded.source_audit_state, 'NOT_RUN');
  assert.equal(recorded.other_response_proposals, 'RECORDED_NOT_ENDORSED');
  assert.deepEqual(Object.fromEntries(Object.entries(bundleSourceUnit)
    .filter(([key]) => key !== 'paragraph_ref')), sourceUnit);

  assert.equal(modelRequestDigest(modelRun.request), modelRun.request_digest);
  assert.equal(contentId('model-response', modelRun.response), modelRun.response_digest);
  const stableModelRun = {
    analysis_run_id: modelRun.analysis_run_id,
    purpose: modelRun.purpose,
    request_digest: modelRun.request_digest,
    response_digest: modelRun.response_digest,
    prompt_template_digest: modelRun.prompt_template_digest,
    extraction_profile_version: modelRun.extraction_profile_version,
    source_unit_digest: modelRun.source_unit_digest,
    status: modelRun.status,
    response: modelRun.response
  };
  assert.equal(contentId('model-run', stableModelRun), modelRun.model_run_id);
  assert.deepEqual(modelRun.request.source_unit, sourceUnit);

  const candidateBody = {
    concept_id: candidate.concept_id,
    value: candidate.value,
    document_id: candidate.document_id,
    source_unit_id: candidate.source_unit_id,
    evidence: candidate.evidence,
    producer_model_run_id: candidate.producer_model_run_id,
    extraction_profile_id: candidate.extraction_profile_id,
    extraction_profile_version: candidate.extraction_profile_version,
    field_evidence: candidate.field_evidence
  };
  assert.equal(contentId('candidate', candidateBody), candidate.candidate_id);
  assert.equal(candidate.concept_id, 'projection.version_count');
  assert.equal(candidate.value.disclosure_date, '2021-05-26');
  assert.equal(candidate.value.preparer, 'members of management');
  assert.equal(candidate.value.version_count, 2);
  assert.equal(candidate.value.count_basis,
    'Two sets of projections directed for use by Centerview, identical except for one adjustment in the second case to assumptions relating to the timing of launch.');

  const start = candidate.evidence.start_byte - sourceUnit.start_byte;
  const end = candidate.evidence.end_byte - sourceUnit.start_byte;
  const sourceBytes = Buffer.from(sourceUnit.text, 'utf8');
  assert.equal(sourceBytes.subarray(start, end).toString('utf8'), candidate.evidence.quotation);
  assert.equal(sha256(candidate.evidence.quotation), candidate.evidence.quotation_sha256);
  assert.equal(sha256(sourceUnit.text), sourceUnit.text_sha256);
  assert.equal(sourceBytes.length, sourceUnit.end_byte - sourceUnit.start_byte);
  for (const evidence of candidate.supporting_evidence) {
    assert.equal(evidence.source_unit_id, sourceUnit.source_unit_id);
    assert.equal(evidence.document_id, sourceUnit.document_id);
    assert.ok(evidence.start_byte >= sourceUnit.start_byte);
    assert.ok(evidence.end_byte <= sourceUnit.end_byte);
    assert.equal(sourceBytes.subarray(evidence.start_byte - sourceUnit.start_byte,
      evidence.end_byte - sourceUnit.start_byte).toString('utf8'), evidence.quotation);
    assert.equal(sha256(evidence.quotation), evidence.quotation_sha256);
  }
  assert.match(candidate.evidence.quotation,
    /directed representatives of Centerview to use two sets of projections/);
  assert.match(candidate.evidence.quotation,
    /identical except that the second case was subject to one adjustment .* timing of launch/);

  const responseCounts = modelRun.response.output.candidates.filter(row =>
    row.concept_id === 'projection.version_count');
  assert.equal(responseCounts.length, 1);
  const { related_event_reference: responseReference, ...responseCount } = responseCounts[0].value;
  const { related_event_reference: savedReference, ...savedCount } = candidate.value;
  assert.deepEqual(responseCount, savedCount);
  assert.deepEqual(responseReference, {
    kind: 'SOURCE_ANCHOR', concept_id: 'governance.decision',
    quotation: candidate.supporting_evidence[0].quotation
  });
  assert.equal(savedReference.kind, 'SOURCE_ANCHOR');
  assert.equal(savedReference.concept_id, 'governance.decision');
  assert.equal(savedReference.evidence_span_id, candidate.supporting_evidence_span_ids[0]);
  assert.equal(responseCounts[0].quotation, candidate.evidence.quotation);

  const markup = renderToStaticMarkup(React.createElement('article', null,
    React.createElement('h3', null, processConceptTitle(candidate.concept_id, candidate.value)),
    React.createElement(ProcessValueList, {
      conceptId: candidate.concept_id, value: candidate.value,
      checkedReferences: [{ field: 'related_event_reference', index: 0,
        concept_id: savedReference.concept_id, evidence_span_id: savedReference.evidence_span_id }]
    })));
  assert.match(markup, /Disclosed projection versions/);
  assert.match(markup, /version count/);
  assert.match(markup, />2</);
  assert.match(markup, /count basis/);
  assert.match(markup, /Two sets of projections directed for use by Centerview/);
  assert.match(markup, /timing of launch/);
});
