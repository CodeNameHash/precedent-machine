'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {contentId}=require('../../lib/storylines/phase0-analysis');
const {hasSelectedFactEvidence}=require('../../lib/storylines/selected-fact-evidence');
const {readDraftCorrectionPrivateStore}=require('../../lib/server/draft-correction-private-store');
const {inspectSharedPreview}=require('../../lib/server/lawyer-reading-preview');
const {cardWords}=require('../../lib/storylines/lawyer-reading-draft');

function preflightAdditiveReaderInputs({prior_basis,basis}) {
 const facts=basis.fact_account,byId=new Map(facts.records.map(row=>[row.record_ref.record_id,row]));
 const evidence=new Map(facts.evidence_catalog.map(row=>[row.evidence_span_id,row]));
 const eventIds=new Set(basis.event_account.events.map(event=>event.event_id));
 for(const event of prior_basis.event_account.events)assert(eventIds.has(event.event_id),'PREFLIGHT_PRIOR_EVENT_MISSING');
 assert(!basis.correction_selection_storage_sha256||basis.correction_selection_directory,'PREFLIGHT_STORAGE_DIRECTORY_REQUIRED');
 if(basis.meeting_anchors)assert.equal(basis.meeting_anchors.ordinary_chronological_account_id,facts.source_account_id,'PREFLIGHT_MEETING_SOURCE_CHANGED');
 let references=0,contexts=0;
 const check=ref=>{
  const record=byId.get(ref.record_ref.record_id);assert(record,'PREFLIGHT_RECORD_MISSING');
  assert.deepEqual(ref.record_ref,record.record_ref,'PREFLIGHT_RECORD_CHANGED');
  assert(hasSelectedFactEvidence(ref.evidence_span_ids,record.selected_evidence_span_ids),'PREFLIGHT_EVIDENCE_NOT_SELECTED');
  for(const id of ref.evidence_span_ids)assert(evidence.has(id),'PREFLIGHT_EVIDENCE_MISSING');
  references++;
 };
 for(const event of basis.event_account.events){
  for(const ref of [event.anchor,...event.members,...event.context,...event.claims.flatMap(claim=>claim.references)])check(ref);
  const old=prior_basis.event_account.events.find(row=>row.event_id===event.event_id);
  for(const ref of old?.context||[]){
   assert(event.context.some(row=>JSON.stringify(row)===JSON.stringify(ref)),'PREFLIGHT_RETAINED_CONTEXT_MISSING');
   const before=prior_basis.fact_account.records.find(row=>row.record_ref.record_id===ref.record_ref.record_id),after=byId.get(ref.record_ref.record_id);
   assert(before&&after,'PREFLIGHT_CONTEXT_RECORD_MISSING');
   for(const key of ['record_ref','record','selected_evidence_span_ids','checks'])assert.deepEqual(after[key],before[key],'PREFLIGHT_CONTEXT_CHANGED');
   for(const id of ref.evidence_span_ids)assert.deepEqual(evidence.get(id),prior_basis.fact_account.evidence_catalog.find(row=>row.evidence_span_id===id),'PREFLIGHT_CONTEXT_EVIDENCE_CHANGED');
   contexts++;
  }
 }
 if(basis.correction_selection_directory){
  const directory=path.resolve(basis.correction_selection_directory),stored=fs.existsSync(path.join(directory,'storage.json'));
  if(stored||basis.correction_selection_storage_sha256){
   assert(basis.correction_selection_storage_sha256,'PREFLIGHT_STORAGE_PIN_REQUIRED');
   const checked=readDraftCorrectionPrivateStore({directory,expected_manifest_sha256:basis.correction_selection_storage_sha256});
   assert.deepEqual(checked.application.fact_account,facts,'PREFLIGHT_STORAGE_ACCOUNT_CHANGED');
   assert.deepEqual(checked.application.source_account,basis.source_account,'PREFLIGHT_STORAGE_SOURCE_CHANGED');
   checked.verify();
  }
 }
 return {stage:'BEFORE_REPLAY',references,retained_contexts:contexts};
}

function preflightAdditiveReaderPresentation({basis,reading}) {
 assert.equal(reading.fact_account_id,basis.fact_account.account_id,'PREFLIGHT_READING_ACCOUNT_CHANGED');
 assert.equal(reading.event_account_id,basis.event_account.event_account_id,'PREFLIGHT_READING_EVENTS_CHANGED');
 const groups=reading.viewSelections.timeline_groups||[];
 for(const group of groups)assert.equal(group.group_id,contentId('combined-timeline-group',{fact_account_id:basis.fact_account.account_id,event_ids:group.event_ids}),'PREFLIGHT_GROUP_ID_CHANGED');
 assert.deepEqual(inspectSharedPreview(reading),[],'PREFLIGHT_PRESENTATION_INVALID');
 const members=new Set(groups.flatMap(group=>group.event_ids)),events=reading.draft.events.filter(event=>event.timeline_visibility!=='DETAIL_ONLY');
 return {stage:'FINAL_READING',card_words:events.reduce((n,event)=>n+cardWords(event.card),0),
  grouped_card_words:events.filter(event=>!members.has(event.id)).reduce((n,event)=>n+cardWords(event.card),0)+groups.reduce((n,group)=>n+cardWords(group.title)+cardWords(group.summary),0)};
}
module.exports={preflightAdditiveReaderInputs,preflightAdditiveReaderPresentation};
