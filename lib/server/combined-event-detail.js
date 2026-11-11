'use strict';
const {isDeepStrictEqual}=require('node:util');
const {createHash}=require('node:crypto');
const {contentId}=require('../storylines/phase0-analysis');
const {createCombinedLawyerReadingDraft}=require('./combined-lawyer-reading-draft');
const {selectEventProposalRecord}=require('./combined-event-proposal-selection');
const clone=v=>structuredClone(v);
const fail=code=>{throw Error('COMBINED_EVENT_DETAIL_'+code);};
const ACTIONS={CHANGES:'Changes',RESPONDS_TO:'Responds to',FOLLOWS:'Follows',SAME_SUBJECT:'Concerns the same subject as'};
const unknown=reason=>({status:'UNKNOWN',value:null,reason,references:[],claim_ids:[]});

function createCombinedEventDetailPreparation(input,options={}){
  const occurrenceSource=options.reported_occurrence_source==null?null:clone(options.reported_occurrence_source);
  if(occurrenceSource&&Buffer.isBuffer(options.reported_occurrence_source.canonical_bytes)){
    occurrenceSource.canonical_bytes=Buffer.from(options.reported_occurrence_source.canonical_bytes);
  }
  const correction=input.draft_correction_input==null?null:
    require('./draft-correction-selection').createDraftCorrectionContext(input.draft_correction_input);
  input=clone(input);
  if(correction!==null)input.draft_correction_input=correction;
  const reading=createCombinedLawyerReadingDraft(input);
  const proposalSourceContexts=require('./combined-proposal-source-context').selectProposalSourceContexts({basis:input});
  const calculationAssociations=require('./combined-calculation-associations').selectReviewedCalculationAssociations({basis:input});
  const {fact_account:facts,event_account:account,layout,source_index}=input;
  const reviewed=input.semantic_review?require('./combined-semantic-review').projectCombinedSemanticFacts({
    fact_account:facts,source_account:input.source_account,review:input.semantic_review,
    expected_review_id:input.semantic_review.review_id}):null;
  const reviewedRecords=new Map([...(reviewed?.records||[]),...(reviewed?.excluded_records||[])]
    .map(row=>[row.record_ref.record_id,row]));
  const holds=id=>reviewedRecords.get(id)?.held_fields||[];
  const records=new Map(facts.records.map(r=>{
    const selected=reviewedRecords.get(r.record_ref.record_id);
    return [r.record_ref.record_id,selected?.safe_value?{...r,record:{...r.record,value:selected.safe_value}}:r];
  }));
  const events=new Map(account.events.map(e=>[e.event_id,e]));
  const display=new Map(reading.draft.events.map(e=>[e.id,e]));
  const placements=new Map(layout.events.map(e=>[e.event_id,e]));
  const evidence=new Map(facts.evidence_catalog.map(e=>[e.evidence_span_id,e]));
  const indices=new Map(source_index.source_units.map(s=>[s.source_unit_id,s.index]));
  const owners=new Map();
  for(const event of account.events)for(const member of event.members){
    const id=member.record_ref.record_id;if(owners.has(id))fail('DUPLICATE_OWNER');owners.set(id,event.event_id);
  }
  const safe=r=>r&&r.checks?.structural?.state==='PASS'&&!['CONFLICTING','UNRESOLVED'].includes(r.checks?.model?.state)
    &&!holds(r.record_ref.record_id).some(row=>row.field==='concept_id');
  const getRecord=id=>{const r=records.get(id);if(!safe(r))fail('HELD_OR_MISSING_RECORD');return r;};
  const ref=(r,ids=r.selected_evidence_span_ids)=>({record_ref:clone(r.record_ref),evidence_span_ids:clone(ids),source_indices:[...new Set(ids.map(id=>{
    const e=evidence.get(id);if(!e||!indices.has(e.source_unit_id))fail('EVIDENCE_UNAVAILABLE');
    return indices.get(e.source_unit_id);
  }))].sort((a,b)=>a-b),owner_event_id:owners.get(r.record_ref.record_id)||null});
  const selectedClaims=event=>{
    const selected=new Set(placements.get(event.event_id)?.claims.map(c=>c.claim_id)||[]);
    return event.claims.filter(c=>selected.has(c.claim_id)&&c.presentation.state!=='HELD');
  };
  const bound=(r,event)=>({references:[ref(r)],claim_ids:selectedClaims(event).filter(c=>c.references.some(x=>x.record_ref.record_id===r.record_ref.record_id)).map(c=>c.claim_id),
    claim_association:'SHARED_RECORD_REFERENCE_NOT_FIELD_IDENTITY'});
  const field=(r,key,event)=>holds(r.record_ref.record_id).some(row=>row.field===key)
    ?{...unknown('This field is withheld after source review.'),field:key,references:[ref(r)]}
    :r.record.value[key]===null||r.record.value[key]===undefined||r.record.value[key]===''
      ?unknown('Not stated in this selected field.'):{status:'STATED',value:clone(r.record.value[key]),...bound(r,event),field:key};
  const typedReference=(reference,target)=>reference?.kind==='CANDIDATE'&&reference.candidate_id===target.record_ref.record_id
    &&reference.concept_id===target.record_ref.concept_id&&target.selected_evidence_span_ids.includes(reference.evidence_span_id);
  let sourceAnchorResolver;
  const calculationSourceTargets=new Map(),calculationReferenceIssues=[];
  for(const record of records.values()){
    if(!safe(record)||record.record_ref.concept_id!=='process.consideration_calculation')continue;
    const targets=[],issues=[];
    for(const reference of record.record.value.related_event_references||[]){
      if(reference?.kind!=='SOURCE_ANCHOR'||reference.concept_id!=='bid.proposal')continue;
      sourceAnchorResolver??=require('../storylines/selected-reference-resolver').createSelectedReferenceResolver(facts,{draft_correction_input:correction});
      const resolved=record.selected_evidence_span_ids.includes(reference.evidence_span_id)
        ?sourceAnchorResolver(reference,'bid.proposal'):{state:'UNRESOLVED',reason:'EVIDENCE_NOT_SELECTED'};
      if(resolved.state==='RESOLVED')targets.push(resolved.record_ref);
      else issues.push({calculation_record_ref:clone(record.record_ref),reference:{kind:'SOURCE_ANCHOR',concept_id:'bid.proposal',
        ...Object.fromEntries([['evidence_span_id',/^evidence-span:[a-f0-9]{64}$/],['document_id',/^[a-f0-9]{64}$/],
          ['source_unit_id',/^source-unit:[a-f0-9]{64}$/]].filter(([key,pattern])=>typeof reference[key]==='string'&&pattern.test(reference[key]))
          .map(([key])=>[key,reference[key]]))},reason:resolved.reason,
        display_effect:'CALCULATION_NOT_ASSOCIATED'});
    }
    calculationSourceTargets.set(record.record_ref.record_id,{targets,blocked:issues.length>0});
    calculationReferenceIssues.push(...issues);
  }
  const pointsTo=(r,target)=>{
    const selected=calculationSourceTargets.get(r.record_ref.record_id);
    if(selected?.blocked)return false;
    return (r.record.value.related_event_references||[]).some(reference=>typedReference(reference,target))
      ||(selected?.targets||[]).some(reference=>isDeepStrictEqual(reference,target.record_ref));
  };
  const recordRow=(r,event)=>({concept_id:r.record_ref.concept_id,status:'STATED',value:clone(r.record.value),...bound(r,event),
    ...(holds(r.record_ref.record_id).length?{held_fields:clone(holds(r.record_ref.record_id))}:{})});
  const claimProof=(claim,event)=>({claim_id:claim.claim_id,text:claim.text,
    placement:clone(placements.get(event.event_id)?.claims.find(p=>p.claim_id===claim.claim_id)||null),
    references:claim.references.map(reference=>{
    const r=getRecord(reference.record_ref.record_id);
    if(!isDeepStrictEqual(reference.record_ref,r.record_ref)||reference.evidence_span_ids.some(id=>!r.selected_evidence_span_ids.includes(id)))fail('CLAIM_BINDING_INVALID');
    return ref(r,reference.evidence_span_ids);
  }),owner_event_id:event.event_id,status:'PROPOSED_SOURCE_BOUND_CLAIM'});
  function eventHeader(event){
    const r=getRecord(event.anchor.record_ref.record_id),v=r.record.value;
    const selected=placements.get(event.event_id),title=selectedClaims(event).find(c=>c.claim_id===selected?.title_claim_id);
    return {event_id:event.event_id,kind:placements.get(event.event_id)?.kind||'EVENT',date:clone(display.get(event.event_id)?.date||null),
      title:v.proposal_label||v.meeting_label||v.agreement_name||v.subject||v.disclosed_role||null,
      display_title:title?claimProof(title,event):null,
      subjects:event.members.map(x=>records.get(x.record_ref.record_id)).filter(r=>safe(r)&&typeof r.record.value.subject==='string'&&r.record.value.subject.trim())
        .map(r=>field(r,'subject',event)),
      concept_id:r.record_ref.concept_id,reference:ref(r)};
  }
  function calculation(r,event){
    const v=r.record.value,comparison=v.inputs?.filter(i=>i.input_role==='COMPARISON_PRICE')||[];
    let reported=null;
    const occurrence=Object.hasOwn(v,'reported_result_clause')||Object.hasOwn(v,'reported_comparison_text');
    if(Object.hasOwn(v,'reported_result_text')&&holds(r.record_ref.record_id).some(row=>['reported_result_text','result_amount','result_unit','calculation_kind','result_origin',...(occurrence?['reported_result_clause','reported_comparison_text','subject','inputs','result_basis']:[])].includes(row.field)))fail('REPORTED_RESULT_HELD');
    if(Object.hasOwn(v,'reported_result_text')&&v.calculation_kind==='PREMIUM'&&v.result_unit==='PERCENT'){
      if(occurrence){
        const checked=require('./combined-reported-occurrence').verifyCombinedReportedOccurrence({fact_account:facts,record:r,context:occurrenceSource});
        reported={status:'SOURCE_REPORTED',text:v.reported_result_text,references:[ref(r,checked.evidence_span_ids)],
          arithmetic_verification:'NOT_PERFORMED',occurrence_proof_id:checked.proof.proof_id,
          proof_scope:checked.proof.scope,semantic_field_audit:'REQUIRED'};
      }else{
      const matches=r.selected_evidence_span_ids.filter(id=>{
        try{require('../storylines/phase2-reported-calculation-profile').verifyReportedResultQuotation(v,evidence.get(id)?.quotation);return true;}catch{return false;}
      });
      if(matches.length!==1)fail('REPORTED_RESULT_SOURCE_NOT_UNIQUE');
      reported={status:'SOURCE_REPORTED',text:v.reported_result_text,references:[ref(r,matches)],arithmetic_verification:'NOT_PERFORMED'};
      }
    }
    return {...recordRow(r,event),calculation_kind:v.calculation_kind,
      ...(reported?{reported_result:reported}:{}),
      result:{status:v.result_origin==='SOURCE_REPORTED'?'STATED':'UNKNOWN',amount:v.result_amount,unit:v.result_unit,
        basis:v.result_basis,currency:v.result_currency,origin:v.result_origin},
      subject:v.subject,inputs:clone(v.inputs||[]),formula:v.formula,conversion_formula:v.conversion_formula,
      conversion_inputs:clone(v.conversion_inputs||[]),
      basis_status:!comparison.length?(reported?'COMPARISON_AMOUNT_NOT_STATED':'NOT_A_PREMIUM_BASIS'):comparison.some(i=>i.amount===null)?'COMPARISON_AMOUNT_NOT_STATED':'INPUTS_STATED_NOT_RECALCULATED',
      premium_basis_kind:v.calculation_kind!=='PREMIUM'?null:(v.inputs||[]).some(i=>i.input_role==='CONSIDERATION_COMPONENT')
        ?'CONSIDERATION_COMPONENT_COMPARISON':'OTHER_COMPARISON_NOT_AN_OFFER_PRICE',
      qualifier_status:reported?'EXACT_REPORTED_RESULT_TEXT':'PRESERVE_SUBJECT_AND_INPUT_LABELS_NO_SEPARATE_TYPED_QUALIFIER',
      new_calculation_performed:false};
  }
  function snapshot(event){
    const anchor=selectEventProposalRecord({event,records,heldFields:holds})||getRecord(event.anchor.record_ref.record_id),
      members=event.members.map(x=>getRecord(x.record_ref.record_id));
    return {event:eventHeader(event),consideration:anchor.record_ref.concept_id==='bid.proposal'?field(anchor,'consideration',event)
      :field(anchor,'disclosed_position',event),
      terms_and_conditions:members.filter(r=>r.record_ref.concept_id==='negotiation.event'||r.record_ref.concept_id.startsWith('exclusivity.')
        ||(Array.isArray(r.record.value.conditions)&&r.record.value.conditions.length)).map(r=>recordRow(r,event))};
  }
  function getEventDetail(eventId){
    const event=events.get(eventId),selected=placements.get(eventId);
    if(!event||!selected||!display.has(eventId)||event.presentation.membership.state==='HELD')fail('EVENT_UNAVAILABLE');
    const anchor=getRecord(event.anchor.record_ref.record_id),members=event.members.map(x=>getRecord(x.record_ref.record_id));
    const related=(selected.relationships||[]).map(rel=>{
      const target=events.get(rel.event_id),claim=selectedClaims(event).find(c=>c.claim_id===rel.claim_id);
      if(!target||!claim||!ACTIONS[rel.relationship])fail('RELATIONSHIP_INVALID');
      return {relationship:rel.relationship,action_label:ACTIONS[rel.relationship],event:eventHeader(target),
        proof:claimProof(claim,event),orders_events:rel.orders_events??false};
    });
    const inbound=layout.events.flatMap(placement=>{
      const owner=events.get(placement.event_id);
      if(!owner||owner.event_id===eventId||!display.has(owner.event_id)||owner.presentation.membership.state==='HELD')return [];
      return (placement.relationships||[]).filter(rel=>rel.event_id===eventId).map(rel=>{
        const claim=selectedClaims(owner).find(c=>c.claim_id===rel.claim_id);
        if(!claim||!ACTIONS[rel.relationship])fail('RELATIONSHIP_INVALID');
        return {source_event_id:owner.event_id,target_event_id:eventId,relationship:rel.relationship,
          action_label:ACTIONS[rel.relationship],orders_events:rel.orders_events??false,
          event:eventHeader(owner),proof:claimProof(claim,owner)};
      });
    });
    const calculationRows=members.filter(r=>r.record_ref.concept_id==='process.consideration_calculation').map(r=>calculation(r,event));
    let proposal=null;
    if(selected.kind==='PROPOSAL'){
      const proposalRecord=selectEventProposalRecord({event,records,heldFields:holds});
      if(!proposalRecord||!safe(proposalRecord))fail('PROPOSAL_IDENTITY_INVALID');
      const isBid=proposalRecord.record_ref.concept_id==='bid.proposal';
      const actor=isBid?proposalRecord.record.value.bidder:proposalRecord.record.value.position_owner;
      const target=isBid?proposalRecord.record.value.target:null;
      const changes=members.filter(r=>r.record_ref.concept_id==='bid.change');
      const priors=new Map(),rejected=[];
      function addPrior(priorEvent,proof,basis){
        const prior=selectEventProposalRecord({event:priorEvent,records,heldFields:holds});
        if(!prior||!safe(prior)){
          rejected.push({event_id:priorEvent.event_id,reason:'NOT_SAME_BIDDER_TARGET_PROPOSAL'});return;
        }
        if(priorEvent.presentation.membership.state==='HELD'||!display.has(priorEvent.event_id)){
          rejected.push({event_id:priorEvent.event_id,reason:'PRIOR_EVENT_NOT_DISPLAYABLE'});return;
        }
        const priorTarget=prior.record.value.target,typed=basis==='TYPED_PRIOR_AND_REVISED_REFERENCES';
        const heldIdentity=[proposalRecord,prior].some(record=>holds(record.record_ref.record_id).some(row=>['bidder','target','concept_id'].includes(row.field)));
        if(!isBid||!actor||priorEvent.event_id===eventId||heldIdentity||prior.record_ref.concept_id!=='bid.proposal'
          ||actor!==prior.record.value.bidder||actor===target||actor===priorTarget
          ||(typed?(target&&priorTarget&&target!==priorTarget
            &&![target,priorTarget].every(value=>typeof value==='string'&&/^(?:the )?company$/i.test(value.trim()))):(!target||target!==priorTarget))){
          rejected.push({event_id:priorEvent.event_id,reason:'NOT_SAME_BIDDER_TARGET_PROPOSAL'});return;
        }
        if(!priors.has(priorEvent.event_id))priors.set(priorEvent.event_id,{...snapshot(priorEvent),proofs:[],basis:[]});
        priors.get(priorEvent.event_id).proofs.push(proof);priors.get(priorEvent.event_id).basis.push(basis);
      }
      for(const rel of related.filter(r=>r.relationship==='CHANGES')){
        const proof=event.claims.find(c=>c.claim_id===rel.proof.claim_id),priorEvent=events.get(rel.event.event_id);
        const priorOwned=new Set(priorEvent.members.map(r=>r.record_ref.record_id));
        if(!proof.references.some(r=>event.members.some(m=>m.record_ref.record_id===r.record_ref.record_id))
          ||!proof.references.some(r=>priorOwned.has(r.record_ref.record_id)))fail('PRIOR_PROOF_NOT_BOTH_EVENTS');
        addPrior(priorEvent,rel.proof,'EXPLICIT_CHANGES_RELATIONSHIP');
      }
      for(const change of changes){
        if(!safe(change)||holds(change.record_ref.record_id).some(row=>['prior_bid_reference','revised_bid_reference'].includes(row.field)))continue;
        const v=change.record.value,prior=records.get(v.prior_bid_reference?.candidate_id);
        if(typedReference(v.revised_bid_reference,proposalRecord)&&prior&&typedReference(v.prior_bid_reference,prior)){
          const owner=events.get(owners.get(prior.record_ref.record_id));
          if(owner)addPrior(owner,recordRow(change,event),'TYPED_PRIOR_AND_REVISED_REFERENCES');
        }
      }
      const directCalculations=[...records.values()].filter(r=>safe(r)&&r.record_ref.concept_id==='process.consideration_calculation'&&pointsTo(r,proposalRecord));
      const associatedCalculations=calculationAssociations.filter(link=>link.proposal_event_id===eventId
        &&isDeepStrictEqual(link.proposal_record_ref,proposalRecord.record_ref));
      const calculationRows=new Map(directCalculations.map(r=>[r.record_ref.record_id,
        calculation(r,events.get(owners.get(r.record_ref.record_id))||event)]));
      for(const link of associatedCalculations){
        const owner=events.get(link.calculation_owner_event_id),record=getRecord(link.calculation_record_ref.record_id);
        calculationRows.set(record.record_ref.record_id,{...calculation(record,owner),display_association:{
          review_id:link.review_id,purpose:link.purpose||'CALCULATION_PROPOSAL_DISPLAY_ONLY',proposal_event_id:eventId,
          calculation_owner_event_id:owner.event_id,proof:claimProof(owner.claims.find(c=>c.claim_id===link.claim_id),owner),
          ...(link.valuation_proof_id?{valuation_proof_id:link.valuation_proof_id,
            identity_proof:claimProof(events.get(link.identity_event_id).claims.find(c=>c.claim_id===link.identity_claim_id),events.get(link.identity_event_id))}:{})}});
      }
      proposal={origin:{status:'STATED',actor,is_bidder_proposal:isBid,target,...bound(proposalRecord,event)},
        characterisation:isBid?field(proposalRecord,'source_binding_characterisation',event):unknown('Negotiation position, not a typed bidder proposal.'),
        current:snapshot(event),prior_offers:[...priors.values()],prior_status:priors.size?'EXPLICIT_COMPARISONS_AVAILABLE':'NO_EXPLICIT_PRIOR_OFFER_BINDING',
        explicit_changes:changes.map(r=>({...recordRow(r,event),prior_reference_status:r.record.value.prior_bid_reference?'STATED':'NOT_BOUND'})),
        comparison_policy:'No prior offer by date; no unchanged terms from silence; no numerical deltas inferred from prose.',
        calculations:[...calculationRows.values()],
        ...(proposalSourceContexts.some(row=>row.event_id===eventId)?{reported_source_context:clone(proposalSourceContexts.filter(row=>row.event_id===eventId))}:{}),
        ...(calculationReferenceIssues.length?{calculation_reference_diagnostics:{scope:'SELECTED_ACCOUNT_NOT_EVENT_OWNERSHIP',
          issues:clone(calculationReferenceIssues)}}:{}),
        chart_metrics:clone((reading.viewSelections.proposal_chart||[]).filter(r=>r.event_id===eventId)),
        gaps:[...(!priors.size?['No exact prior offer is selected for comparison.']:[]),
          'Saved calculation subjects and input labels carry qualifications. Do not show naked amounts.',
          'Missing comparison prices or formulae remain unknown. No new premium calculation has been performed.'],rejected_comparisons:rejected};
    }
    const byConcept=concept=>members.filter(r=>r.record_ref.concept_id===concept).map(r=>recordRow(r,event));
    const project=(r,keys)=>({concept_id:r.record_ref.concept_id,...bound(r,event),
      fields:Object.fromEntries(keys.map(key=>[key,field(r,key,event)]))});
    const positions=members.filter(r=>r.record_ref.concept_id==='negotiation.event').map(r=>({
      ...project(r,['position_owner','actors','subject','disclosed_position','conditions','negotiation_date','relative_time']),
      agreement_state:unknown('Requested, agreed and open state is not separately typed. Preserve the disclosed position without inferring a state.')}));
    const stateByConcept={'exclusivity.request':'REQUESTED','exclusivity.conditional_authorisation':'CONDITIONALLY_AUTHORISED',
      'exclusivity.proposed_term_change':'PROPOSED_CHANGE','exclusivity.entered':'ENTERED','exclusivity.termination':'TERMINATED'};
    const exclusivity=members.filter(r=>Object.hasOwn(stateByConcept,r.record_ref.concept_id)).map(r=>({
      ...recordRow(r,event),action_state:{status:'STATED',value:stateByConcept[r.record_ref.concept_id],basis:'EXPLICIT_RECORD_CONCEPT',...bound(r,event)}}));
    const localClaims=new Map(selectedClaims(event).map(c=>[c.claim_id,c]));
    const histories=layout.views.documents.flatMap(row=>{
      const claims=row.claim_ids.filter(id=>localClaims.has(id));if(!claims.length)return [];
      const identity=getRecord(row.title_record_id);
      let titleClaim=null;
      if(row.title_claim_id)for(const owner of account.events){const c=selectedClaims(owner).find(c=>c.claim_id===row.title_claim_id);if(c){titleClaim=claimProof(c,owner);break;}}
      return [{identity:ref(identity),title:identity.record.value.agreement_name||identity.record.value.subject||null,title_claim:titleClaim,
        claims:claims.map(id=>claimProof(localClaims.get(id),event)),
        action_state:members.some(r=>r.record_ref.record_id===identity.record_ref.record_id&&r.record_ref.concept_id==='process.signing')
          ?{status:'STATED',value:'SIGNED',...bound(identity,event)}:unknown('This selected history does not have an owned signing record for this document.'),
        draft_version_status:'NOT_ASSIGNED',identity_basis:'EXPLICIT_DOCUMENT_VIEW_SELECTION'}];
    });
    const body={schema:'combined-event-detail/1',binding:{source_account_id:facts.source_account_id,fact_account_id:facts.account_id,
      event_account_id:account.event_account_id,source_index_id:source_index.source_index_id,layout_id:layout.layout_id,reading_revision:reading.revision},
      event:eventHeader(event),proposal,board:selected.kind==='BOARD'?{meetings:byConcept('meeting.occurrence'),
        attendance:byConcept('meeting.attendance'),decisions:byConcept('governance.decision'),advice:byConcept('adviser.advice'),
        discussion:byConcept('process.material_event'),calculations:calculationRows}:null,
      nda:selected.kind==='NDA'?{signing:byConcept('process.signing'),standstill:byConcept('confidentiality.standstill_terms'),
        standstill_claims:selectedClaims(event).filter(c=>selected.claims.some(p=>p.claim_id===c.claim_id&&p.card_role==='NDA_STANDSTILL')).map(c=>claimProof(c,event)),
        representation_policy:'Separate structured facts and source-bound display statements. No legal meaning inferred from missing records.'}:null,
      negotiation:positions.length?{positions,changes:byConcept('bid.change'),state_policy:'No agreed or open state inferred from prose.'}:null,
      process:{contacts:members.filter(r=>r.record_ref.concept_id==='contact.event')
        .map(r=>project(r,['actors','contact_form','subject','contact_date','relative_time','conditions'])),
        actions:members.filter(r=>r.record_ref.concept_id==='process.material_event')
          .map(r=>project(r,['actors','subject','description','event_date','relative_time','conditions'])),exclusivity},
      documents:{histories,signings:members.filter(r=>r.record_ref.concept_id==='process.signing').map(r=>({
        ...project(r,['agreement_name','parties','signing_date','relative_time','conditions']),
        action_state:{status:'STATED',value:'SIGNED',basis:'EXPLICIT_RECORD_CONCEPT',...bound(r,event)}})),
        policy:'Only explicit document selections and typed signing records. No document identity or draft versions inferred from mentions.'},
      fallback:{owned_records:members.map(r=>recordRow(r,event)),context_records:event.context.map(x=>records.get(x.record_ref.record_id))
        .filter(safe).map(r=>recordRow(r,event))},display_claims:selectedClaims(event).map(c=>claimProof(c,event)),
      withheld_context_refs:event.context.filter(x=>!safe(records.get(x.record_ref.record_id))).map(x=>clone(x.record_ref)),
      related_events:related,inbound_relationships:inbound,fact_acceptance:false,human_review:'NOT_REVIEWED',source_semantics:'NOT_NEWLY_CHECKED'};
    const usedEvidence=new Set();
    const collect=v=>{if(!v||typeof v!=='object')return;
      if(Array.isArray(v.evidence_span_ids))v.evidence_span_ids.forEach(id=>usedEvidence.add(id));
      for(const child of Object.values(v))if(typeof child==='object')collect(child);};
    collect(body);
    body.evidence_bank=[...usedEvidence].map(id=>({...clone(evidence.get(id)),source_index:indices.get(evidence.get(id).source_unit_id)}));
    return {...body,detail_id:contentId('combined-event-detail',body)};
  }
  function getSourceParagraph(index){
    const unit=source_index.source_units.find(row=>row.index===index);
    if(!Number.isSafeInteger(index)||!unit)fail('SOURCE_INDEX_INVALID');
    const matched=facts.records.map(record=>({record,evidence:record.selected_evidence_span_ids
      .map(id=>evidence.get(id)).filter(row=>row?.source_unit_id===unit.source_unit_id)})).filter(row=>row.evidence.length);
    const matchedIds=new Set(matched.map(row=>row.record.record_ref.record_id));
    const linked=[...events.values()].filter(event=>display.has(event.event_id)&&[...event.members,...event.context]
      .some(row=>matchedIds.has(row.record_ref.record_id)));
    return {index,source_unit_id:unit.source_unit_id,reading_revision:reading.revision,
      events:linked.map(event=>({event_id:event.event_id,title:display.get(event.event_id).card.title,
        date:clone(display.get(event.event_id).date),
        owned_record_ids:event.members.filter(row=>matchedIds.has(row.record_ref.record_id)).map(row=>row.record_ref.record_id),
        context_record_ids:event.context.filter(row=>matchedIds.has(row.record_ref.record_id)).map(row=>row.record_ref.record_id)})),
      records:matched.map(({record,evidence:quotes})=>({record_ref:clone(record.record_ref),value:clone(record.record.value),
        checks:clone(record.checks),evidence:clone(quotes),owner_event_id:owners.get(record.record_ref.record_id)||null,
        ...(holds(record.record_ref.record_id).length?{held_fields:clone(holds(record.record_ref.record_id)),
          safe_value:clone(reviewedRecords.get(record.record_ref.record_id).safe_value)}:{})})),
      issues:matched.filter(({record})=>record.checks.structural.state!=='PASS'
        ||['CONFLICTING','UNRESOLVED'].includes(record.checks.model.state)||holds(record.record_ref.record_id).length).map(({record})=>({
          record_ref:clone(record.record_ref),checks:clone(record.checks),
          ...(holds(record.record_ref.record_id).length?{held_fields:clone(holds(record.record_ref.record_id))}:{})})),
      issue_availability:'SELECTED_RECORD_CHECKS_ONLY_REFERENCE_ISSUE_LIST_NOT_INCLUDED'};
  }
  return {reading_revision:reading.revision,viewSelections:clone(reading.viewSelections),event_ids:[...display.keys()],getEventDetail,getSourceParagraph};
}
function validateProposalPremiumContextBinding({binding,fact_account,event_account,source_units,reading_revision}){
  const {binding_id,...body}=binding||{};
  if(binding_id!==contentId('proposed-proposal-premium-context',body)||body.schema!=='proposed-proposal-premium-context/1'
    ||body.status!=='PROPOSED_NOT_SELECTED'||body.fact_acceptance!==false||body.human_review!==false
    ||body.account_binding.fact_account_id!==fact_account.account_id||body.account_binding.event_account_id!==event_account.event_account_id
    ||body.account_binding.source_account_id!==fact_account.source_account_id||body.account_binding.reading_revision!==reading_revision
    ||event_account.fact_account_id!==fact_account.account_id)fail('PREMIUM_BINDING_INVALID');
  for(const [account,key,kind] of [[fact_account,'account_id','combined-fact-account'],[event_account,'event_account_id','combined-event-account']]){
    const {[key]:id,...value}=account;if(id!==contentId(kind,value))fail('PREMIUM_ACCOUNT_INVALID');
  }
  const sources=new Map(source_units.map(s=>[s.index,s]));
  if(!Array.isArray(body.source_passages)||!body.source_passages.length||new Set(body.source_passages.map(s=>s.index)).size!==body.source_passages.length)fail('PREMIUM_SOURCE_CHANGED');
  for(const quoted of body.source_passages){const source=sources.get(quoted.index);
    if(!source||source.source_unit_id!==quoted.source_unit_id||source.text_sha256!==quoted.text_sha256
      ||createHash('sha256').update(source.text).digest('hex')!==quoted.text_sha256||!source.text.includes(quoted.quotation))fail('PREMIUM_SOURCE_CHANGED');
  }
  const records=new Map(fact_account.records.map(r=>[r.record_ref.record_id,r]));
  function resolve(row){const r=records.get(row.reference.record_ref.record_id);
    if(!r||r.checks.structural.state!=='PASS'||['CONFLICTING','UNRESOLVED'].includes(r.checks.model.state)
      ||!isDeepStrictEqual(row.reference.record_ref,r.record_ref)||!isDeepStrictEqual(row.expected_value,r.record.value)
      ||!row.reference.evidence_span_ids.length||row.reference.evidence_span_ids.some(id=>!r.selected_evidence_span_ids.includes(id)))fail('PREMIUM_SELECTED_RECORD_CHANGED');
    return r;
  }
  const proposal=resolve(body.proposal),board=event_account.events.find(e=>e.event_id===body.board_event_id);
  const proposalEvent=event_account.events.find(e=>e.event_id===body.proposal.event_id);
  if(proposal.record_ref.concept_id!=='bid.proposal'||!proposalEvent||proposalEvent.anchor.record_ref.record_id!==proposal.record_ref.record_id
    ||!board||board.presentation.membership.state==='HELD'||!board.context.some(r=>isDeepStrictEqual(r.record_ref,proposal.record_ref)))fail('PREMIUM_CONTEXT_INVALID');
  if(!Array.isArray(body.comparisons)||!body.comparisons.length||new Set(body.comparisons.map(r=>r.reference.record_ref.record_id)).size!==body.comparisons.length)fail('PREMIUM_COMPARISONS_INVALID');
  for(const row of body.comparisons){const r=resolve(row),v=r.record.value;
    const components=(v.inputs||[]).filter(i=>i.input_role==='CONSIDERATION_COMPONENT');
    if(r.record_ref.concept_id!=='process.consideration_calculation'||v.calculation_kind!=='PREMIUM'||v.result_origin!=='SOURCE_REPORTED'
      ||v.result_unit!=='PERCENT'||row.calculation_owner_event_id!==board.event_id
      ||!board.members.some(m=>isDeepStrictEqual(m.record_ref,r.record_ref))
      ||!row.source_indices.length||row.source_indices.some(i=>!body.source_passages.some(s=>s.index===i))
      ||(row.measurement==='UPFRONT_CONSIDERATION'&&(!components.length||components.some(i=>i.payment_timing!=='UPFRONT')))
      ||(row.measurement==='TOTAL_NOMINAL_MAXIMUM'&&(!components.some(i=>i.payment_timing==='UPFRONT')||!components.some(i=>i.payment_timing==='CONTINGENT')))
      ||!['UPFRONT_CONSIDERATION','TOTAL_NOMINAL_MAXIMUM'].includes(row.measurement))fail('PREMIUM_COMPARISON_INVALID');
  }
  return {binding_id,status:'PROPOSED_NOT_SELECTED',structural_validation:'PASS',source_meaning:'AGENT_AUDIT_NOT_PROVEN_BY_VALIDATOR',
    fact_acceptance:false,human_review:false,ownership:'UNCHANGED_BOARD_CONTEXT_ONLY'};
}
module.exports={createCombinedEventDetailPreparation,validateProposalPremiumContextBinding};
