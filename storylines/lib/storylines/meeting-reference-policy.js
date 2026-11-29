'use strict';
const {contentId}=require('./phase0-analysis');
const {isDeepStrictEqual:equal}=require('node:util');
const POLICY='EXPLICIT_OWNER_REVIEWED_CONTEXT_V1';
const VERIFIED_POLICY='VERIFIED_SELECTED_MEETING_OWNER_V2';
const DEDICATED_POLICY='PROFILE_214_DEDICATED_MEETING_OWNER_V1';
const candidateFields=['concept_id','value','document_id','source_unit_id','evidence','producer_model_run_id',
  'extraction_profile_id','extraction_profile_version','field_evidence'];
function dedicatedMeetingPolicyFromSnapshot(snapshot){
  const candidates=snapshot.candidates.filter(row=>row.concept_id==='process.material_event'
    &&row.value?.occurrence_scope==='MEETING_DETAIL').map(row=>({candidate_id:row.candidate_id,
      ...Object.fromEntries(candidateFields.map(key=>[key,structuredClone(row[key])]))}));
  const body={version:DEDICATED_POLICY,candidates};
  return {proof_id:contentId('dedicated-meeting-owner-policy',body),...body};
}
function hasDedicatedMeetingPolicy(facts){
  const policy=facts?.source_binding?.meeting_reference_policy;
  if(policy===undefined)return false;
  const fail=()=>{throw Error('DEDICATED_MEETING_POLICY_INVALID');};
  const proof=facts.meeting_owner_policy_proof;
  if(!policy||!equal(Object.keys(policy).sort(),['proof_id','version'])||policy.version!==DEDICATED_POLICY
    ||!proof||!equal(Object.keys(proof).sort(),['candidates','proof_id','version'])
    ||proof.version!==policy.version||proof.proof_id!==policy.proof_id
    ||proof.proof_id!==contentId('dedicated-meeting-owner-policy',{version:proof.version,candidates:proof.candidates})
    ||!Array.isArray(proof.candidates))fail();
  const seen=new Set();
  for(const candidate of proof.candidates){
    if(!candidate||!equal(Object.keys(candidate).sort(),['candidate_id',...candidateFields].sort()))fail();
    const {candidate_id,...body}=candidate;
    if(candidate_id!==contentId('candidate',body)||seen.has(candidate_id)
      ||body.extraction_profile_id!=='storylines-process-extraction'||body.extraction_profile_version!=='2.14.0'
      ||body.concept_id!=='process.material_event'||body.value?.occurrence_scope!=='MEETING_DETAIL')fail();
    seen.add(candidate_id);
  }
  return true;
}
function hasDedicatedMeetingOwner(facts,record){
  if(!hasDedicatedMeetingPolicy(facts)||record?.concept_id!=='process.material_event'
    ||record.value?.occurrence_scope!=='MEETING_DETAIL')return false;
  const original=facts.meeting_owner_policy_proof.candidates.find(row=>row.candidate_id===record.record_id);
  if(!original||!equal(original.value,record.value)||!record.evidence_span_ids.includes(original.evidence.evidence_span_id))
    throw Error('DEDICATED_MEETING_POLICY_RECORD_CHANGED');
  return true;
}
function meetingReferences(value,found=[]){
  if(!value||typeof value!=='object')return found;
  if(['CANDIDATE','SOURCE_ANCHOR'].includes(value.kind)){
    if(value.concept_id==='meeting.occurrence')found.push(value);
    return found;
  }
  Object.values(value).forEach(child=>meetingReferences(child,found));return found;
}
function meetingOwnerReferences(value,policy){
  if(policy===undefined)return meetingReferences(value);
  if(policy!==POLICY)throw Error('MEETING_REFERENCE_POLICY_INVALID');
  const ref=value?.meeting_reference;
  if(!ref||typeof ref!=='object'||Array.isArray(ref)||ref.concept_id!=='meeting.occurrence')return [];
  const keys=ref.kind==='CANDIDATE'?['kind','candidate_id','concept_id','evidence_span_id']:
    ref.kind==='SOURCE_ANCHOR'?['kind','concept_id','evidence_span_id']:[];
  if(!keys.length||Object.keys(ref).sort().join('|')!==keys.sort().join('|'))return [];
  return [ref];
}
function resolveMeetingOwnerReferences(value,policy,records,selectedResolver){
  if(policy===VERIFIED_POLICY){
    if(typeof selectedResolver!=='function')throw Error('MEETING_REFERENCE_SELECTED_RESOLVER_REQUIRED');
    const ref=value?.meeting_reference;
    if(ref==null)return {references:[],target_record_ids:[],conflict:false};
    const result=selectedResolver(ref,'meeting.occurrence');
    return {references:[ref],target_record_ids:result.state==='RESOLVED'?[result.record_ref.record_id]:[],
      conflict:result.state!=='RESOLVED',...(result.state==='RESOLVED'?{}:{reason:result.reason})};
  }
  const refs=meetingOwnerReferences(value,policy);
  const resolutions=refs.map(ref=>records.filter(row=>row.concept_id==='meeting.occurrence'
    &&row.evidence_span_ids.includes(ref.evidence_span_id)
    &&(ref.kind==='SOURCE_ANCHOR'||row.record_id===ref.candidate_id)));
  const ids=[...new Set(resolutions.flat().map(row=>row.record_id))];
  const invalidDedicated=policy===POLICY&&value?.meeting_reference!=null&&refs.length!==1;
  return {references:refs,target_record_ids:ids,
    conflict:invalidDedicated||resolutions.some(rows=>rows.length!==1)||ids.length>1};
}
module.exports={MEETING_REFERENCE_POLICY:POLICY,VERIFIED_MEETING_REFERENCE_POLICY:VERIFIED_POLICY,
  DEDICATED_MEETING_REFERENCE_POLICY:DEDICATED_POLICY,hasDedicatedMeetingOwner,
  dedicatedMeetingPolicyFromSnapshot,hasDedicatedMeetingPolicy,
  meetingReferences,meetingOwnerReferences,resolveMeetingOwnerReferences};
