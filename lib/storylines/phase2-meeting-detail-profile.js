'use strict';
const assert=require('node:assert/strict');
const {contentId}=require('./phase0-analysis');
const {CHECKED_PROPOSAL_RESPONSE_PROFILE}=require('./phase2-checked-proposal-response-profile');
const {validateAggregateProcessValue}=require('./phase2-aggregate-process-profile');
function plain(value,depth=0){
  assert(depth<80,'MEETING_DETAIL_DEPTH');
  if(value===null||['string','boolean'].includes(typeof value))return;
  if(typeof value==='number'){assert(Number.isFinite(value),'MEETING_DETAIL_NUMBER');return;}
  assert(value&&typeof value==='object','MEETING_DETAIL_PLAIN_DATA');
  if(Array.isArray(value)){
    assert(Reflect.ownKeys(value).length===value.length+1,'MEETING_DETAIL_DENSE_ARRAY');
    for(let i=0;i<value.length;i++){assert(Object.hasOwn(value,i),'MEETING_DETAIL_DENSE_ARRAY');plain(value[i],depth+1);}
  }else{
    assert(Object.getPrototypeOf(value)===Object.prototype,'MEETING_DETAIL_PLAIN_DATA');
    assert(Reflect.ownKeys(value).every(k=>typeof k==='string'),'MEETING_DETAIL_PLAIN_DATA');
    for(const descriptor of Object.values(Object.getOwnPropertyDescriptors(value))){
      assert(Object.hasOwn(descriptor,'value'),'MEETING_DETAIL_PLAIN_DATA');plain(descriptor.value,depth+1);
    }
  }
}
function keys(value,expected){
  assert(value&&!Array.isArray(value)&&typeof value==='object','MEETING_DETAIL_OBJECT');
  assert.deepEqual(Object.keys(value).sort(),[...expected].sort(),'MEETING_DETAIL_KEYS');
}
function freeze(v){if(v&&typeof v==='object'){Object.values(v).forEach(freeze);Object.freeze(v);}return v;}
const profile=structuredClone(CHECKED_PROPOSAL_RESPONSE_PROFILE);
profile.version='2.7.0';profile.process_contract_version='storylines-process-extraction/2.7.0';profile.meeting_detail_version='1.0.0';
delete profile.proposal_response_reference_version;
for(const id of ['governance.decision','process.material_event']){
  profile.concepts[id].semantics=profile.concepts[id].semantics.replace(
    'An input PRIOR_CONTEXT reference may qualify only when the supplied candidate has an ELIGIBLE reference_eligibility record, with matching candidate, source-unit and evidence IDs. The runtime must verify that record and convert the reference to CANDIDATE before category validation.',
    'An input PRIOR_CONTEXT reference may qualify only for an exact supplied bid candidate. The runtime must independently match its full original record and canonical source evidence, require a resolved proposed candidate, and convert the reference to CANDIDATE before category validation. Missing original records or changed context are insufficient.');
}
const event=profile.concepts['process.material_event'];
event.value_schema.occurrence_scope={type:'enum',required:true,nullable:false,required_for_completeness:true,values:['INDIVIDUAL_EVENT','MEETING_DETAIL']};
event.value_schema.meeting_reference={type:'reference',required:true,nullable:true,required_for_completeness:false,reference_concepts:['meeting.occurrence']};
event.required_value_fields.push('occurrence_scope');
event.semantics+=' For a source-disclosed material discussion, topic or qualification within an identified meeting, use occurrence_scope MEETING_DETAIL and an exact dedicated meeting_reference to its owning meeting. Such detail is valid even though it is not a separate occurrence beyond that meeting. It belongs beneath that meeting and is not a separate timeline event. Preserve the disclosed participants, topic, conditions and uncertainty in actors, subject, description and conditions. Do not turn discussion into a decision, adviser recommendation, legal conclusion or causal reason. A later decision does not by itself represent the preceding discussion. For MEETING_DETAIL, proposal_response_category and proposal_response_stated_reason must be null. Keep other contextual links in related_event_references, but put the owning meeting only in meeting_reference. Missing or ambiguous meeting ownership must remain unresolved, never become a standalone fallback. For INDIVIDUAL_EVENT, meeting_reference must be null; the existing event rules remain unchanged.';
const MEETING_DETAIL_PROCESS_PROFILE=freeze(profile);
function validateMeetingDetailProcessValue(conceptId,value,ownershipVersion='1.0.0'){
  assert(['1.0.0','2.0.0'].includes(ownershipVersion),'MEETING_DETAIL_VERSION_INVALID');
  if(conceptId!=='process.material_event')return validateAggregateProcessValue(conceptId,value);
  plain(value);keys(value,Object.keys(event.value_schema));
  assert(['INDIVIDUAL_EVENT','MEETING_DETAIL'].includes(value.occurrence_scope),'MEETING_DETAIL_SCOPE_INVALID');
  const legacy=structuredClone(value);delete legacy.occurrence_scope;delete legacy.meeting_reference;
  validateAggregateProcessValue(conceptId,legacy);
  if(value.occurrence_scope==='INDIVIDUAL_EVENT')assert.equal(value.meeting_reference,null,'MEETING_DETAIL_OWNER_NOT_ALLOWED');
  else{
    assert.equal(value.proposal_response_category,null,'MEETING_DETAIL_NOT_PROPOSAL_RESPONSE');
    assert.equal(value.proposal_response_stated_reason,null,'MEETING_DETAIL_NOT_DECISION_REASON');
    if(ownershipVersion==='1.0.0')assert(!value.related_event_references.some(r=>r.concept_id==='meeting.occurrence'),'MEETING_DETAIL_CONTEXT_OWNER_AMBIGUOUS');
    const ref=value.meeting_reference;
    if(ref===null)return structuredClone(value);
    assert(ref&&ref.concept_id==='meeting.occurrence','MEETING_DETAIL_OWNER_REQUIRED');
    if(ref.kind==='SOURCE_ANCHOR'&&Object.hasOwn(ref,'quotation')){
      keys(ref,['kind','concept_id','quotation']);assert(typeof ref.quotation==='string'&&ref.quotation.trim(),'MEETING_DETAIL_OWNER_INVALID');
    }else if(ref.kind==='SOURCE_ANCHOR'){
      keys(ref,['kind','concept_id','document_id','source_unit_id','evidence_span_id']);
      assert(['document_id','source_unit_id','evidence_span_id'].every(k=>typeof ref[k]==='string'&&ref[k]),'MEETING_DETAIL_OWNER_INVALID');
    }else{
      assert(['CANDIDATE','PRIOR_CONTEXT'].includes(ref.kind),'MEETING_DETAIL_OWNER_INVALID');
      keys(ref,['kind','concept_id','candidate_id','evidence_span_id']);
      assert(['candidate_id','evidence_span_id'].every(k=>typeof ref[k]==='string'&&ref[k]),'MEETING_DETAIL_OWNER_INVALID');
    }
  }
  return structuredClone(value);
}
function isMeetingDetailValue(value){return value?.occurrence_scope==='MEETING_DETAIL';}
function isEligibleMeetingOwner(candidate,unit,conceptId='meeting.occurrence',expectedProfile=profile){
  if(!candidate||candidate.concept_id!==conceptId||candidate.review_state!=='PROPOSED'
    ||candidate.disposition!=='resolved'||candidate.document_id!==unit.document_id
    ||candidate.extraction_profile_id!==expectedProfile.profile_id||candidate.extraction_profile_version!==expectedProfile.version
    ||candidate.evidence?.document_id!==unit.document_id
    ||candidate.evidence?.source_unit_id!==candidate.source_unit_id
    ||candidate.evidence?.verification_state!=='EXACT_UNIQUE_MATCH')return false;
  const fields=['concept_id','value','document_id','source_unit_id','evidence','producer_model_run_id',
    'extraction_profile_id','extraction_profile_version','field_evidence'];
  const {evidence_span_id,...evidence}=candidate.evidence;
  return candidate.candidate_id===contentId('candidate',Object.fromEntries(fields.map(k=>[k,candidate[k]])))
    &&evidence_span_id===contentId('evidence-span',evidence);
}
module.exports={MEETING_DETAIL_PROCESS_PROFILE,validateMeetingDetailProcessValue,isMeetingDetailValue,
  isEligibleMeetingOwner,MEETING_DETAIL_PROCESS_CONTRACT_VERSION:profile.process_contract_version};
