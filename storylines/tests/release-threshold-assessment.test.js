'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {contentId}=require('../lib/storylines/phase0-analysis');
const {assessReleaseThresholds:assess,RELEASE_THRESHOLDS}=require('../lib/storylines/release-threshold-assessment');
function fixture(){
  const binding={analysis_run_id:'analysis-run:'+'1'.repeat(64),analysis_snapshot_id:'analysis-snapshot:'+'2'.repeat(64),
    source_sha256:'3'.repeat(64),source_scope_sha256:'7'.repeat(64),model_settings_sha256:'8'.repeat(64),
    extraction_profile_sha256:'4'.repeat(64),source_audit_profile_sha256:'5'.repeat(64),output_sha256:'6'.repeat(64)};
  const selection={assertions:[{assertion_id:'fact1',origin:'HUMAN_ACCEPTED',eligible:true,published:true,kind:'POSITIVE',evidence_span_ids:['span1']},
    {assertion_id:'absence1',origin:'MACHINE_CHECKED',eligible:true,published:false,kind:'ABSENCE',evidence_span_ids:['span2']}],
    visible_unresolved_ids:['issue1'],corrected_omission_ids:['correction1']};
  const review={review_id:'saved-review1',binding:structuredClone(binding),selection_id:contentId('release-threshold-selection',{binding,selection}),
    inventory:{inventory_id:'lawyer-inventory1',independent:true,complete:true,item_ids:['item1','item2','item3']},
    assertion_checks:[{assertion_id:'fact1',support:'SUPPORTED',absence:'NOT_APPLICABLE',evidence:'EXACT',evidence_span_ids:['span1']},
      {assertion_id:'absence1',support:'SUPPORTED',absence:'SUPPORTED',evidence:'EXACT',evidence_span_ids:['span2']}],
    material_omissions:[],omission_check_complete:true};
  return {binding,selection,review};
}
const rebind=input=>{input.review.selection_id=contentId('release-threshold-selection',{binding:input.binding,selection:input.selection});return input;};
test('four fixed zero thresholds report review observations without granting qualification or changing input',()=>{
  const input=fixture(),before=structuredClone(input),result=assess(input);
  assert.equal(result.state,'PASS');assert.deepEqual(input,before);assert.deepEqual(assess(input),result);
  assert.deepEqual(Object.values(RELEASE_THRESHOLDS),[0,0,0,0]);
  assert.equal(result.qualification_effect,'NONE');assert.equal(result.publication_effect,'NONE');assert.equal(result.fact_acceptance,false);
  assert.equal(result.semantic_revalidation_performed,false);assert.equal(result.provider_calls,0);
  assert.equal(result.thresholds.unsupported_assertions.denominator,2);
  assert.equal(result.thresholds.false_absence_claims.denominator,1);
  assert.equal(result.inventory_id,input.review.inventory.inventory_id);
  assert.equal(result.inventory_item_count,3);
  assert.equal(result.thresholds.material_omissions_without_correction_or_visible_issue.denominator,0);
  assert.equal(result.thresholds.material_omissions_without_correction_or_visible_issue.denominator_kind,'IDENTIFIED_MATERIAL_OMISSIONS');
  const changed=structuredClone(input);changed.review.inventory.inventory_id='different-inventory';
  assert.notEqual(assess(changed).review_content_id,result.review_content_id);
  assert.notEqual(assess(changed).assessment_id,result.assessment_id);
});
test('missing inventory, incomplete review and empty denominator cannot report a pass',()=>{
  assert.equal(assess({...fixture(),review:null}).state,'NOT_EVALUATED');
  for(const change of [p=>p.review.inventory=null,p=>p.review.inventory.independent=false,p=>p.review.inventory.complete=false,
    p=>p.review.inventory.item_ids=[],p=>p.review.assertion_checks.pop(),p=>p.review.omission_check_complete=false]){
    const p=fixture();change(p);assert.equal(assess(p).state,'NOT_EVALUATED');
  }
  const p=fixture();p.selection.assertions=[];p.review.assertion_checks=[];rebind(p);
  assert.equal(assess(p).state,'NOT_EVALUATED');assert.equal(assess(p).in_scope_assertion_count,0);
});
test('unsupported human and machine assertions fail equally, including published assertions not labelled eligible',()=>{
  for(const origin of ['HUMAN_ACCEPTED','MACHINE_CHECKED']){
    const p=fixture();p.selection.assertions[0].origin=origin;p.selection.assertions[0].eligible=false;
    p.review.assertion_checks[0].support='UNSUPPORTED';rebind(p);
    const result=assess(p);assert.equal(result.state,'FAIL');assert.deepEqual(result.thresholds.unsupported_assertions.failed_ids,['fact1']);
  }
});
test('false absence and absent or invalid eligible evidence fail without being hidden by other missing checks',()=>{
  const absence=fixture();absence.review.assertion_checks[1].absence='FALSE';absence.review.inventory=null;
  assert.equal(assess(absence).thresholds.false_absence_claims.state,'FAIL');assert.equal(assess(absence).state,'FAIL');
  const invalid=fixture();invalid.review.assertion_checks[0].evidence='INVALID';assert.equal(assess(invalid).state,'FAIL');
  const missing=fixture();missing.selection.assertions[0].evidence_span_ids=[];missing.review.assertion_checks[0].evidence='NOT_REVIEWED';
  missing.review.assertion_checks[0].evidence_span_ids=[];rebind(missing);
  assert.deepEqual(assess(missing).thresholds.eligible_facts_without_exact_evidence.failed_ids,['fact1']);
});
test('material omissions must link to a correction or a visible unresolved issue in the exact selected output',()=>{
  for(const [disposition,resolution_id]of [['CORRECTED','correction1'],['VISIBLE_UNRESOLVED','issue1']]){
    const p=fixture();p.review.material_omissions=[{inventory_item_id:'item3',disposition,resolution_id}];assert.equal(assess(p).state,'PASS');
    p.review.material_omissions[0].resolution_id='not-in-output';assert.equal(assess(p).state,'FAIL');
  }
  const p=fixture();p.review.material_omissions=[{inventory_item_id:'item3',disposition:'UNRESOLVED',resolution_id:null}];
  assert.equal(assess(p).thresholds.material_omissions_without_correction_or_visible_issue.failed_count,1);
});
test('stale source, model profiles, output, selection and evidence bindings refuse',()=>{
  for(const field of Object.keys(fixture().binding)){
    const p=fixture();p.review.binding[field]='changed';assert.throws(()=>assess(p),/INPUT_INVALID/);
  }
  const selected=fixture();selected.selection.visible_unresolved_ids=[];assert.throws(()=>assess(selected),/INPUT_INVALID/);
  const evidence=fixture();evidence.review.assertion_checks[0].evidence_span_ids=['other'];assert.throws(()=>assess(evidence),/INPUT_INVALID/);
  const duplicate=fixture();duplicate.review.assertion_checks.push(duplicate.review.assertion_checks[0]);assert.throws(()=>assess(duplicate),/INPUT_INVALID/);
});
test('no absence assertions is not applicable only after complete inventory review, not a claim of absence',()=>{
  const p=fixture();p.selection.assertions.pop();p.review.assertion_checks.pop();rebind(p);
  const result=assess(p);assert.equal(result.state,'PASS');assert.equal(result.thresholds.false_absence_claims.state,'NOT_APPLICABLE');
  assert.equal(result.thresholds.false_absence_claims.denominator,0);assert.equal(Object.hasOwn(result,'absence_established'),false);
  p.review.inventory.complete=false;assert.equal(assess(p).thresholds.false_absence_claims.state,'NOT_EVALUATED');
});
test('sparse inventories and arrays with named or symbol properties cannot manufacture a denominator',()=>{
  for(const make of [()=>new Array(1),()=>{const a=new Array(1);a.extra='not-an-item';return a;},
    ()=>{const a=['item1'];a.extra='not-an-item';return a;},()=>{const a=['item1'];a[Symbol('extra')]='not-an-item';return a;}]){
    const p=fixture();p.review.inventory.item_ids=make();assert.throws(()=>assess(p),/INPUT_INVALID/);
  }
  for(const mutate of [p=>{p.selection.assertions.extra='hidden';},p=>{delete p.review.assertion_checks[0];p.review.assertion_checks.extra={};},
    p=>{p.review.material_omissions[Symbol('hidden')]={};}]){
    const p=fixture();mutate(p);assert.throws(()=>assess(p),/INPUT_INVALID/);
  }
});
