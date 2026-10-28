const test = require('node:test');
const assert = require('node:assert/strict');
const fixture = require('./fixtures/qts-proposal-response-reference.json');
const { contentId } = require('../lib/storylines/phase0-analysis');
const { prepareProposalResponseAssessment: prepare, recordProposalResponseAssessment: record,
  assertProposalResponseAssessment: replay } = require('../lib/storylines/proposal-response-assessment');
const input = () => structuredClone({ decision: fixture.decision, bid: fixture.prior_bid, source_units: fixture.assessment_source_units });
function reseal(candidate) {
  const fields = ['concept_id', 'value', 'document_id', 'source_unit_id', 'evidence', 'producer_model_run_id', 'extraction_profile_id', 'extraction_profile_version', 'field_evidence'];
  candidate.candidate_id = contentId('candidate', Object.fromEntries(fields.map(k => [k, candidate[k]])));
}
function response(request, outcome = 'CONDITIONAL_REFUSAL') {
  return { provider: 'OFFLINE_SYNTHETIC', model: 'test-only', parameters: { test: true },
    usage: { input_tokens: 0, output_tokens: 0, cost_usd: 0 }, output: {
      request_digest: request.request_digest, decision_candidate_id: request.decision.candidate_id,
      bid_candidate_id: request.bid.candidate_id, outcome,
      explanation: 'The response requires $78 and continuing dividends before discussions continue. Other terms remain open.',
      evidence_span_ids: request.output_contract.evidence_span_ids } };
}
test('exact saved QTS evidence prepares a separate assessment without accepting or changing candidates', () => {
  const data = input(), before = structuredClone(data), request = prepare(data);
  assert.equal(request.prompt_template.version, '1.1.0');
  assert.match(request.prompt_template.text, /Return every evidence_span_id listed in output_contract/);
  assert.equal(request.output_contract.evidence_span_ids.length, 4);
  const assessment = record({ ...data, request, response: response(request), reviewed_at: '2026-10-19T12:00:00.000Z' });
  assert.deepEqual(data, before);
  assert.equal(data.decision.value.proposal_response_category, null);
  assert.equal(assessment.automatic_application, false);
  assert.equal(assessment.human_acceptance, false);
  assert.equal(assessment.recording_provider_calls, 0);
  assert.ok(Object.isFrozen(assessment.response.output));
  assert.equal(replay({ ...data, request, assessment }), assessment);
  const changed = structuredClone(assessment); changed.response.output.outcome = 'OUTRIGHT_REJECTION';
  assert.throws(() => replay({ ...data, request, assessment: changed }), /PROPOSAL_ASSESSMENT_/);
});
test('foreign bid, missing or unchecked reference, altered quote and sparse source arrays refuse', () => {
  for (const change of [
    d => { d.bid.value.bidder = 'Foreign bidder'; },
    d => { d.decision.value.related_event_references = []; reseal(d.decision); },
    d => { d.decision.value.related_event_references.find(r => r.concept_id === 'bid.proposal').kind = 'PRIOR_CONTEXT'; reseal(d.decision); },
    d => { d.decision.evidence.quotation += ' changed'; reseal(d.decision); },
    d => { d.source_units[0].text += ' changed'; },
    d => { d.source_units = new Array(1); d.source_units.extra = 'not a source'; }
  ]) { const data = input(); change(data); assert.throws(() => prepare(data)); }
});
test('selected page fragments cannot prove absence of refusal or promote concern without complete scope', () => {
  const data = input(), request = prepare(data);
  assert.equal(request.source_scope, 'SELECTED_UNITS_ONLY_NO_ABSENCE_PROOF');
  assert.match(request.scope_instruction, /UNCERTAIN/);
  assert.throws(() => record({ ...data, request, response: response(request, 'CONCERN_WITHOUT_REJECTION'),
    reviewed_at: '2026-10-19T12:00:00.000Z' }), /COMPLETE_SCOPE_NOT_PROVEN/);
  assert.throws(() => record({ ...data, request, response: response(request, 'OUTRIGHT_REJECTION'),
    reviewed_at: '2026-10-19T12:00:00.000Z' }), /COMPLETE_SCOPE_NOT_PROVEN/);
  assert.match(request.scope_instruction, /omitted continuation.*unless/);
  assert.equal(record({ ...data, request, response: response(request, 'UNCERTAIN'),
    reviewed_at: '2026-10-19T12:00:00.000Z' }).response.output.outcome, 'UNCERTAIN');
});

test('coherently relabelled source-unit and evidence identities are refused', () => {
  const data = input();
  const oldId = data.decision.source_unit_id;
  const unit = data.source_units.find(u => u.source_unit_id === oldId);
  unit.source_unit_id = 'source-unit:' + 'a'.repeat(64);
  data.decision.source_unit_id = unit.source_unit_id;
  data.decision.evidence.source_unit_id = unit.source_unit_id;
  const { evidence_span_id, ...body } = data.decision.evidence;
  data.decision.evidence.evidence_span_id = contentId('evidence-span', body);
  reseal(data.decision);
  assert.throws(() => prepare(data), /SOURCE_ID_CHANGED/);
  const changed = input();
  changed.bid.evidence.evidence_span_id = 'evidence-span:' + 'b'.repeat(64);
  reseal(changed.bid);
  Object.assign(changed.decision.value.related_event_references.find(r => r.concept_id === 'bid.proposal'),
    { candidate_id: changed.bid.candidate_id, evidence_span_id: changed.bid.evidence.evidence_span_id });
  reseal(changed.decision);
  assert.throws(() => prepare(changed), /EVIDENCE_ID_CHANGED/);
});
test('changed request, wrong outcome evidence, missing provenance and invalid usage refuse', () => {
  const data = input(), request = prepare(data);
  for (const change of [r => { r.output.request_digest += 'x'; },
    r => { r.output.bid_candidate_id = r.output.decision_candidate_id; },
    r => { r.output.evidence_span_ids = []; }, r => { r.output.explanation = ''; },
    r => { r.output.evidence_span_ids = r.output.evidence_span_ids.slice(0, 2); },
    r => { r.parameters = {}; }, r => { r.usage.input_tokens = -1; }]) {
    const result = structuredClone(response(request)); change(result);
    assert.throws(() => record({ ...data, request, response: result, reviewed_at: '2026-10-19T12:00:00.000Z' }));
  }
  const changed = structuredClone(request); changed.scope_instruction = 'Assume complete';
  assert.throws(() => record({ ...data, request: changed, response: response(request), reviewed_at: '2026-10-19T12:00:00.000Z' }), /REQUEST_CHANGED/);
});
