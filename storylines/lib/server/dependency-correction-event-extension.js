'use strict';
const assert=require('node:assert/strict');
const {contentId}=require('../storylines/phase0-analysis');
const {createSelectedReferenceResolver}=require('../storylines/selected-reference-resolver');
const {verifiedDraftCorrectionApplication}=require('./draft-correction-selection');
const {createCombinedEventAccount}=require('./combined-event-account');
const {createCombinedLawyerReadingDraft}=require('./combined-lawyer-reading-draft');
const {ordinaryRecordTiming}=require('../client/ordinary-chronological-account');
const clone=x=>structuredClone(x);
const sha=x=>require('node:crypto').createHash('sha256').update(x).digest('hex');
function reviewDependencyContactOwnership({review,expected_review_id,source_units,canonical_bytes,fact_account,records,primary_evidence,resolve}){
 const {review_id,...body}=review,{account_id,...accountBody}=fact_account;
 assert.deepEqual(Object.keys(body).sort(),['schema','fact_account_id','entries','reviewer_kind','human_review','fact_acceptance'].sort());
 assert.equal(review_id,expected_review_id);assert.equal(review_id,contentId('reviewed-dependency-contact-pairing',body));
 assert.equal(body.schema,'reviewed-dependency-contact-pairing/1');assert.equal(body.reviewer_kind,'AGENT_SOURCE_REVIEW');assert.equal(body.human_review,'NOT_REVIEWED');assert.equal(body.fact_acceptance,false);
 assert.equal(account_id,contentId('combined-fact-account',accountBody));assert.equal(body.fact_account_id,account_id);
 const binding=fact_account.source_binding,range=binding.background_range;
 assert(Buffer.isBuffer(canonical_bytes));assert.equal(sha(canonical_bytes),binding.canonical_sha256);assert.equal(sha(canonical_bytes.subarray(range.start_byte,range.end_byte)),range.text_sha256);
 assert.deepEqual(source_units.map(u=>u.source_unit_id),range.source_unit_ids);
 for(const unit of source_units){assert.equal(unit.document_id,binding.document_id);assert(unit.start_byte>=range.start_byte&&unit.end_byte<=range.end_byte&&unit.end_byte>unit.start_byte);assert.equal(canonical_bytes.subarray(unit.start_byte,unit.end_byte).toString(),unit.text);}
 const eligible=r=>r.checks.structural.state==='PASS'&&!['UNRESOLVED','CONFLICTING'].includes(r.checks.model.state)&&r.checks.human.state==='NOT_REVIEWED';
 const owners=new Map();assert(Array.isArray(body.entries)&&body.entries.length>0);
 for(const entry of body.entries){
  assert.deepEqual(Object.keys(entry).sort(),['contact_record_id','negotiation_record_id','contact_sha256','negotiation_sha256','evidence_span_id','source_unit_id','quotation','rationale'].sort());
  assert(typeof entry.rationale==='string'&&entry.rationale.trim());assert(!owners.has(entry.negotiation_record_id));
  const get=id=>{const rows=records.filter(r=>r.record_ref.record_id===id);assert.equal(rows.length,1);assert.deepEqual(fact_account.records.filter(r=>r.record_ref.record_id===id),rows);assert(eligible(rows[0]));return rows[0];};
  const contact=get(entry.contact_record_id),position=get(entry.negotiation_record_id);
  assert.equal(contact.record_ref.concept_id,'contact.event');assert.equal(position.record_ref.concept_id,'negotiation.event');
  assert.equal(sha(JSON.stringify(contact)),entry.contact_sha256);assert.equal(sha(JSON.stringify(position)),entry.negotiation_sha256);
  const a=ordinaryRecordTiming('contact.event',contact.record.value),b=ordinaryRecordTiming('negotiation.event',position.record.value);assert.equal(a.state,'EXACT_DATE');assert.equal(b.state,'EXACT_DATE');assert.equal(a.sort_key,b.sort_key);
  assert(contact.record.value.actors.length>0);assert.deepEqual(contact.record.value.actors,position.record.value.actors);
  const refs=contact.record.value.related_event_references;assert(refs?.length>0);assert.deepEqual(refs,position.record.value.related_event_references);
  for(const ref of refs){assert.equal(ref.concept_id,'bid.proposal');const resolved=resolve(ref,'bid.proposal');assert.equal(resolved.state,'RESOLVED');assert.equal(resolved.record_ref.concept_id,'bid.proposal');}
  const proof=primary_evidence.get(contact.record_ref.record_id);assert(proof);assert.deepEqual(primary_evidence.get(position.record_ref.record_id),proof);
  assert.equal(proof.evidence_span_id,entry.evidence_span_id);assert.equal(proof.source_unit_id,entry.source_unit_id);assert.equal(proof.quotation,entry.quotation);
  assert.deepEqual(fact_account.evidence_catalog.filter(p=>p.evidence_span_id===proof.evidence_span_id),[proof]);
  const unit=source_units.find(u=>u.source_unit_id===proof.source_unit_id);assert(unit);assert.equal(proof.document_id,binding.document_id);assert(proof.start_byte>=unit.start_byte&&proof.end_byte<=unit.end_byte&&proof.end_byte>proof.start_byte);assert.equal(canonical_bytes.subarray(proof.start_byte,proof.end_byte).toString(),proof.quotation);
  for(const r of [contact,position])assert(r.selected_evidence_span_ids.includes(proof.evidence_span_id));
  assert.equal(fact_account.records.filter(r=>r.record_ref.concept_id==='contact.event'&&eligible(r)&&r.selected_evidence_span_ids.includes(proof.evidence_span_id)).length,1,'DEPENDENCY_CONTACT_OWNER_AMBIGUOUS');
  owners.set(position.record_ref.record_id,contact.record_ref.record_id);
 }
 return owners;
}
function planDependencyEventAdditions(input){return planAdditions(input,new Map());}
function planAdditions({event_account,records,resolve},contactOwners){
 const draft=event_account.events.map(e=>({anchor:clone(e.anchor),members:clone(e.members.slice(1)),context:clone(e.context),claims:e.claims.map(c=>({text:c.text,references:clone(c.references)}))}));
 const used=new Set(event_account.events.flatMap(e=>[e.anchor,...e.members,...e.context].map(r=>r.record_ref.record_id))),changed=[],added=[];
 for(const record of [...records.filter(r=>r.record_ref.concept_id==='contact.event'),...records.filter(r=>r.record_ref.concept_id!=='contact.event')]){
  assert(!used.has(record.record_ref.record_id),'DEPENDENCY_EVENT_ALREADY_PLACED');used.add(record.record_ref.record_id);
  const select={record_ref:clone(record.record_ref),evidence_span_ids:clone(record.selected_evidence_span_ids)},value=record.record.value;
  if(record.record_ref.concept_id==='contact.event'){
   assert.equal(ordinaryRecordTiming('contact.event',value).state,'EXACT_DATE','DEPENDENCY_CONTACT_EXACT_DATE_REQUIRED');
   assert(!event_account.events.some(e=>e.event_id===record.record_ref.occurrence_id),'DEPENDENCY_CONTACT_OCCURRENCE_EXISTS');
   draft.push({anchor:select,members:[],context:[],claims:[]});added.push(record.record_ref.occurrence_id);
  }else if(record.record_ref.concept_id==='negotiation.event'){
   const ownerId=contactOwners.get(record.record_ref.record_id);assert(ownerId,'DEPENDENCY_CONTACT_REVIEW_REQUIRED');
   const owners=draft.filter(e=>e.anchor.record_ref.record_id===ownerId);assert.equal(owners.length,1);assert.equal(owners[0].anchor.record_ref.concept_id,'contact.event');owners[0].members.push(select);
  }else{
   assert.equal(record.record_ref.concept_id,'bid.change','DEPENDENCY_EVENT_CONCEPT_UNSUPPORTED');
   const ref=value.revised_bid_reference;assert(ref?.concept_id==='bid.proposal');
   const target=resolve(ref,'bid.proposal');assert.equal(target.state,'RESOLVED','DEPENDENCY_BID_OWNER_UNRESOLVED');
   const owners=draft.filter(e=>e.anchor.record_ref.record_id===target.record_ref.record_id);assert.equal(owners.length,1,'DEPENDENCY_BID_OWNER_AMBIGUOUS');
   const owner=owners[0];assert.equal(owner.anchor.record_ref.concept_id,'bid.proposal');assert.deepEqual(owner.anchor.record_ref,target.record_ref);
   assert(owner.anchor.evidence_span_ids.includes(ref.evidence_span_id),'DEPENDENCY_BID_OWNER_PROOF_CHANGED');
   owner.members.push(select);changed.push(owner.anchor.record_ref.occurrence_id);
  }
 }
 return {events:draft,changed_event_ids:[...new Set(changed)],new_event_ids:added};
}
function extendDependencyCorrectionEvents({basis,fact_account,draft_correction_input,contact_pairing=null}){
 const parent=createCombinedLawyerReadingDraft(basis);
 const previous=verifiedDraftCorrectionApplication(basis.fact_account,basis.draft_correction_input),current=verifiedDraftCorrectionApplication(fact_account,draft_correction_input);
 for(const selection of previous.selections)assert.deepEqual(current.selections.find(s=>s.selection_id===selection.selection_id),selection,'DEPENDENCY_EVENT_PRIOR_SELECTION_CHANGED');
 const fresh=current.selections.filter(s=>!previous.selections.some(p=>p.selection_id===s.selection_id));assert(fresh.length>0);
 assert(fresh.every(s=>s.correction.version==='dependency-only-draft-correction/1'),'DEPENDENCY_EVENT_NON_DEPENDENCY_CORRECTION');
 const originalIds=new Set(fresh.flatMap(s=>s.records.map(r=>r.original_record_ref.record_id))),old=basis.fact_account;
 assert.equal(originalIds.size,fresh.reduce((n,s)=>n+s.records.length,0));assert.equal(old.records.length,fact_account.records.length);assert.deepEqual(old.held_records,fact_account.held_records);
 for(const key of new Set([...Object.keys(old.source_binding),...Object.keys(fact_account.source_binding)]))if(key!=='draft_correction_selection')assert.deepEqual(old.source_binding[key],fact_account.source_binding[key]);
 const used=new Set(basis.event_account.events.flatMap(e=>[e.anchor,...e.members,...e.context].map(r=>r.record_ref.record_id))),records=[];
 for(const row of old.records){
  if(originalIds.has(row.record_ref.record_id)){
   assert(!used.has(row.record_ref.record_id),'DEPENDENCY_EVENT_ORIGINAL_ALREADY_USED');assert.equal(row.checks.model.state,'UNRESOLVED');
   const matches=fact_account.records.filter(r=>r.draft_correction_lineage?.original_record_ref.record_id===row.record_ref.record_id);assert.equal(matches.length,1);const next=matches[0];
   assert.deepEqual(next.record.value,row.record.value);assert.equal(next.record_ref.concept_id,row.record_ref.concept_id);
   assert.deepEqual(next.checks,{structural:{state:'PASS',issues:[]},model:{state:'NOT_CHECKED',assessment_id:null},human:{state:'NOT_REVIEWED',review_reference:null}});records.push(next);
  }else{
   const expected=clone(row);if(expected.history_reference)expected.history_reference.source_account_id=fact_account.source_account_id;
   assert.deepEqual(fact_account.records.find(r=>r.record_ref.record_id===row.record_ref.record_id),expected,'DEPENDENCY_EVENT_OTHER_FACT_CHANGED');
  }
 }
 assert.equal(records.length,originalIds.size);
 for(const proof of old.evidence_catalog)assert.deepEqual(fact_account.evidence_catalog.find(p=>p.evidence_span_id===proof.evidence_span_id),proof);
 const resolve=createSelectedReferenceResolver(fact_account,{draft_correction_input});
 const primary_evidence=new Map();if(contact_pairing)for(const s of fresh)for(const r of s.records){const row=records.find(x=>x.draft_correction_lineage?.original_record_ref.record_id===r.original_record_ref.record_id);assert(row);const proof=s.correction.evidence[0];primary_evidence.set(row.record_ref.record_id,fact_account.evidence_catalog.find(p=>p.evidence_span_id===proof.evidence_span_id));}
 const contactOwners=contact_pairing?reviewDependencyContactOwnership({...contact_pairing,fact_account,records,primary_evidence,resolve}):new Map();
 const plan=planAdditions({event_account:basis.event_account,records,resolve},contactOwners);
 const event_draft={fact_account_id:fact_account.account_id,events:plan.events},anchors=clone(basis.meeting_anchors||null);
 if(anchors)anchors.ordinary_chronological_account_id=fact_account.source_account_id;
 const links=[],assessments=[];
 for(const [memberId,ownerId]of contactOwners){
  const event=plan.events.find(e=>e.anchor.record_ref.record_id===ownerId),member=event.members.find(m=>m.record_ref.record_id===memberId);assert(member);
  const link={fact_account_id:fact_account.account_id,anchor:clone(event.anchor),member:clone(member),relation:'EVENT_COMPONENT'};links.push(link);
  link.anchor.evidence_span_ids.sort();link.member.evidence_span_ids.sort();
  assessments.push({target_id:contentId('combined-event-membership-link',link),state:'SUPPORTED',assessment_id:contact_pairing.expected_review_id});
 }
 for(const event of basis.event_account.events)for(const oldLink of event.membership_links||[]){
  const link={fact_account_id:fact_account.account_id,anchor:clone(oldLink.anchor),member:clone(oldLink.member),relation:oldLink.relation};links.push(link);
  assert.equal(oldLink.checks.model.state,'SUPPORTED');assessments.push({target_id:contentId('combined-event-membership-link',link),...clone(oldLink.checks.model)});
 }
 const build=()=>createCombinedEventAccount({fact_account,source_account:current.source_account,event_draft,meeting_anchors:anchors,membership_links:links,assessments,draft_correction_input,selected_bid_reference_policy:basis.event_account.selected_bid_reference_policy||null});
 let event_account=build();const claim_mapping=[];
 for(const oldEvent of basis.event_account.events){
  const next=event_account.events.find(e=>e.event_id===oldEvent.event_id);assert(next);assert.deepEqual(next.anchor,oldEvent.anchor);assert.deepEqual(next.context,oldEvent.context);
  assert.equal(oldEvent.membership_checks.human,'NOT_REVIEWED');
  if(plan.changed_event_ids.includes(oldEvent.event_id))assert(!['UNRESOLVED','CONFLICTING'].includes(oldEvent.membership_checks.model.state),'DEPENDENCY_EVENT_OWNER_HELD');
  else{assert.deepEqual(next.members,oldEvent.members);if(oldEvent.membership_checks.model.assessment_id)assessments.push({target_id:next.membership_id,...clone(oldEvent.membership_checks.model)});}
  assert.equal(next.claims.length,oldEvent.claims.length);
  oldEvent.claims.forEach((claim,i)=>{assert.equal(claim.checks.human,'NOT_REVIEWED');assert.equal(next.claims[i].text,claim.text);assert.deepEqual(next.claims[i].references,claim.references);claim_mapping.push([claim.claim_id,next.claims[i].claim_id]);if(claim.checks.model.assessment_id)assessments.push({target_id:next.claims[i].claim_id,...clone(claim.checks.model)});});
 }
 event_account=build();
 for(const event of basis.event_account.events){const next=event_account.events.find(e=>e.event_id===event.event_id);event.claims.forEach((c,i)=>assert.deepEqual(next.claims[i].checks,c.checks));if(!plan.changed_event_ids.includes(event.event_id))assert.deepEqual(next.membership_checks,event.membership_checks);}
 const body={schema:'dependency-correction-event-extension/1',parent_revision:parent.revision,parent_event_account_id:basis.event_account.event_account_id,event_account,event_draft,meeting_anchors:anchors,membership_links:links,assessments,claim_mapping,changed_event_ids:plan.changed_event_ids,new_event_ids:plan.new_event_ids,selection_ids:fresh.map(s=>s.selection_id),provider_calls:0,human_acceptance:false,fact_acceptance:false};
 if(contact_pairing)body.contact_pairing_review=clone(contact_pairing.review);
 return {...body,extension_id:contentId('dependency-correction-event-extension',body)};
}
module.exports={extendDependencyCorrectionEvents,planDependencyEventAdditions,reviewDependencyContactOwnership};
