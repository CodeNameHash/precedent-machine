'use strict';

const {createHash}=require('node:crypto');
const {isDeepStrictEqual}=require('node:util');
const {contentId}=require('../storylines/phase0-analysis');
const {validateCombinedReadingGeneration,selectedReferenceLimitations,originalCombinedReadingRecordValue}=require('./combined-reading-generation');
const {projectCombinedSemanticFacts}=require('./combined-semantic-review');
const {createCombinedEventAccount}=require('./combined-event-account');
const {createCombinedLawyerReadingDraft}=require('./combined-lawyer-reading-draft');
const {combinedReadingCardPolicy}=require('./combined-reading-card-policy');
const {selectEventProposalRecord,OWNED_PROPOSAL_CARD_POLICY}=require('./combined-event-proposal-selection');
const SECTIONS=['discussion','advice','decisions','terms','follow_up'];
const clone=value=>structuredClone(value);
const sha=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const claimKey=claim=>JSON.stringify({text:claim.text,references:claim.references.map(reference=>({
  record_ref:reference.record_ref,evidence_span_ids:[...reference.evidence_span_ids].sort()}))});
const normalise=text=>text.toLowerCase().replace(/\s+/gu,' ').trim();
const phrase=(text,value)=>typeof value==='string'&&value.trim().length>0
  &&(` ${normalise(text).replace(/[.,:;!?]/gu,' ')} `).includes(` ${normalise(value).replace(/[.,:;!?]/gu,' ')} `);
function fail(code){throw Error('COMBINED_GENERATED_READING_'+code);}
function checkedId(value,key,kind) {
  const {[key]:id,...body}=value||{};
  if(!id||id!==contentId(kind,body))fail('ACCOUNT_INVALID');
}
function selectedKind(anchor,summary,owned=[],evidence=[],held=[]) {
  const {kind}=combinedReadingCardPolicy({concept_id:anchor.record_ref.concept_id,value:anchor.record.value,owned_records:owned,
    source_record:anchor,source_evidence:evidence,held_fields:held});
  // A joinder records who joined an existing agreement, not all original NDA parties.
  if(kind==='NDA'&&/^\s*(?:customary\s+)?joinder\b/i.test(anchor.record.value.agreement_name||''))return 'EVENT';
  if(kind==='NDA'&&Array.isArray(anchor.record.value.parties)&&anchor.record.value.parties.length===1
    &&typeof anchor.record.value.parties[0]==='string'&&anchor.record.value.parties[0].trim())return 'EVENT';
  if(kind==='NEGOTIATION'&&!anchor.record.value.position_owner?.trim())return 'EVENT';
  return kind==='NEGOTIATION'?(summary.some(row=>row.card_role==='PROPOSAL_TERM')?'PROPOSAL':'EVENT'):kind;
}
function assessmentsFor(review,recordIds) {
  return (review?.assessments||[]).filter(row=>recordIds.has(row.record_ref?.record_id))
    .sort((left,right)=>left.assessment_id.localeCompare(right.assessment_id));
}
function warning(text,prefix) {return `${prefix}, not supplied to the saved generation: ${text}`;}
const exact=(value,keys)=>value&&typeof value==='object'&&!Array.isArray(value)
  &&isDeepStrictEqual(Object.keys(value).sort(),[...keys].sort());
const semanticCore=assessment=>Object.fromEntries(Object.entries(assessment).filter(([key])=>
  !['assessment_id','fact_account_id','source_account_id'].includes(key)));

