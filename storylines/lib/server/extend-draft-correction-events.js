'use strict';
const assert=require('node:assert/strict');
const {contentId}=require('../storylines/phase0-analysis');
const {createSelectedReferenceResolver}=require('../storylines/selected-reference-resolver');
const {createCombinedEventAccount}=require('./combined-event-account');
const {verifiedDraftCorrectionApplication}=require('./draft-correction-selection');
const {DRAFT_CORRECTION_MEETING_ANCHORS_SCHEMA}=require('../storylines/ordinary-reading-display-groups');
const {createHash}=require('node:crypto');
function existingProposalOwner({row,selection,events,resolve}){
 const correction=selection?.correction;
 const continuation=correction?.version==='source-reviewed-negotiation-continuation/1';
 assert(continuation||correction?.version==='source-reviewed-existing-proposal-reference/1');
 assert.equal(row.record_ref.concept_id,'negotiation.event');
 assert.equal(row.draft_correction_lineage.selection_id,selection.selection_id);
 assert.deepEqual(row.record.value,correction.proposed_value);
 assert.equal(row.draft_correction_lineage.original_record_ref.record_id,correction.candidate_id);
 const refs=row.record.value.related_event_references;assert.equal(refs.length,1);
 if(continuation)assert.deepEqual(refs,correction.original_value.related_event_references);
 else assert.equal(refs[0].candidate_id,correction.existing_target.candidate_id);
 const target=resolve(refs[0],'bid.proposal');assert.equal(target.state,'RESOLVED');
 if(!continuation){assert.equal(target.record_ref.record_id,correction.existing_target.candidate_id);
 assert.equal(target.record_ref.selected_revision_id,correction.existing_target.revision_id);}
 const owners=events.filter(e=>e.anchor.record_ref.record_id===target.record_ref.record_id);
 assert.equal(owners.length,1,'EXISTING_PROPOSAL_UNIQUE_EVENT_REQUIRED');
 const owner=owners[0];assert.deepEqual(owner.anchor.record_ref,target.record_ref);
 assert.equal(owner.anchor.record_ref.concept_id,'bid.proposal');
 assert(owner.anchor.evidence_span_ids.includes(refs[0].evidence_span_id));
 assert.equal(owner.claims.length,0);
 assert(!events.some(e=>[e.anchor,...e.members,...e.context].some(s=>s.record_ref.record_id===row.record_ref.record_id)));
 return owner;
}
function reviewedMeetingReferences({review,expected_review_id,fact_account,preparation_id,source_units,canonical_bytes,deferred_record_ids=[],draft_correction_input=null}){
 const {review_id,...body}=review;
 assert.equal(review_id,expected_review_id);assert.equal(review_id,contentId('reviewed-extension-meeting-owners',body));
 assert.deepEqual(Object.keys(body).sort(),['schema','fact_account_id','preparation_id','reviewer_kind','human_review','fact_acceptance','entries'].sort());
 assert(['reviewed-extension-meeting-owners/1','reviewed-extension-meeting-owners/2','reviewed-extension-meeting-owners/3','reviewed-extension-meeting-owners/4','reviewed-extension-meeting-owners/5','reviewed-extension-meeting-owners/6'].includes(body.schema));assert.equal(body.fact_account_id,fact_account.account_id);
 assert.equal(body.preparation_id,preparation_id);assert.equal(body.reviewer_kind,'AGENT_SOURCE_REVIEW');
 assert.equal(body.human_review,'NOT_REVIEWED');assert.equal(body.fact_acceptance,false);
 assert(Buffer.isBuffer(canonical_bytes));assert.equal(createHash('sha256').update(canonical_bytes).digest('hex'),fact_account.source_binding.canonical_sha256);
 assert.deepEqual(source_units.map(s=>s.source_unit_id),fact_account.source_binding.background_range.source_unit_ids,'Complete ordered source scope required');
 assert(Array.isArray(body.entries)&&body.entries.length);const result=new Map();
 const negotiationChild=body.schema==='reviewed-extension-meeting-owners/6';
 const negotiationOwner=body.schema==='reviewed-extension-meeting-owners/4'||negotiationChild;
 const completeWindow=body.schema==='reviewed-extension-meeting-owners/5';
 const resolve=body.schema==='reviewed-extension-meeting-owners/3'||negotiationOwner||completeWindow?createSelectedReferenceResolver(fact_account,{draft_correction_input}):null;
 for(const entry of body.entries){
  assert(!deferred_record_ids.includes(entry.child_record_id),'Reviewed owner cannot be deferred');
  assert.deepEqual(Object.keys(entry).sort(),['child_record_id','owner_record_id','action_evidence_span_id','meeting_evidence_span_id','source_units','rationale',...(negotiationOwner||completeWindow?['single_meeting_passage_review']:[]),...(completeWindow?['source_window_text']:[])].sort());
  if(negotiationOwner||completeWindow)assert.equal(entry.single_meeting_passage_review,'FULL_PASSAGE_CHECKED_NO_INTERVENING_MEETING_OR_DATE_HEADING');
  assert(!result.has(entry.child_record_id));assert(typeof entry.rationale==='string'&&entry.rationale.trim());
  const child=fact_account.records.find(r=>r.record_ref.record_id===entry.child_record_id),owner=fact_account.records.find(r=>r.record_ref.record_id===entry.owner_record_id);
  assert(child&&owner&&child!==owner);assert((negotiationChild?['negotiation.event']:body.schema==='reviewed-extension-meeting-owners/2'?['governance.decision','process.material_event']:['governance.decision']).includes(child.record_ref.concept_id));assert.equal(owner.record_ref.concept_id,'meeting.occurrence');
  if(resolve){
   const refs=child.record.value.related_event_references;assert(Array.isArray(refs)&&refs.length>0);
   const concept=negotiationOwner?'negotiation.event':'bid.proposal';
   for(const ref of refs){assert.equal(ref.concept_id,concept,'Reviewed ownership cannot replace a meeting reference');
    assert.equal(resolve(ref,concept).state,'RESOLVED','Reviewed ownership requires checked existing references');}
  }else assert.deepEqual(child.record.value.related_event_references,[],'Reviewed ownership cannot replace factual references');
  for(const row of [child,owner]){assert.equal(row.checks.structural.state,'PASS');assert(!['CONFLICTING','UNRESOLVED'].includes(row.checks.model.state));assert.equal(row.checks.human.state,'NOT_REVIEWED');}
  assert(child.selected_evidence_span_ids.includes(entry.action_evidence_span_id));
  if(!negotiationOwner)assert(child.selected_evidence_span_ids.includes(entry.meeting_evidence_span_id),'Child lacks selected owner evidence');
  assert(owner.selected_evidence_span_ids.includes(entry.meeting_evidence_span_id));
  const action=fact_account.evidence_catalog.find(e=>e.evidence_span_id===entry.action_evidence_span_id),meeting=fact_account.evidence_catalog.find(e=>e.evidence_span_id===entry.meeting_evidence_span_id);
  assert(action&&meeting);assert.notEqual(action.evidence_span_id,meeting.evidence_span_id);
  if(negotiationOwner){
   assert.equal(action.source_unit_id,meeting.source_unit_id,'Negotiation owner requires one complete passage');assert(meeting.end_byte<=action.start_byte,'Meeting must precede its action');
   const passageProofs=new Set(fact_account.evidence_catalog.filter(e=>e.source_unit_id===meeting.source_unit_id).map(e=>e.evidence_span_id));
   const passageMeetings=fact_account.records.filter(r=>r.record_ref.concept_id==='meeting.occurrence'&&r.selected_evidence_span_ids.some(id=>passageProofs.has(id)));
   assert.equal(passageMeetings.length,1,'Multiple meetings in reviewed passage');assert.equal(passageMeetings[0].record_ref.record_id,owner.record_ref.record_id);
  }
  let required=[...new Set([meeting.source_unit_id,action.source_unit_id])];
  if(completeWindow){
   const first=source_units.findIndex(s=>s.source_unit_id===meeting.source_unit_id),last=source_units.findIndex(s=>s.source_unit_id===action.source_unit_id);
   assert(first>=0&&last>first&&last-first<8,'Reviewed window must be bounded and ordered');assert(meeting.end_byte<=action.start_byte);
   const window=source_units.slice(first,last+1);required=window.map(s=>s.source_unit_id);
   const start=window[0].start_byte,end=window.at(-1).end_byte;assert(end-start<=65536);
   assert.equal(entry.source_window_text,canonical_bytes.subarray(start,end).toString('utf8'),'Reviewed window changed');
   const proofs=new Set(fact_account.evidence_catalog.filter(e=>required.includes(e.source_unit_id)).map(e=>e.evidence_span_id));
   const meetings=fact_account.records.filter(r=>r.record_ref.concept_id==='meeting.occurrence'&&r.selected_evidence_span_ids.some(id=>proofs.has(id)));
   assert.equal(meetings.length,1,'Multiple meetings in reviewed window');assert.equal(meetings[0].record_ref.record_id,owner.record_ref.record_id);
  }
  assert.deepEqual(entry.source_units.map(s=>s.source_unit_id),required);
  const indices=entry.source_units.map(unit=>{
   const index=source_units.findIndex(s=>s.source_unit_id===unit.source_unit_id);assert(index>=0);assert.deepEqual(unit,source_units[index]);
   assert(fact_account.source_binding.background_range.source_unit_ids.includes(unit.source_unit_id));
   assert.equal(unit.document_id,fact_account.source_binding.document_id);
   assert.equal(canonical_bytes.subarray(unit.start_byte,unit.end_byte).toString('utf8'),unit.text);
   assert.equal(createHash('sha256').update(unit.text).digest('hex'),unit.text_sha256);return index;
  });
  assert(indices.every((index,i)=>i===0||index===indices[i-1]+1),'Non-contiguous ownership source');
  for(const proof of [action,meeting]){assert.equal(proof.document_id,fact_account.source_binding.document_id);
   assert.equal(canonical_bytes.subarray(proof.start_byte,proof.end_byte).toString('utf8'),proof.quotation);
   const unit=entry.source_units.find(s=>s.source_unit_id===proof.source_unit_id);assert(unit&&proof.start_byte>=unit.start_byte&&proof.end_byte<=unit.end_byte);
  }
  const possible=fact_account.records.filter(r=>r.record_ref.concept_id==='meeting.occurrence'&&r.selected_evidence_span_ids.includes(entry.meeting_evidence_span_id));
  assert.equal(possible.length,1,'Ambiguous selected meeting proof');
  result.set(entry.child_record_id,{kind:'CANDIDATE',candidate_id:entry.owner_record_id,concept_id:'meeting.occurrence',evidence_span_id:entry.meeting_evidence_span_id});
 }
 return result;
}
function extensionMeetingReference({concept_id:concept,value,legacy_material_meeting_members=false}){
 const legacyMaterial=legacy_material_meeting_members&&concept==='process.material_event'&&value.occurrence_scope==null;
 assert(concept==='meeting.attendance'||concept==='governance.decision'||concept==='adviser.advice'||concept==='negotiation.event'
  ||concept==='process.material_event'&&value.occurrence_scope==='MEETING_DETAIL'||legacyMaterial);
 const refs=concept==='governance.decision'||concept==='negotiation.event'||legacyMaterial
  ?(value.related_event_references||[]).filter(r=>r.concept_id==='meeting.occurrence'):[value.meeting_reference];
 assert.equal(refs.length,1);assert(refs[0]?.concept_id==='meeting.occurrence');
 return structuredClone(refs[0]);
}
function assertExtensionHeldRecords(original,current,verifiedApplication){
 const originals=new Map(original.map(row=>[row.record_ref.record_id,row]));
 assert.equal(originals.size,original.length);
 const restored=new Set();
 for(const row of verifiedApplication.fact_account.records){
  const lineage=row.draft_correction_lineage;
  if(!lineage?.structural_hold_repair||!originals.has(lineage.original_record_ref.record_id))continue;
  const id=lineage.original_record_ref.record_id,held=originals.get(id);
  assert(!restored.has(id),'DRAFT_EXTENSION_DUPLICATE_RESTORED_HOLD');
  assert.deepEqual(held.record_ref,lineage.original_record_ref);
  assert.deepEqual(held.checks,lineage.original_checks);
  assert.deepEqual(held.checks.structural,{state:'FAIL',issues:['EVIDENCE_MISSING']});
  assert.equal(held.checks.model.state,'NOT_CHECKED');assert.equal(held.checks.human.state,'NOT_REVIEWED');
  restored.add(id);
 }
 assert.deepEqual(current,original.filter(row=>!restored.has(row.record_ref.record_id)),'DRAFT_EXTENSION_HELD_RECORDS_CHANGED');
}
function extendDraftCorrectionEvents({original_fact_account,original_source_account,original_preparation,
 expected_preparation_id,original_draft_correction_input,fact_account,draft_correction_input,
 legacy_material_meeting_members=false,deferred_record_ids=[],reviewed_meeting_owners=null,
 expected_meeting_owner_review_id=null,source_units=null,canonical_bytes=null,verified_existing_proposal_members=false}){
 assert.equal(typeof verified_existing_proposal_members,'boolean');
 assert(typeof legacy_material_meeting_members==='boolean');
 assert(Array.isArray(deferred_record_ids)&&new Set(deferred_record_ids).size===deferred_record_ids.length);
 const {preparation_id,...prior}=original_preparation;
 assert.equal(preparation_id,expected_preparation_id);
 assert.equal(preparation_id,contentId('combined-reviewed-grouping-packet-preparation',prior));
 const priorLinkIds=new Set(prior.membership_links.map(link=>contentId('combined-event-membership-link',link)));
 assert(prior.assessments.every(a=>priorLinkIds.has(a.target_id)),'DRAFT_EXTENSION_UNMAPPED_ASSESSMENT');
 const original=createCombinedEventAccount({fact_account:original_fact_account,source_account:original_source_account,
  event_draft:prior.event_draft,meeting_anchors:prior.meeting_anchors,membership_links:prior.membership_links,
  assessments:prior.assessments,selected_bid_reference_policy:prior.event_account.selected_bid_reference_policy,
  draft_correction_input:original_draft_correction_input});
 assert.deepEqual(original,prior.event_account,'DRAFT_EXTENSION_PRIOR_CHANGED');
 const applied=verifiedDraftCorrectionApplication(fact_account,draft_correction_input);
 const reviewedOwners=reviewed_meeting_owners===null?new Map():reviewedMeetingReferences({review:reviewed_meeting_owners,
  expected_review_id:expected_meeting_owner_review_id,fact_account,preparation_id,source_units,canonical_bytes,deferred_record_ids,draft_correction_input});
 for(const key of ['analysis_snapshot_id','document_id','canonical_sha256','background_range','read_scope'])
  assert.deepEqual(original_fact_account.source_binding[key],fact_account.source_binding[key]);
 assertExtensionHeldRecords(original_fact_account.held_records,fact_account.held_records,applied);
 const old=new Map(original_fact_account.records.map(r=>[r.record_ref.record_id,r])),current=new Map(fact_account.records.map(r=>[r.record_ref.record_id,r]));
 const used=new Set(prior.event_draft.events.flatMap(e=>[e.anchor,...e.members,...e.context].map(r=>r.record_ref.record_id)));
 for(const id of used){assert(old.has(id)&&current.has(id),'DRAFT_EXTENSION_USED_RECORD_CHANGED');
  for(const key of ['record_ref','record','selected_evidence_span_ids','checks'])assert.deepEqual(current.get(id)[key],old.get(id)[key]);
  for(const evidenceId of old.get(id).selected_evidence_span_ids)assert.deepEqual(
   original_fact_account.evidence_catalog.find(e=>e.evidence_span_id===evidenceId),fact_account.evidence_catalog.find(e=>e.evidence_span_id===evidenceId));
 }
 const added=fact_account.records.filter(r=>!old.has(r.record_ref.record_id));assert(added.length>0);
 assert([...reviewedOwners.keys()].every(id=>added.some(r=>r.record_ref.record_id===id)),'Unused reviewed owner');
 const deferred=new Set(deferred_record_ids);
 assert([...reviewedOwners.keys()].every(id=>!deferred.has(id)),'Reviewed owner cannot be deferred');
 assert(deferred_record_ids.every(id=>added.some(r=>r.record_ref.record_id===id)),'DRAFT_EXTENSION_FOREIGN_DEFERRED_RECORD');
 for(const row of old.values())if(!current.has(row.record_ref.record_id)){
  const successors=added.filter(r=>r.draft_correction_lineage?.original_record_ref.record_id===row.record_ref.record_id);
  assert.equal(successors.length,1);assert(!used.has(row.record_ref.record_id));
  assert.deepEqual(successors[0].draft_correction_lineage.original_value,row.record.value);
 }
 const draft=structuredClone(prior.event_draft);draft.fact_account_id=fact_account.account_id;
 const anchors=structuredClone(prior.meeting_anchors);assert(anchors);
 anchors.schema=DRAFT_CORRECTION_MEETING_ANCHORS_SCHEMA;anchors.ordinary_chronological_account_id=fact_account.source_account_id;
 const resolve=createSelectedReferenceResolver(fact_account,{draft_correction_input});
 const select=row=>({record_ref:structuredClone(row.record_ref),evidence_span_ids:[...row.selected_evidence_span_ids]});
 const changed=new Set(),newEvents=[],proposalLinks=[];
 for(const row of added){
  assert(row.draft_correction_lineage,'DRAFT_EXTENSION_UNVERIFIED_ADDITION');
  const value=row.record.value,concept=row.record_ref.concept_id;
  if(deferred.has(row.record_ref.record_id)){
   assert(value.occurrence_scope!=='MEETING_DETAIL','DRAFT_EXTENSION_REQUIRED_OWNER_DEFERRED');
   continue;
  }
  if(concept==='bid.proposal'){
   assert(!row.draft_correction_lineage.addition);
   assert.equal(resolve({kind:'CANDIDATE',candidate_id:row.record_ref.record_id,concept_id:concept,evidence_span_id:row.selected_evidence_span_ids[0]},concept).state,'RESOLVED');
   draft.events.push({anchor:select(row),members:[],context:[],claims:[]});newEvents.push(row.record_ref.occurrence_id);continue;
  }
  const selection=applied.selections.find(s=>s.selection_id===row.draft_correction_lineage.selection_id);
  if(reviewed_meeting_owners?.schema==='reviewed-extension-meeting-owners/6'&&reviewedOwners.has(row.record_ref.record_id)){
   assert.equal(selection?.correction.source_review.operation,'REBIND_NEGOTIATION_CHILD_TO_REVIEWED_NEGOTIATION','Negotiation owner requires exact checked correction');
   assert.deepEqual(selection.correction.proposed_value,row.record.value);assert.equal(selection.correction.candidate_id,row.draft_correction_lineage.original_record_ref.record_id);
  }
  if(verified_existing_proposal_members&&['source-reviewed-existing-proposal-reference/1','source-reviewed-negotiation-continuation/1'].includes(selection?.correction.version)){
   const event=existingProposalOwner({row,selection,events:draft.events,resolve});
   const member=select(row);event.members.push(member);changed.add(event.anchor.record_ref.occurrence_id);
   const link={fact_account_id:fact_account.account_id,anchor:structuredClone(event.anchor),member:structuredClone(member),relation:'PROPOSAL_COMPONENT'};
   link.anchor.evidence_span_ids.sort();link.member.evidence_span_ids.sort();
   proposalLinks.push({link,assessment:{target_id:contentId('combined-event-membership-link',link),state:'SUPPORTED',assessment_id:selection.correction.source_review.review_id}});
   continue;
  }
  const refs=[reviewedOwners.get(row.record_ref.record_id)||extensionMeetingReference({concept_id:concept,value,legacy_material_meeting_members})];
  const owner=resolve(refs[0],'meeting.occurrence');assert.equal(owner.state,'RESOLVED');
  const events=draft.events.filter(e=>e.anchor.record_ref.record_id===owner.record_ref.record_id);assert.equal(events.length,1);
  const event=events[0];assert.equal(event.claims.length,0);event.members.push(select(row));changed.add(event.anchor.record_ref.occurrence_id);
  const proof=fact_account.evidence_catalog.find(e=>e.evidence_span_id===refs[0].evidence_span_id);assert(proof);
  const child=fact_account.evidence_catalog.find(e=>row.selected_evidence_span_ids.includes(e.evidence_span_id)&&e.source_unit_id===proof.source_unit_id);assert(child);
  anchors.anchors.push({child_occurrence_id:row.record_ref.occurrence_id,meeting_occurrence_id:owner.record_ref.occurrence_id,
   child_candidate_id:row.record_ref.record_id,meeting_candidate_id:owner.record_ref.record_id,document_id:child.document_id,
   source_unit_id:child.source_unit_id,child_evidence_span_id:child.evidence_span_id,meeting_evidence_span_id:proof.evidence_span_id,
   basis:'EXPLICIT_SOURCE_MEETING_REFERENCE',unresolved_reference_id:null,meeting_reference_policy:'VERIFIED_SELECTED_MEETING_OWNER_V2'});
 }
 const membership_links=prior.membership_links.map(link=>({...structuredClone(link),fact_account_id:fact_account.account_id}));
 const assessment_rebinds=membership_links.map((link,index)=>{
  for(const endpoint of ['anchor','member'])assert(used.has(link[endpoint].record_ref.record_id));
  const original_target_id=contentId('combined-event-membership-link',prior.membership_links[index]);
  const matches=prior.assessments.filter(a=>a.target_id===original_target_id);assert.equal(matches.length,1);assert.equal(matches[0].state,'SUPPORTED');
  return {original_target_id,target_id:contentId('combined-event-membership-link',link),state:'SUPPORTED',assessment_id:matches[0].assessment_id,
   basis:'EXACT_UNCHANGED_ENDPOINT_VALUES_AND_EVIDENCE'};
 });
 const assessments=assessment_rebinds.map(({target_id,state,assessment_id})=>({target_id,state,assessment_id}));
 for(const {link,assessment}of proposalLinks){membership_links.push(link);assessments.push(assessment);}
 const event_account=createCombinedEventAccount({fact_account,source_account:applied.source_account,event_draft:draft,
  meeting_anchors:anchors,membership_links,assessments,selected_bid_reference_policy:original.selected_bid_reference_policy,draft_correction_input});
 assert.equal(event_account.events.length,original.events.length+newEvents.length);
 for(const event of original.events)if(!changed.has(event.event_id)){
  const next=event_account.events.find(e=>e.event_id===event.event_id);assert(next);
  for(const key of ['anchor','members','context','claims'])assert.deepEqual(next[key],event[key]);
 }
 const body={schema:'draft-correction-event-extension/1',original_preparation_id:preparation_id,event_account,event_draft:draft,
  meeting_anchors:anchors,membership_links,assessments,assessment_rebinds,changed_event_ids:[...changed],new_event_ids:newEvents,
  ...(legacy_material_meeting_members||deferred_record_ids.length?{legacy_material_meeting_members,deferred_record_ids:[...deferred_record_ids]}:{}),
  ...(reviewed_meeting_owners?{reviewed_meeting_owners:structuredClone(reviewed_meeting_owners)}:{}),
  ...(verified_existing_proposal_members?{verified_existing_proposal_members:true}:{}),
  provider_calls:0,human_acceptance:false,publication:false};
 return {extension_id:contentId('draft-correction-event-extension',body),...body};
}
module.exports={extendDraftCorrectionEvents,extensionMeetingReference,reviewedMeetingReferences,assertExtensionHeldRecords,existingProposalOwner};
