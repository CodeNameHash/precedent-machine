'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {createHash}=require('node:crypto');
const {verifyPacket,evaluate}=require('../scripts/experiments/run-context-support-development.cjs');
const {resolveProcessValuesForProfile}=require('../lib/storylines/process-profile-runtime');
const {verifyQuotation}=require('../lib/storylines/phase1a-analysis');
const base=path.resolve(__dirname,'../.extract-runs/kcs-qts-context-support-development-execution-20261018');
const review=JSON.parse(fs.readFileSync(path.join(base,'source-review.json')));
const hash=b=>createHash('sha256').update(b).digest('hex');
function load(id){
  const recorded=review.cases.find(c=>c.case_id===id),bytes=fs.readFileSync(path.join(base,id,'response.json'));
  assert.equal(hash(bytes),recorded.response_sha256);
  assert.equal(hash(fs.readFileSync(path.join(base,id,'native-final.txt'))),recorded.native_final_sha256);
  const request=JSON.parse(fs.readFileSync(path.join(__dirname,'../.extract-runs/kcs-qts-context-support-development-20261018-v2',id+'.request.json')));
  assert.equal(hash(request.source_unit.text),recorded.source_sha256);
  const output=JSON.parse(bytes).output;
  assert.equal(evaluate(output,request).mechanical_checks,'PASS');
  assert.equal(recorded.source_review,'FAIL');
  return {request,output,recorded};
}
test('KCS saved output fixes context-only citations but retains wrong subject provenance',()=>{
  verifyPacket();const {request,output,recorded}=load('kcs'),finding=recorded.findings[0],candidate=output.candidates[0];
  assert.equal(candidate.value.subject,finding.affected_text);
  assert.deepEqual(candidate.field_evidence.subject,{origin:'CURRENT_EVIDENCE',evidence_span_ids:[]});
  assert(!request.source_unit.text.includes('CN agreement'));
  const prior=request.section_context.unresolved_references.find(r=>r.evidence_span_id===finding.supporting_evidence_span_id);
  assert.notEqual(prior.evidence_role,'CONTEXT_ONLY');assert.equal(prior.evidence.quotation,finding.supporting_quotation);
  assert.equal(candidate.value.negotiation_date,null);assert.equal(output.candidates[1].value.negotiation_date,null);
  const resolved=resolveProcessValuesForProfile({profile:request.extraction_profile,proposals:output.candidates,
    unit:request.source_unit,contextPacket:request.section_context,verifyQuotation});
  assert.deepEqual(resolved.unresolved_owner_indexes,recorded.unchanged_profile_reference_limits.unresolved_owner_indices);
});
test('QTS saved output preserves opinion conditions but misassigns reported timing to negotiation',()=>{
  const {request,output,recorded}=load('qts'),finding=recorded.findings[0],candidate=output.candidates[5];
  assert.equal(candidate.concept_id,'negotiation.event');assert.equal(candidate.value.relative_time,finding.affected_text);
  assert.deepEqual(candidate.value.actors,['Blackstone','Mr. Williams']);
  assert(request.source_unit.text.includes(finding.source_quotation));
  assert(finding.source_quotation.includes('during which representatives of Paul Weiss and Hogan Lovells briefed'));
  const opinions=output.candidates.filter(c=>c.concept_id==='adviser.opinion');assert.equal(opinions.length,2);
  for(const c of opinions){assert.equal(c.value.opinion_date,null);assert.equal(c.value.written_opinion_date,'June 6, 2021');
    assert.equal(c.value.opinion_form,'ORAL_CONFIRMED_IN_WRITING');assert(c.value.qualifications.length>0);
    assert(c.value.disclosed_conclusion.includes('other than Parent and its affiliates'));}
});
test('two native attempts retain exact usage without acceptance or further authority',()=>{
  const sum={transport_ms_sum:0,input_tokens:0,cached_input_tokens:0,output_tokens:0,reasoning_output_tokens:0};
  for(const id of ['kcs','qts']){const r=JSON.parse(fs.readFileSync(path.join(base,id,'result.json')));
    assert.equal(r.provider_calls,1);assert.equal(r.fact_acceptance,false);sum.transport_ms_sum+=r.transport_ms;
    for(const k of Object.keys(sum).slice(1))sum[k]+=r.usage[k];
    assert.equal(r.usage.cost_usd,null);assert.equal(r.usage.cost_basis,'NOT_REPORTED_BY_CLI');}
  for(const [k,v] of Object.entries(sum))assert.equal(review.measurements[k],v);
  assert.equal(review.overall_result,'BOUNDED_DEVELOPMENT_CHECK_FAILED');assert.equal(review.publication,false);
});
