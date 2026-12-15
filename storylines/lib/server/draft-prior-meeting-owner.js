'use strict';
const assert=require('node:assert/strict');
const {contentId}=require('../storylines/phase0-analysis');
const {currentRevision}=require('../storylines/revision-lineage');
const {verifyQuotation}=require('../storylines/phase1a-analysis');
const {isEligibleMeetingOwner}=require('../storylines/phase2-meeting-detail-profile');
const {assertRepairExactKeys:keys}=require('../storylines/extraction-response-repair');
function current(snapshot,id){
 const matches=snapshot.candidates.filter(c=>c.candidate_id===id);assert.equal(matches.length,1);
 const candidate=matches[0],revision=currentRevision(snapshot.revisions,id);
 assert.equal(candidate.review_state,'PROPOSED');assert.equal(candidate.disposition,'resolved');
 assert(revision&&revision.review_state==='PROPOSED'&&revision.disposition==='resolved');
 assert.deepEqual(candidate.value,revision.proposed_value);return candidate;
}
function verifyDraftPriorMeetingOwner({snapshot,model_snapshot,request,reference,binding,unit}){
 keys(binding,['original_candidate_id','target_candidate_id','original_value','target_value','explanation']);
 keys(reference,['kind','concept_id','candidate_id','evidence_span_id']);
 assert.equal(reference.kind,'PRIOR_CONTEXT');assert.equal(reference.concept_id,'meeting.occurrence');
 assert.equal(reference.candidate_id,binding.original_candidate_id);
 assert(typeof binding.explanation==='string'&&binding.explanation.trim());
 const prior=current(model_snapshot,binding.original_candidate_id),owner=current(snapshot,binding.target_candidate_id);
 assert.equal(prior.document_id,unit.document_id);assert.equal(owner.document_id,unit.document_id);
 assert.equal(prior.evidence.source_unit_id,prior.source_unit_id);assert.equal(owner.evidence.source_unit_id,owner.source_unit_id);
 if(!isEligibleMeetingOwner(prior,unit)){
  assert.deepEqual(prior,owner,'DRAFT_DETAIL_PRIOR_OWNER_IDENTITY_CHANGED');
  const fields=['concept_id','value','document_id','source_unit_id','evidence','producer_model_run_id',
   'extraction_profile_id','extraction_profile_version','field_evidence'];
  assert.equal(prior.candidate_id,contentId('candidate',Object.fromEntries(fields.map(k=>[k,prior[k]]))));
  assert.deepEqual(currentRevision(model_snapshot.revisions,prior.candidate_id),currentRevision(snapshot.revisions,owner.candidate_id));
 }
 assert.equal(owner.concept_id,'meeting.occurrence');
 assert.deepEqual(prior.value,binding.original_value);assert.deepEqual(owner.value,binding.target_value);
 assert.deepEqual(prior.value,owner.value,'DRAFT_DETAIL_PRIOR_OWNER_VALUE_CHANGED');
 assert.deepEqual(prior.evidence,owner.evidence);assert.equal(reference.evidence_span_id,prior.evidence.evidence_span_id);
 const sources=model_snapshot.source_units.filter(s=>s.source_unit_id===prior.source_unit_id);
 const targets=snapshot.source_units.filter(s=>s.source_unit_id===owner.source_unit_id);
 assert.equal(sources.length,1);assert.equal(targets.length,1);
 for(const field of ['source_unit_id','document_id','text','text_sha256','start_byte','end_byte'])assert.deepEqual(sources[0][field],targets[0][field]);
 assert.equal(sources[0].document_id,unit.document_id);assert(sources[0].end_byte<=unit.start_byte,'DRAFT_DETAIL_PRIOR_OWNER_NOT_PRIOR');
 assert.deepEqual(verifyQuotation(sources[0],prior.evidence.quotation),prior.evidence);
 const supplied=(request.section_context?.candidates||[]).filter(c=>c.candidate_id===prior.candidate_id);
 assert.equal(supplied.length,1,'DRAFT_DETAIL_PRIOR_OWNER_NOT_SUPPLIED');const item=supplied[0];
 assert.equal(item.kind,'candidate');assert.equal(item.concept_id,prior.concept_id);
 assert.equal(item.source_unit_id,prior.source_unit_id);assert.equal(item.evidence_span_id,prior.evidence.evidence_span_id);
 assert.equal(item.quotation,prior.evidence.quotation);assert.deepEqual(item.evidence,prior.evidence);
 assert.deepEqual(item.value,prior.value);assert.deepEqual(item.field_evidence,prior.field_evidence||{});
 assert.deepEqual(item.supporting_evidence,prior.supporting_evidence||[]);
 const priorIndex=model_snapshot.source_units.findIndex(s=>s.source_unit_id===prior.source_unit_id);
 const currentIndex=model_snapshot.source_units.findIndex(s=>s.source_unit_id===unit.source_unit_id);
 assert.equal(item.sequence_index,priorIndex);assert.equal(request.sequence_index,currentIndex);
 assert(priorIndex>=0&&priorIndex<currentIndex);
 const adjacent=request.section_context?.adjacent_source_evidence;
 assert(adjacent&&adjacent.version==='1.0.0','DRAFT_DETAIL_PRIOR_WINDOW_REQUIRED');
 assert.equal(adjacent.current_source_unit_id,unit.source_unit_id);
 require('../storylines/prior-source-window').assertPriorSourceWindowOption(adjacent.option);
 const priorUnits=model_snapshot.source_units.slice(Math.max(0,currentIndex-adjacent.option.max_prior_units),currentIndex);
 assert(priorUnits.some(s=>s.source_unit_id===prior.source_unit_id),'DRAFT_DETAIL_OWNER_OUTSIDE_WINDOW');
 const originalIndex=snapshot.source_units.findIndex(s=>s.source_unit_id===unit.source_unit_id);
 assert(originalIndex>=priorUnits.length);
 assert.deepEqual(priorUnits.map(s=>s.source_unit_id),snapshot.source_units.slice(originalIndex-priorUnits.length,originalIndex).map(s=>s.source_unit_id),
  'DRAFT_DETAIL_PRIOR_WINDOW_INVENTORY_CHANGED');
 for(const source of priorUnits){
  const original=snapshot.source_units.filter(s=>s.source_unit_id===source.source_unit_id);assert.equal(original.length,1);
  for(const field of ['source_unit_id','document_id','text','text_sha256','start_byte','end_byte'])assert.deepEqual(source[field],original[0][field]);
 }
 assert.deepEqual(adjacent.sources,priorUnits.map(s=>({source_unit_id:s.source_unit_id,document_id:s.document_id,evidence:verifyQuotation(s,s.text)})),
  'DRAFT_DETAIL_PRIOR_WINDOW_CHANGED');
 return {owner,prior,evidence:prior.evidence,normalised_reference:{...reference,kind:'CANDIDATE'}};
}
module.exports={verifyDraftPriorMeetingOwner};
