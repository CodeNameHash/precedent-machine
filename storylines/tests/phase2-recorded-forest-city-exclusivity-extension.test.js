'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const { contentId } = require('../lib/storylines/phase0-analysis');
const { modelRequestDigest } = require('../lib/storylines/phase1a-model-provider');
const recorded = require('./fixtures/phase2-recorded-forest-city-exclusivity-extension.json');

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

test('recorded Forest City result keeps the March 1 exclusivity extension distinct and scoped', () => {
  const { candidate, source_unit: sourceUnit, original_bundle_source_unit: bundleSourceUnit,
    completed_model_record: modelRun } = recorded;
  assert.equal(candidate.candidate_id,
    'candidate:c15f9e2ea7fb768748897b5640eca982caadb1822824c1e1215fa05cade9d36c');
  assert.equal(modelRun.model_run_id,
    'model-run:d3b075b454eae2393380e52edf55a8e5d50d884cc298bfae54dc0563fb62245b');
  assert.equal(recorded.source_audit_state, 'NOT_RUN');

  assert.deepEqual(recorded.development_scope, {
    kind: 'SELECTED_PARAGRAPH', source_unit_index: 116,
    included_source_unit_ids: [sourceUnit.source_unit_id],
    whole_background_section_complete: false, whole_filing_complete: false
  });
  assert.equal(recorded.use, 'DEVELOPMENT_RECORDED_NOT_LEGALLY_ADJUDICATED');
  assert.equal(recorded.human_adjudication, 'NO_HUMAN_ADJUDICATION');
  assert.equal(recorded.acceptance_state, 'NOT_ACCEPTED');
  assert.equal(recorded.qualification_eligibility, 'INELIGIBLE_FOR_QUALIFICATION');
  assert.equal(recorded.other_response_proposals, 'RECORDED_NOT_ENDORSED');
  assert.deepEqual(Object.fromEntries(Object.entries(bundleSourceUnit)
    .filter(([key]) => key !== 'paragraph_ref')), sourceUnit);
  assert.equal(bundleSourceUnit.paragraph_ref.paragraph_id,
    'source-paragraph:68ac25b6163effcfd5dccb92bf132109079a89e79c1a08665ca42c2ca5369ba2');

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
  assert.equal(candidate.concept_id, 'exclusivity.extension');
  assert.deepEqual(candidate.value, {
    extension_date: 'March 1, 2018', parties: ['Brookfield', 'us'],
    agreement_reference: null, prior_scheduled_end_at: null,
    scheduled_end_at: 'March 9, 2018'
  });

  const start = candidate.evidence.start_byte - sourceUnit.start_byte;
  const end = candidate.evidence.end_byte - sourceUnit.start_byte;
  const sourceBytes = Buffer.from(sourceUnit.text, 'utf8');
  assert.equal(sourceBytes.subarray(start, end).toString('utf8'), candidate.evidence.quotation);
  assert.equal(sha256(candidate.evidence.quotation), candidate.evidence.quotation_sha256);
  assert.equal(sha256(sourceUnit.text), sourceUnit.text_sha256);
  assert.match(candidate.evidence.quotation,
    /On March 1, 2018, .*initial transaction committee approved the extension of the Exclusivity Period to March 9, 2018\./);

  const responseExtensions = modelRun.response.output.candidates.filter(row =>
    row.concept_id === 'exclusivity.extension');
  assert.equal(responseExtensions.length, 1);
  assert.deepEqual(responseExtensions[0].value, candidate.value);
  assert.equal(responseExtensions[0].quotation, candidate.evidence.quotation);
  assert.ok(modelRun.response.output.candidates.some(row => row.concept_id === 'governance.decision'
    && row.value.decision_date === 'February 21, 2018'));
  assert.ok(modelRun.response.output.unresolved_references.some(row => row.reference_text === 'us'));

  const markup = renderToStaticMarkup(React.createElement('article', null,
    React.createElement('h3', null, processConceptTitle(candidate.concept_id, candidate.value)),
    React.createElement(ProcessValueList, {
      conceptId: candidate.concept_id, value: candidate.value, checkedReferences: []
    })));
  assert.match(markup, /Exclusivity extension/);
  assert.match(markup, /March 1, 2018/);
  assert.match(markup, /March 9, 2018/);
  assert.match(markup, /Brookfield/);
  assert.match(markup, />us</);
  assert.match(markup, /agreement reference/);
  assert.match(markup, /prior scheduled end at/);
});
