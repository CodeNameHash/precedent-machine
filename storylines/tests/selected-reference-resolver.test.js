'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {contentId}=require('../lib/storylines/phase0-analysis');
const {createSelectedReferenceResolver}=require('../lib/storylines/selected-reference-resolver');
const id=(kind,n)=>`${kind}:${String(n).padStart(64,'0')}`;
function fixture(){
  const record_ref={record_id:id('candidate',1),concept_id:'meeting.occurrence',selected_revision_id:id('revision',1)};
  const evidence={evidence_span_id:id('evidence-span',1),document_id:'1'.repeat(64),source_unit_id:id('source-unit',1)};
  const body={records:[{record_ref,record:{...record_ref},selected_evidence_span_ids:[evidence.evidence_span_id],
    checks:{structural:{state:'PASS'},model:{state:'NOT_CHECKED'}}}],held_records:[],evidence_catalog:[evidence]};
  return {...body,account_id:contentId('combined-fact-account',body)};
}
function seal(f){delete f.account_id;f.account_id=contentId('combined-fact-account',f);return f;}
const reference=f=>({kind:'SOURCE_ANCHOR',concept_id:'meeting.occurrence',...f.evidence_catalog[0]});
test('selected reference index resolves exact three-field, five-field and candidate forms without input mutation',()=>{
  const f=fixture(),before=structuredClone(f),resolve=createSelectedReferenceResolver(f),ref=reference(f);
  for(const r of [ref,{kind:'SOURCE_ANCHOR',concept_id:ref.concept_id,evidence_span_id:ref.evidence_span_id},
    {kind:'CANDIDATE',concept_id:ref.concept_id,evidence_span_id:ref.evidence_span_id,candidate_id:f.records[0].record_ref.record_id}]){
    const result=resolve(r,'meeting.occurrence');assert.equal(result.state,'RESOLVED');
    assert.deepEqual(result.record_ref,f.records[0].record_ref);
    result.record_ref.record_id='changed';
    assert.deepEqual(resolve(r,'meeting.occurrence').record_ref,f.records[0].record_ref);
  }
  assert.deepEqual(f,before);
  f.evidence_catalog[0].document_id='2'.repeat(64);
  assert.equal(resolve(ref,'meeting.occurrence').state,'RESOLVED');
});
test('reference shape, concept, document, unit and exact selected evidence cannot be substituted',()=>{
  const f=fixture(),resolve=createSelectedReferenceResolver(f),ref=reference(f);
  for(const changed of [{...ref,extra:true},{...ref,document_id:'2'.repeat(64)},
    {...ref,source_unit_id:id('source-unit',2)},{...ref,evidence_span_id:id('evidence-span',2)},
    {...ref,concept_id:'bid.proposal'},{...ref,kind:'CANDIDATE',candidate_id:id('candidate',1)}]){
    assert.equal(resolve(changed,'meeting.occurrence').state,'UNRESOLVED');
  }
  assert.equal(resolve(ref,'bid.proposal').reason,'CONCEPT_MISMATCH');
  const candidate={kind:'CANDIDATE',candidate_id:f.records[0].record_ref.record_id,
    concept_id:'meeting.occurrence',evidence_span_id:ref.evidence_span_id};
  assert.equal(resolve({...candidate,concept_id:'bid.proposal'},'meeting.occurrence').state,'UNRESOLVED');
  assert.equal(resolve({...candidate,evidence_span_id:id('evidence-span',99)},'meeting.occurrence').state,'UNRESOLVED');
});
test('duplicate catalogue or record identities and detached selected evidence refuse construction',()=>{
  for(const change of [f=>f.evidence_catalog.push(structuredClone(f.evidence_catalog[0])),
    f=>f.records.push(structuredClone(f.records[0])),f=>{f.records[0].selected_evidence_span_ids=[id('evidence-span',2)];},
    f=>{f.records[0].record.concept_id='bid.proposal';},
    f=>{f.records[0].record.selected_revision_id=id('revision',2);}]){
    const f=fixture();change(f);assert.throws(()=>createSelectedReferenceResolver(seal(f)),/SELECTED_REFERENCE_INDEX/);
  }
  const f=fixture();f.evidence_catalog[0].document_id='2'.repeat(64);
  assert.throws(()=>createSelectedReferenceResolver(f),/ACCOUNT_INVALID/);
});
test('ambiguous, held, missing and structurally failed targets stay unresolved',()=>{
  const f=fixture(),ref=reference(f),second=structuredClone(f.records[0]);
  second.record_ref.record_id=id('candidate',2);second.record.record_id=id('candidate',2);
  f.records.push(second);assert.equal(createSelectedReferenceResolver(seal(f))(ref,'meeting.occurrence').reason,'AMBIGUOUS_TARGET');
  for(const change of [f=>{f.records[0].checks.structural.state='FAIL';},
    f=>{f.records[0].checks.model.state='CONFLICTING';},
    f=>{f.records[0].checks.model.state='INVENTED';},
    f=>{delete f.records[0].checks.model;},
    f=>{f.held_records=[{record_ref:f.records[0].record_ref}];f.records=[];}]){
    const f=fixture();change(f);const r=createSelectedReferenceResolver(seal(f))(ref,'meeting.occurrence');
    assert.equal(r.state,'UNRESOLVED');
  }
  const missing={kind:'CANDIDATE',candidate_id:id('candidate',3),concept_id:ref.concept_id,evidence_span_id:ref.evidence_span_id};
  assert.equal(createSelectedReferenceResolver(fixture())(missing,'meeting.occurrence').reason,'TARGET_NOT_SELECTED');
});