function createCombinedGeneratedReading({source_account:source,fact_account:facts,event_account:existing,
  generations,meeting_anchors=null,reference_limitations:referenceLimitations=null,semantic_review:semanticReview=null,
  semantic_review_rebinds:semanticRebinds=[],selected_bid_reference_policy=null,source_origin_snapshot=null,draft_correction_input=null,
  meeting_kind_review=null}={}) {
  checkedId(facts,'account_id','combined-fact-account');checkedId(existing,'event_account_id','combined-event-account');
  if(existing.fact_account_id!==facts.account_id||contentId('ordinary-chronological-account',source)!==facts.source_account_id
    ||!Array.isArray(generations)||!generations.length)fail('INPUT_INVALID');
  if((existing.selected_bid_reference_policy||null)!==selected_bid_reference_policy)fail('BID_REFERENCE_POLICY_CHANGED');
  const reviewedKinds=meeting_kind_review?require('./combined-meeting-kind-review').validateMeetingKindReview({
    fact_account:facts,event_account:existing,review:meeting_kind_review,semantic_review:semanticReview}):new Map();
  const factsById=new Map(facts.records.map(row=>[row.record_ref.record_id,row]));
  const evidenceById=new Map(facts.evidence_catalog.map(row=>[row.evidence_span_id,row]));
  const eventsById=new Map(existing.events.map(row=>[row.event_id,row]));
  const selected=[],selectedIds=new Set(),lineage=[];
  const rebinds=new Map(),usedPairs=new Set();
  if(!Array.isArray(semanticRebinds))fail('SEMANTIC_REBIND_INVALID');
  for(const row of semanticRebinds) {
    if(!exact(row,['original_review_id','current_review_id','assessment_pairs'])
      ||!/^combined-semantic-review:[a-f0-9]{64}$/.test(row.original_review_id||'')
      ||row.current_review_id!==semanticReview?.review_id||row.original_review_id===row.current_review_id
      ||rebinds.has(row.original_review_id)||!Array.isArray(row.assessment_pairs)||!row.assessment_pairs.length
      ||row.assessment_pairs.some(pair=>!exact(pair,['original_assessment_id','current_assessment_id'])
        ||!/^combined-recorded-semantic-assessment:[a-f0-9]{64}$/.test(pair.original_assessment_id||'')
        ||!/^combined-recorded-semantic-assessment:[a-f0-9]{64}$/.test(pair.current_assessment_id||''))
      ||new Set(row.assessment_pairs.map(pair=>pair.original_assessment_id)).size!==row.assessment_pairs.length
      ||new Set(row.assessment_pairs.map(pair=>pair.current_assessment_id)).size!==row.assessment_pairs.length)fail('SEMANTIC_REBIND_INVALID');
    rebinds.set(row.original_review_id,row);
  }
  const currentLimitations=selectedReferenceLimitations(referenceLimitations,facts);
  if(semanticReview)projectCombinedSemanticFacts({fact_account:facts,source_account:source,review:semanticReview,
    expected_review_id:semanticReview.review_id});
  for(const generation of generations) {
    if(!generation||Object.keys(generation).some(key=>!['request','output','event_ids'].includes(key)))fail('GENERATION_INVALID');
    const {request,output}=generation;
    validateCombinedReadingGeneration(output,request);
    const ids=generation.event_ids||request.event_ids;
    if(!Array.isArray(ids)||!ids.length||new Set(ids).size!==ids.length||ids.some(id=>!request.event_ids.includes(id)))fail('EVENT_SELECTION_INVALID');
    const bound=request.binding.source_binding,current=facts.source_binding;
    if(bound.document_id!==current.document_id||bound.canonical_sha256!==current.canonical_sha256
      ||!isDeepStrictEqual(bound.background_range,current.background_range)
      ||!isDeepStrictEqual(bound.source_collection,current.source_collection))fail('SOURCE_BINDING_CHANGED');
    const originalLimitationState=request.reference_limitations_binding?.state||'NOT_SUPPLIED';
    const limitationsBound=originalLimitationState==='RECORDED_ISSUES_BOUND';
    if(limitationsBound&&!referenceLimitations)fail('REFERENCE_LIMITATIONS_UNAVAILABLE');
    const picked=[],selectedRecordIds=new Set();
    for(const id of ids) {
      const event=eventsById.get(id),input=request.events.find(row=>row.event_id===id),proposed=output.proposed_claims.find(row=>row.event_id===id);
      if(!event||selectedIds.has(id)||event.presentation.membership.state==='HELD')fail('EVENT_UNAVAILABLE');
      for(const field of ['anchor','members','context'])if(!isDeepStrictEqual(input[field],event[field]))fail('SELECTED_MEMBERSHIP_CHANGED');
      const eventRecordIds=new Set([...event.members,...event.context].map(row=>row.record_ref.record_id));
      eventRecordIds.forEach(recordId=>selectedRecordIds.add(recordId));
      const limitations=currentLimitations.filter(issue=>eventRecordIds.has(issue.related_record_ref.record_id));
      if(limitationsBound?!isDeepStrictEqual(input.reference_limitations||[],limitations):(input.reference_limitations||[]).length) {
        fail('SELECTED_REFERENCE_LIMITATIONS_CHANGED');
      }
      for(const reference of [...event.members,...event.context]) {
        const record=factsById.get(reference.record_ref.record_id),prior=request.records.find(row=>row.record_ref.record_id===reference.record_ref.record_id);
        if(!record||!prior||!isDeepStrictEqual(record.record_ref,prior.record_ref)||!isDeepStrictEqual(record.record.value,originalCombinedReadingRecordValue(request,prior))
          ||!isDeepStrictEqual(record.selected_evidence_span_ids,prior.selected_evidence_span_ids))fail('SELECTED_RECORD_CHANGED');
        if(record.checks?.structural?.state!=='PASS'||['CONFLICTING','UNRESOLVED'].includes(record.checks?.model?.state))fail('SELECTED_RECORD_HELD');
        for(const evidenceId of reference.evidence_span_ids) {
          const earlier=request.evidence_bank.find(row=>row.evidence_span_id===evidenceId),now=evidenceById.get(evidenceId);
          if(!earlier||!now||['document_id','source_unit_id','start_byte','end_byte','quotation'].some(key=>earlier[key]!==now[key]))fail('SELECTED_EVIDENCE_CHANGED');
        }
      }
      const reuseLimitations=limitationsBound?[]:limitations.map(issue=>warning(issue.reference_text,'Current reference warning'));
      const entry={event,proposed,reuseLimitations,eventRecordIds,ownedProposalPolicy:request.event_card_policy===OWNED_PROPOSAL_CARD_POLICY};
      selectedIds.add(id);selected.push(entry);picked.push(entry);
    }
    const reviewBinding=request.semantic_review_binding;
    const currentAssessments=assessmentsFor(semanticReview,selectedRecordIds);
    let semanticReuse='NOT_SUPPLIED_TO_ORIGINAL_GENERATION',semanticRebind=null;
    if(reviewBinding) {
      if(!semanticReview)fail('SEMANTIC_REVIEW_UNAVAILABLE');
      const originalAssessments=assessmentsFor({assessments:reviewBinding.assessments},selectedRecordIds);
      if(!isDeepStrictEqual(originalAssessments,currentAssessments)) {
        const permitted=rebinds.get(reviewBinding.review_id),pairs=[];
        if(!permitted||originalAssessments.length!==currentAssessments.length)fail('SELECTED_SEMANTIC_ASSESSMENTS_CHANGED');
        for(const before of originalAssessments) {
          const after=currentAssessments.find(row=>row.field===before.field&&isDeepStrictEqual(row.record_ref,before.record_ref));
          checkedId(before,'assessment_id','combined-recorded-semantic-assessment');
          if(after)checkedId(after,'assessment_id','combined-recorded-semantic-assessment');
          if(!after||!isDeepStrictEqual(semanticCore(before),semanticCore(after))
            ||before.fact_account_id!==request.binding.fact_account_id||before.source_account_id!==request.binding.source_account_id
            ||after.fact_account_id!==facts.account_id||after.source_account_id!==facts.source_account_id)fail('SEMANTIC_REBIND_MEANING_CHANGED');
          if(before.assessment_id!==after.assessment_id) {
            const pair=permitted.assessment_pairs.find(row=>row.original_assessment_id===before.assessment_id&&row.current_assessment_id===after.assessment_id);
            if(!pair)fail('SEMANTIC_REBIND_PAIR_MISSING');
            pairs.push(clone(pair));usedPairs.add(`${permitted.original_review_id}|${pair.original_assessment_id}`);
          }
        }
        const masks=[];
        for(const recordId of new Set(originalAssessments.map(row=>row.record_ref.record_id))) {
          const before=clone(request.records.find(row=>row.record_ref.record_id===recordId).value),after=clone(factsById.get(recordId).record.value);
          for(const row of originalAssessments.filter(row=>row.record_ref.record_id===recordId))if(row.field!=='concept_id')before[row.field]=null;
          for(const row of currentAssessments.filter(row=>row.record_ref.record_id===recordId))if(row.field!=='concept_id')after[row.field]=null;
          if(!isDeepStrictEqual(before,after))fail('SEMANTIC_REBIND_MASK_CHANGED');
          masks.push({record_ref:clone(factsById.get(recordId).record_ref),safe_value:after});
        }
        const body={original_review_id:reviewBinding.review_id,current_review_id:semanticReview.review_id,
          original_fact_account_id:request.binding.fact_account_id,current_fact_account_id:facts.account_id,
          assessment_pairs:pairs,unchanged_safe_values:masks,source_semantics:'UNCHANGED_RECORDED_HOLDS_ONLY',human_review:'NOT_REVIEWED',fact_acceptance:false};
        semanticRebind={...body,rebind_id:contentId('combined-reading-semantic-review-rebind',body)};
      }
      semanticReuse=semanticRebind?'EXPLICIT_UNCHANGED_SELECTED_HOLD_REBIND':'EXACT_SELECTED_EVENT_ASSESSMENTS';
    } else for(const assessment of currentAssessments) {
      for(const entry of picked)if(entry.eventRecordIds.has(assessment.record_ref.record_id)) {
        entry.reuseLimitations.push(warning(assessment.issue,'Current semantic warning'));
      }
    }
    const referenceWarningCount=picked.reduce((sum,row)=>sum+row.reuseLimitations
      .filter(value=>value.startsWith('Current reference warning')).length,0);
    const semanticWarningCount=picked.reduce((sum,row)=>sum+row.reuseLimitations
      .filter(value=>value.startsWith('Current semantic warning')).length,0);
    lineage.push({request_id:request.request_id,output_sha256:sha(output),selected_event_ids:[...ids],
      original_fact_account_id:request.binding.fact_account_id,current_fact_account_id:facts.account_id,
      current_reference_limitations_id:referenceLimitations?.reference_limitations_id||null,
      original_reference_limitations_id:request.reference_limitations_binding?.reference_limitations_id||null,
      original_reference_limitations_state:originalLimitationState,current_reference_warning_count:referenceWarningCount,
      original_semantic_review_id:reviewBinding?.review_id||null,current_semantic_review_id:semanticReview?.review_id||null,
      current_semantic_warning_count:semanticWarningCount,semantic_review_reuse:semanticReuse,
      ...(semanticRebind?{semantic_review_rebind:semanticRebind}:{}),
      rebinding:limitationsBound?'EXACT_SELECTED_REFERENCES_VALUES_EVIDENCE_MEMBERSHIP_AND_REFERENCE_LIMITATIONS_ONLY':
        'EXACT_SELECTED_REFERENCES_VALUES_EVIDENCE_MEMBERSHIP_WITH_LATER_WARNINGS_VISIBLE',
      source_semantics:'NOT_CHECKED',human:'NOT_REVIEWED'});
  }
  for(const row of semanticRebinds)for(const pair of row.assessment_pairs)
    if(!usedPairs.has(`${row.original_review_id}|${pair.original_assessment_id}`))fail('SEMANTIC_REBIND_UNUSED_PAIR');
  const eventDrafts=[],placementsByEvent=new Map(),membershipLinks=[],assessments=[];
  const presentationHints=[];
  const proposedByEvent=new Map(selected.map(row=>[row.event.event_id,row.proposed]));
  const proposalPolicyByEvent=new Map(selected.map(row=>[row.event.event_id,row.ownedProposalPolicy]));
  for(const id of reviewedKinds.keys())if(!proposedByEvent.has(id))fail('MEETING_KIND_REVIEW_UNUSED');
  for(const event of existing.events) {
    const proposed=proposedByEvent.get(event.event_id);
    const membershipState=event.membership_checks.model;
    if(['SUPPORTED','CONFLICTING','UNRESOLVED'].includes(membershipState.state))assessments.push({target_id:event.membership_id,state:membershipState.state,assessment_id:membershipState.assessment_id});
    for(const link of event.membership_links||[]) {
      membershipLinks.push(Object.fromEntries(['fact_account_id','anchor','member','relation'].map(key=>[key,clone(link[key])])));
      if(link.checks.model.state!=='SUPPORTED')fail('MEMBERSHIP_PROOF_UNCHECKED');
      assessments.push({target_id:link.link_id,state:'SUPPORTED',assessment_id:link.checks.model.assessment_id});
    }
    if(!proposed) {
      eventDrafts.push({anchor:clone(event.anchor),members:clone(event.members.slice(1)),context:clone(event.context),claims:[]});
      continue;
    }
    const claims=[],placements=[],claimIndexes=new Map();
    const add=(claim,detail_section,card_role='NONE',term_label=null)=>{
      const core={text:claim.text,references:clone(claim.references)};
      const key=claimKey(core);
      let index=claimIndexes.get(key);
      if(index===undefined){index=claims.length;claimIndexes.set(key,index);claims.push(core);placements.push({index,detail_section,card_role,term_label});}
      else if(card_role!=='NONE')Object.assign(placements.find(row=>row.index===index),{detail_section,card_role,term_label});
      else if(placements.find(row=>row.index===index).card_role==='NONE')placements.find(row=>row.index===index).detail_section=detail_section;
      return index;
    };
    const ownedBoardRecords=event.members.filter(row=>row.record_ref.concept_id==='governance.decision')
      .map(row=>factsById.get(row.record_ref.record_id)).filter(record=>record.checks?.structural?.state==='PASS'
        &&['SUPPORTED','NOT_CHECKED'].includes(record.checks?.model?.state)&&record.selected_evidence_span_ids?.length
        &&!(semanticReview?.assessments||[]).some(assessment=>assessment.record_ref.record_id===record.record_ref.record_id
          &&['concept_id','decision_body'].includes(assessment.field)))
      .map(record=>({concept_id:record.record_ref.concept_id,value:record.record.value}));
    const anchor=factsById.get(event.anchor.record_ref.record_id);
    const proposalRecord=proposalPolicyByEvent.get(event.event_id)?selectEventProposalRecord({event,records:factsById,
      heldFields:id=>(semanticReview?.assessments||[]).filter(row=>row.record_ref.record_id===id)}):null;
    const identity=proposalRecord||anchor,originalKind=selectedKind(identity,proposed.summary,ownedBoardRecords,
      facts.evidence_catalog.filter(row=>event.anchor.evidence_span_ids.includes(row.evidence_span_id)),
      (semanticReview?.assessments||[]).filter(row=>row.record_ref.record_id===identity.record_ref.record_id));
    if(reviewedKinds.has(event.event_id)&&originalKind!=='BOARD')fail('MEETING_KIND_REVIEW_NOT_BOARD');
    const kind=reviewedKinds.get(event.event_id)||originalKind;
    const titleIndex=add(proposed.title,'discussion');
    const redundant=proposed.summary.filter(row=>kind==='PROPOSAL'&&row.term_label==='STATUS'&&phrase(proposed.title.text,row.text));
    const canSuppress=proposed.summary.some(row=>row.card_role==='PROPOSAL_TERM'&&!redundant.includes(row));
    for(const row of proposed.summary)add(row,row.detail_section,
      kind==='BOARD'&&row.card_role==='EVENT_POINT'?'BOARD_POINT':
      kind==='NDA'&&row.card_role==='NDA_STANDSTILL'&&row.detail_section!=='terms'?'NONE':
        kind==='EVENT'&&(row.card_role==='NDA_STANDSTILL'||row.card_role==='PROPOSAL_TERM'
          ||reviewedKinds.has(event.event_id)&&['BOARD_POINT','BOARD_DETERMINATION'].includes(row.card_role))?'EVENT_POINT':row.card_role,
      kind==='EVENT'&&row.card_role==='PROPOSAL_TERM'?null:row.term_label);
    for(const section of SECTIONS)for(const row of proposed.detail[section])add(row,section);
    eventDrafts.push({anchor:clone(event.anchor),members:clone(event.members.slice(1)),context:clone(event.context),claims});
    const identities=kind==='BOARD'?event.members.filter(row=>row.record_ref.concept_id==='meeting.attendance').map(row=>row.record_ref.record_id)
      :['PROPOSAL','NDA'].includes(kind)?[identity.record_ref.record_id]:[];
    placementsByEvent.set(event.event_id,{kind,titleIndex,placements,identities,titleRecordId:anchor.record_ref.record_id});
    if(kind==='PROPOSAL') {
      const party=identity.record_ref.concept_id==='bid.proposal'?identity.record.value.bidder:identity.record.value.position_owner;
      presentationHints.push({event_id:event.event_id,suppress_repeated_party_row:phrase(proposed.title.text,party),
        party_record_id:identity.record_ref.record_id,title_text:proposed.title.text,
        repeated_status_claim_indexes:canSuppress?redundant.map(row=>claimIndexes.get(claimKey(row))):[]});
    }
  }
  const account=createCombinedEventAccount({source_account:source,fact_account:facts,
    event_draft:{fact_account_id:facts.account_id,events:eventDrafts},meeting_anchors,assessments,membership_links:membershipLinks,selected_bid_reference_policy,draft_correction_input});
  const unitIds=require('./combined-source-collection').selectedSourceIds(facts.source_binding),indexByUnit=new Map(unitIds.map((id,index)=>[id,index]));
  const sourceBody={schema:'storylines-combined-lawyer-reading-source-index/1.0.0',fact_account_id:facts.account_id,
    source_units:unitIds.map((source_unit_id,index)=>({index,source_unit_id})),evidence:facts.evidence_catalog.map(row=>({
      evidence_span_id:row.evidence_span_id,source_unit_id:row.source_unit_id,index:indexByUnit.get(row.source_unit_id)}))};
  const source_index={...sourceBody,source_index_id:contentId('combined-lawyer-reading-source-index',sourceBody)};
  const generatedLimitations=selected.map(({event,proposed,reuseLimitations})=>({event_id:event.event_id,
    limitations:[...new Set([...clone(proposed.limitations),...reuseLimitations])]}));
  const layouts=account.events.filter(event=>selectedIds.has(event.event_id)).map(event=>{
    const selected=placementsByEvent.get(event.event_id);
    return {event_id:event.event_id,kind:selected.kind,title_record_id:selected.titleRecordId,
      title_claim_id:event.claims[selected.titleIndex].claim_id,identity_record_ids:selected.identities,
      claims:selected.placements.map(({index,...placement})=>({...placement,claim_id:event.claims[index].claim_id})),relationships:[],
      reading_limitations:clone(generatedLimitations.find(row=>row.event_id===event.event_id).limitations)};
  });
  const layoutBody={schema:'storylines-combined-lawyer-reading-layout/1.0.0',order:'CHRONOLOGICAL',fact_account_id:facts.account_id,
    event_account_id:account.event_account_id,source_index_id:source_index.source_index_id,events:layouts,
    views:{process:[],documents:[],advisers:[]}};
  const layout={...layoutBody,layout_id:contentId('combined-lawyer-reading-layout',layoutBody)};
  const reading=createCombinedLawyerReadingDraft({source_account:source,fact_account:facts,event_account:account,source_index,layout,source_origin_snapshot,draft_correction_input});
  for(const row of lineage)if(row.original_fact_account_id!==row.current_fact_account_id) {
    const generation=generations.find(item=>item.request.request_id===row.request_id),mapping=[];
    for(const eventId of row.selected_event_ids) {
      const previous=generation.request.events.find(event=>event.event_id===eventId),current=account.events.find(event=>event.event_id===eventId);
      for(const claim of current.claims) {
        const oldBody={fact_account_id:row.original_fact_account_id,membership_id:previous.membership_id,text:claim.text,references:clone(claim.references)};
        mapping.push({event_id:eventId,original_membership_id:previous.membership_id,current_membership_id:current.membership_id,
          original_claim_id:contentId('combined-event-claim',oldBody),current_claim_id:claim.claim_id,
          text:claim.text,references:clone(claim.references)});
      }
    }
    row.claim_rebindings=mapping;
    row.claim_rebinding_basis='EXACT_ORIGINAL_GENERATED_TEXT_AND_SELECTED_REFERENCES';
  }
  const hints=presentationHints.map(({repeated_status_claim_indexes,...hint})=>({...hint,
    suppress_repeated_status_claim_ids:repeated_status_claim_indexes.map(index=>account.events.find(event=>event.event_id===hint.event_id).claims[index].claim_id)}));
  return {...reading,event_account:account,source_index,layout,generation_lineage:lineage,
    ...(meeting_kind_review?{meeting_kind_review:clone(meeting_kind_review)}:{}),
    generated_limitations:generatedLimitations,
    presentation_hints:{draft_revision:reading.revision,events:hints},
    reference_limitations_state:referenceLimitations?'RECORDED_ISSUES_BOUND':'NOT_SUPPLIED',
    source_semantics:'NOT_CHECKED',human_review_state:'NOT_REVIEWED',fact_acceptance:false};
}
module.exports={createCombinedGeneratedReading};
