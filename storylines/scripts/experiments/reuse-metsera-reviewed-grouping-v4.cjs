'use strict';
const fs=require('node:fs');
const path=require('node:path');
const {createHash}=require('node:crypto');
const {isDeepStrictEqual}=require('node:util');

const ROOT=path.resolve(__dirname,'../..');
const BASE_DIRECTORY='.extract-runs/event-grouping-metsera-20260913';
const CONTEXT_DIRECTORY=path.join(BASE_DIRECTORY,'context-v2');
const AUG11_DIRECTORY='.extract-runs/event-grouping-aug11-metsera-20260913';
const SELECTION_FILE='automated-source-correction-selection-v4.json';
const COLLECTIVE='candidate:1ebe17af13ff53d678f7a8368cef7ba4d5fc61e6dd96f92e74822b448083f03d';
const COLLECTIVE_REVISION='revision:b809ce406db4d099ac8b47263d12e7156271bba20fe492dd1ca4ccc112ef9343';
const COLLECTIVE_EVIDENCE='evidence-span:a2237dde97ab276a2a99c77b7f6327ed8aa2fb951698ba4970dfef9e51e1aec6';
const OLD_COLLECTIVE_EVIDENCE='evidence-span:efbe4367bdb1d0deb5278a2e0bfc1339df05bd2ab632ee91445cde5f29312d6b';
const COLLECTIVE_QUOTATION='and together with the August 11 Pfizer Proposal, the “August 11 Proposals”';
const PFIZER='candidate:174a2f03d634797fb32e6f1002afa29aff9346bf33854ab17876cc058be68bc7';
const PARTY2='candidate:663593c3275c7a7657b82559ac6d97bd1ef107e7e1bef1de6e62299b7dce03d2';

const clone=value=>structuredClone(value);
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const fail=code=>{throw Error(`METSERA_REVIEWED_GROUPING_V4_${code}`);};
const equal=(left,right)=>isDeepStrictEqual(left,right);
const read=(root,directory,name)=>JSON.parse(fs.readFileSync(path.join(root,directory,name)));
const bytes=(root,directory,name)=>fs.readFileSync(path.join(root,directory,name));
const fileProof=(root,directory,names)=>Object.fromEntries(names.map(name=>[name,{sha256:hash(bytes(root,directory,name)),bytes:bytes(root,directory,name).length}]));

function dependencies(implementationRoot) {
  const grouping=require(path.join(implementationRoot,'lib/server/combined-event-grouping-generation.js'));
  return {
    ...grouping,
    prepareCombinedGroupingPlan:require(path.join(implementationRoot,'lib/server/combined-event-grouping-plan.js')).prepareCombinedGroupingPlan,
    createCombinedEventAccount:require(path.join(implementationRoot,'lib/server/combined-event-account.js')).createCombinedEventAccount,
    decodeCombinedModelReferences:require(path.join(implementationRoot,'lib/server/combined-model-reference-codec.js')).decodeCombinedModelReferences,
    parseCodexJsonLines:require(path.join(implementationRoot,'lib/storylines/codex-cli-model-provider.js')).parseCodexJsonLines,
    contentId:require(path.join(implementationRoot,'lib/storylines/phase0-analysis.js')).contentId
  };
}

function validateCall({root,directory,validationKind,deps}) {
  const frozen=read(root,directory,'frozen.json'),request=read(root,directory,'request.json');
  for(const [name,key] of [['request.json','request_sha256'],['model-request.json','model_request_sha256'],
    ['reference-binding.json','reference_binding_sha256'],['expected-cases.json','evaluation_sha256']]) {
    if(hash(bytes(root,directory,name))!==frozen[key])fail('HISTORICAL_CALL_HASH_CHANGED');
  }
  const transport=read(root,directory,'transport.json'),final=bytes(root,directory,'final.txt').toString('utf8');
  if(transport.exitCode!==0)fail('HISTORICAL_TRANSPORT_FAILED');
  const parsed=deps.parseCodexJsonLines(transport.stdout,{nativeFinalState:'PRESENT',nativeFinalResponse:final,nativeFinalRequired:true});
  if(!equal(parsed,read(root,directory,'parsed.json')))fail('HISTORICAL_PARSED_OUTPUT_CHANGED');
  const model_request=read(root,directory,'model-request.json'),reference_binding=read(root,directory,'reference-binding.json');
  const decoded=deps.decodeCombinedModelReferences(parsed.output,{request,model_request,reference_binding});
  if(!equal(decoded,read(root,directory,'decoded-output.json')))fail('HISTORICAL_DECODED_OUTPUT_CHANGED');
  const validation=validationKind==='context'?deps.validateCombinedGroupingContext(decoded,request):deps.validateCombinedGrouping(decoded,request);
  if(!equal(validation,read(root,directory,'validation.json')))fail('HISTORICAL_VALIDATION_CHANGED');
  const result=read(root,directory,'result.json');
  if(result.request_id!==request.request_id||result.validation_id!==validation.validation_id
    ||result.final_sha256!==hash(final)||result.provider_calls!==1)fail('HISTORICAL_RESULT_CHANGED');
  return {frozen,request,validation,parsed,decoded};
}

function loadHistorical({root,deps}) {
  const baseCall=validateCall({root,directory:BASE_DIRECTORY,validationKind:'grouping',deps});
  const basisBytes=fs.readFileSync(baseCall.frozen.basis_file);
  if(hash(basisBytes)!==baseCall.frozen.basis_sha256)fail('BASE_BASIS_CHANGED');
  const baseBasis=JSON.parse(basisBytes),baseReview=read(root,BASE_DIRECTORY,'source-review.json');
  const basePrepared=deps.assembleReviewedCombinedGrouping({...baseBasis,validation:baseCall.validation,request:baseCall.request,source_review:baseReview});
  if(!equal(basePrepared,read(root,BASE_DIRECTORY,'reviewed-preparation.json')))fail('BASE_PREPARATION_CHANGED');

  const contextCall=validateCall({root,directory:CONTEXT_DIRECTORY,validationKind:'context',deps});
  const contextReview=read(root,CONTEXT_DIRECTORY,'source-review.json');
  if(contextReview.edges.length!==6||contextReview.edges.some(edge=>edge.state!=='SUPPORTED'))fail('BASE_CONTEXT_REVIEW_CHANGED');
  const contextPrepared=deps.assembleReviewedCombinedContext({validation:contextCall.validation,request:contextCall.request,
    grouping_preparation:basePrepared,fact_account:baseBasis.fact_account,source_account:baseBasis.source_account,source_review:contextReview});
  if(!equal(contextPrepared,read(root,CONTEXT_DIRECTORY,'reviewed-preparation.json'))
    ||contextPrepared.withheld_context_links.length)fail('BASE_CONTEXT_PREPARATION_CHANGED');

  const augDirectory=path.join(root,AUG11_DIRECTORY),augFrozen=read(root,AUG11_DIRECTORY,'frozen.json');
  for(const [name,key] of [['request.json','request_sha256'],['model-request.json','model_request_sha256'],
    ['reference-binding.json','reference_binding_sha256'],['basis.json','basis_sha256'],
    ['reference-limitations.json','limitations_sha256'],['expected-cases.json','evaluation_sha256']]) {
    if(hash(fs.readFileSync(path.join(augDirectory,name)))!==augFrozen[key])fail('AUG11_HISTORICAL_HASH_CHANGED');
  }
  const augTransport=read(root,AUG11_DIRECTORY,'transport.json'),augFinal=bytes(root,AUG11_DIRECTORY,'final.txt').toString('utf8');
  if(augTransport.exitCode!==0)fail('AUG11_HISTORICAL_TRANSPORT_FAILED');
  const augParsed=deps.parseCodexJsonLines(augTransport.stdout,{nativeFinalState:'PRESENT',nativeFinalResponse:augFinal,nativeFinalRequired:true});
  if(!equal(augParsed,read(root,AUG11_DIRECTORY,'parsed.json')))fail('AUG11_PARSED_OUTPUT_CHANGED');
  const augRequest=read(root,AUG11_DIRECTORY,'request.json');
  const conversion=deps.expandGroupingResolutionRecordHandles(augParsed.output,{request:augRequest,
    model_request:read(root,AUG11_DIRECTORY,'model-request.json'),reference_binding:read(root,AUG11_DIRECTORY,'reference-binding.json')});
  if(!equal(conversion.output,read(root,AUG11_DIRECTORY,'expanded-output.json'))
    ||!equal(conversion.validation,read(root,AUG11_DIRECTORY,'expanded-validation.json'))
    ||!equal(conversion.receipt,read(root,AUG11_DIRECTORY,'format-conversion-receipt.json')))fail('AUG11_CONVERSION_CHANGED');
  const augBasis=read(root,AUG11_DIRECTORY,'basis.json'),augReview=read(root,AUG11_DIRECTORY,'source-review.json');
  const augPrepared=deps.assembleReviewedCombinedGrouping({...augBasis,validation:conversion.validation.grouping_validation,
    request:conversion.validation.grouping_request,source_review:augReview});
  if(!equal(augPrepared,read(root,AUG11_DIRECTORY,'reviewed-preparation.json')))fail('AUG11_PREPARATION_CHANGED');
  const reviewProvenance=read(root,AUG11_DIRECTORY,'review-provenance.json');
  if(reviewProvenance.original_final_sha256!==hash(augFinal)||reviewProvenance.provider_calls!==0
    ||reviewProvenance.event_account_id!==augPrepared.event_account.event_account_id)fail('AUG11_REVIEW_PROVENANCE_CHANGED');

  return {base:{call:baseCall,basis:baseBasis,review:baseReview,prepared:basePrepared},
    context:{call:contextCall,review:contextReview,prepared:contextPrepared},
    aug:{frozen:augFrozen,request:augRequest,parsed:augParsed,conversion,basis:augBasis,review:augReview,prepared:augPrepared,
      limitations:read(root,AUG11_DIRECTORY,'reference-limitations.json'),audit:read(root,AUG11_DIRECTORY,'independent-source-audit.json')},
    file_proofs:{base:fileProof(root,BASE_DIRECTORY,['request.json','model-request.json','reference-binding.json','transport.json','final.txt','validation.json','source-review.json','reviewed-preparation.json']),
      context:fileProof(root,CONTEXT_DIRECTORY,['request.json','model-request.json','reference-binding.json','transport.json','final.txt','validation.json','source-review.json','reviewed-preparation.json']),
      august_11:fileProof(root,AUG11_DIRECTORY,['request.json','model-request.json','reference-binding.json','transport.json','final.txt','expanded-validation.json','source-review.json','reviewed-preparation.json'])}};
}

const ownedIds=prepared=>[...new Set(prepared.event_draft.events.flatMap(event=>[event.anchor,...event.members].map(row=>row.record_ref.record_id)))];
function evidenceById(account) {return new Map(account.evidence_catalog.map(row=>[row.evidence_span_id,row]));}
function verifyUnchanged({historical,current,recordIds}) {
  const oldRecords=new Map(historical.records.map(row=>[row.record_ref.record_id,row]));
  const newRecords=new Map(current.records.map(row=>[row.record_ref.record_id,row]));
  const oldEvidence=evidenceById(historical),newEvidence=evidenceById(current);
  for(const id of recordIds) {
    const oldRow=oldRecords.get(id),newRow=newRecords.get(id);
    if(!oldRow||!newRow||!equal(oldRow.record_ref,newRow.record_ref)
      ||!equal(oldRow.record.value,newRow.record.value)
      ||!equal(oldRow.selected_evidence_span_ids,newRow.selected_evidence_span_ids))fail('UNCHANGED_RECORD_DELTA');
    for(const evidenceId of oldRow.selected_evidence_span_ids) {
      if(!oldEvidence.has(evidenceId)||!equal(oldEvidence.get(evidenceId),newEvidence.get(evidenceId)))fail('UNCHANGED_EVIDENCE_DELTA');
    }
  }
}

function currentSelection(currentById,id,evidenceSpanIds=null) {
  const row=currentById.get(id);if(!row)fail('CURRENT_RECORD_MISSING');
  return {record_ref:clone(row.record_ref),evidence_span_ids:[...(evidenceSpanIds||row.selected_evidence_span_ids)].sort()};
}
function rebindSelection(selection,currentById) {
  const current=currentById.get(selection.record_ref.record_id);
  if(!current||!equal(selection.record_ref,current.record_ref)
    ||!equal([...selection.evidence_span_ids].sort(),[...current.selected_evidence_span_ids].sort()))fail('UNCHANGED_SELECTION_DELTA');
  return currentSelection(currentById,selection.record_ref.record_id,selection.evidence_span_ids);
}
function rebindEvent(event,currentById,{replaceCollective=false}={}) {
  const context=event.context.filter(row=>row.record_ref.record_id!==COLLECTIVE).map(row=>rebindSelection(row,currentById));
  if(replaceCollective&&event.context.some(row=>row.record_ref.record_id===COLLECTIVE))context.push(currentSelection(currentById,COLLECTIVE,[COLLECTIVE_EVIDENCE]));
  return {anchor:rebindSelection(event.anchor,currentById),members:event.members.map(row=>rebindSelection(row,currentById)),context,
    claims:event.claims.map(claim=>({...clone(claim),references:claim.references.map(row=>rebindSelection(row,currentById))}))};
}
function rebindLinks(preparations,currentById,currentFactId,contentId) {
  const membership_links=[],assessments=[];
  for(const prepared of preparations)for(const oldLink of prepared.membership_links) {
    const link={fact_account_id:currentFactId,anchor:rebindSelection(oldLink.anchor,currentById),
      member:rebindSelection(oldLink.member,currentById),relation:oldLink.relation};
    const oldAssessment=prepared.assessments.find(row=>row.target_id===contentId('combined-event-membership-link',oldLink));
    if(!oldAssessment)fail('HISTORICAL_LINK_ASSESSMENT_MISSING');
    membership_links.push(link);assessments.push({target_id:contentId('combined-event-membership-link',link),
      state:oldAssessment.state,assessment_id:oldAssessment.assessment_id});
  }
  return {membership_links,assessments};
}

function edgePairs(events) {return events.flatMap(event=>event.context.map(context=>`${event.anchor.record_ref.record_id}|${context.record_ref.record_id}`)).sort();}
function candidateReferences(value,found=[]) {
  if(!value||typeof value!=='object')return found;
  if(typeof value.candidate_id==='string')found.push(value.candidate_id);
  for(const child of Object.values(value))candidateReferences(child,found);
  return found;
}
function plannerIntersection({input,deps,eventAccount,reviewedIds}) {
  const plan=deps.prepareCombinedGroupingPlan({...input,structural_groups:input.snapshot.section_manifest.structural_groups,
    unresolved_references:input.snapshot.unresolved_references});
  if(plan.packets.length!==14)fail('PLANNER_PACKET_COUNT_CHANGED');
  const reviewed=new Set(reviewedIds);
  const plannedRecords=new Map(plan.packets.flatMap(packet=>packet.input.records).map(row=>[row.record_ref.record_id,row]));
  const ownerAnchors=new Set(eventAccount.events.filter(event=>['meeting.occurrence','bid.proposal'].includes(event.anchor.record_ref.concept_id))
    .map(event=>event.anchor.record_ref.record_id));
  const recordsRequiringReusedOwner=input.fact_account.records.filter(row=>!reviewed.has(row.record_ref.record_id)).map(row=>({
    record_id:row.record_ref.record_id,concept_id:row.record_ref.concept_id,
    reused_owner_record_ids:[...new Set([plannedRecords.get(row.record_ref.record_id)?.typed_owner_record_id,...candidateReferences(row.record.value)]
      .filter(id=>ownerAnchors.has(id)))]})).filter(row=>row.reused_owner_record_ids.length);
  if(recordsRequiringReusedOwner.length)fail('UNREVIEWED_RECORD_REQUIRES_REUSED_OWNER');
  const packets=plan.packets.map((packet,packet_index)=>{
    const reviewed_owned_record_ids=packet.input.owned_record_ids.filter(id=>reviewed.has(id));
    const remaining_owned_record_ids=packet.input.owned_record_ids.filter(id=>!reviewed.has(id));
    return {packet_index,planner_packet_id:packet.packet_id,owned_source_indices:clone(packet.owned_source_indices),
      original_owned_record_count:packet.input.owned_record_ids.length,reviewed_owned_record_ids,remaining_owned_record_ids,
      state:remaining_owned_record_ids.length===0?'SKIP_FULLY_REVIEWED':reviewed_owned_record_ids.length?'FILTER_REVIEWED_IDS_BEFORE_V3_REQUEST':'READY_WITH_REUSED_ACCOUNT'};
  });
  const intersecting=packets.filter(packet=>packet.reviewed_owned_record_ids.length);
  if(!equal(intersecting.map(packet=>[packet.packet_index,packet.reviewed_owned_record_ids.length]),[[1,6],[2,12],[8,4]])
    ||packets.filter(packet=>packet.remaining_owned_record_ids.length).length!==13)fail('PLANNER_INTERSECTION_CHANGED');
  return {schema:'metsera-reviewed-grouping-v4-planner-intersection/1',plan_id:plan.plan_id,original_packet_count:14,
    practical_next_packet_count:13,fully_reviewed_packet_indices:[2],partially_reviewed_packet_indices:[1,8],
    unaffected_packet_indices:packets.filter(packet=>packet.state==='READY_WITH_REUSED_ACCOUNT').map(packet=>packet.packet_index),
    records_requiring_reused_meeting_or_proposal_owner:recordsRequiringReusedOwner,
    conclusion:'NO_UNREVIEWED_RECORD_HAS_A_TYPED_OR_SELECTED_CANDIDATE_REFERENCE_TO_A_REUSED_MEETING_OR_PROPOSAL_OWNER',packets};
}
function historicalProvenance(historical) {
  const oldDecision=historical.aug.conversion.output.decisions.find(row=>row.record_id===COLLECTIVE);
  const limitation=historical.aug.limitations.items.find(row=>row.original_candidate_id===COLLECTIVE);
  const resolution=historical.aug.conversion.output.reference_resolutions.find(row=>row.owner_record_ref.record_id===COLLECTIVE);
  const auditedResolution=historical.aug.audit.reference_resolutions.find(row=>row.unresolved_reference_id===limitation.unresolved_reference_id);
  if(!oldDecision||!limitation||!resolution||!auditedResolution)fail('COLLECTIVE_HISTORY_MISSING');
  return {schema:'metsera-reviewed-grouping-historical-provenance/1',presentation:'NOT_FRESH_MODEL_OUTPUT_NOT_PENDING_CORRECTION',
    state:'HISTORICAL_SUPERSEDED_BY_SELECTED_V4_CORRECTION',historical_provider_calls:3,
    june_september_12:{request_id:historical.base.call.request.request_id,validation_id:historical.base.call.validation.validation_id,
      source_review_id:historical.base.review.review_id,event_account_id:historical.base.prepared.event_account.event_account_id},
    context_v2:{request_id:historical.context.call.request.request_id,validation_id:historical.context.call.validation.validation_id,
      source_review_id:historical.context.review.review_id,event_account_id:historical.context.prepared.event_account.event_account_id},
    august_11:{request_id:historical.aug.request.request_id,validation_id:historical.aug.conversion.validation.validation_id,
      source_review_id:historical.aug.review.review_id,event_account_id:historical.aug.prepared.event_account.event_account_id},
    collective_history:{decision:clone(oldDecision),reference_limitation:clone(limitation),reference_resolution:clone(resolution),source_audit:clone(auditedResolution)},
    file_proofs:historical.file_proofs};
}

function prepareFromInput({root=ROOT,implementation_root=root,input}) {
  const deps=dependencies(implementation_root),historical=loadHistorical({root,deps});
  if(input.provenance.selection_file!==path.join(root,'.extract-runs/combined-product-metsera-20260913',SELECTION_FILE)
    ||input.provenance.provider_calls!==0)fail('CURRENT_SELECTION_BINDING_INVALID');
  const current=input.fact_account,currentById=new Map(current.records.map(row=>[row.record_ref.record_id,row]));
  const baseIds=ownedIds(historical.context.prepared),augIds=ownedIds(historical.aug.prepared);
  if(baseIds.length!==10||augIds.length!==11||baseIds.some(id=>augIds.includes(id))||new Set([...baseIds,...augIds,COLLECTIVE]).size!==22)fail('HISTORICAL_SCOPE_CHANGED');
  verifyUnchanged({historical:historical.base.basis.fact_account,current,recordIds:baseIds});
  verifyUnchanged({historical:historical.aug.basis.fact_account,current,recordIds:augIds});

  const collective=currentById.get(COLLECTIVE),evidence=evidenceById(current),collectiveEvidence=evidence.get(COLLECTIVE_EVIDENCE);
  if(!collective||collective.record_ref.selected_revision_id!==COLLECTIVE_REVISION
    ||collective.selected_evidence_span_ids.includes(OLD_COLLECTIVE_EVIDENCE)
    ||!collective.selected_evidence_span_ids.includes(COLLECTIVE_EVIDENCE)
    ||collectiveEvidence?.quotation!==COLLECTIVE_QUOTATION||collectiveEvidence.source_unit_id!==input.source_units[18]?.source_unit_id
    ||!input.source_units[18].text.includes(COLLECTIVE_QUOTATION))fail('COLLECTIVE_CORRECTION_INVALID');
  const targetIds=collective.record.value.member_bid_references?.map(row=>row.candidate_id).sort();
  if(!equal(targetIds,[PARTY2,PFIZER].sort()))fail('COLLECTIVE_TARGETS_INVALID');
  const proposalSelections=[PFIZER,PARTY2].map(id=>currentSelection(currentById,id));
  const reviewBody={schema:'metsera-reviewed-grouping-v4-collective-context-review/1',reviewer_kind:'AGENT_SOURCE_REVIEW',provider_run_id:null,
    fact_account_id:current.account_id,source_account_id:current.source_account_id,context_record_ref:clone(collective.record_ref),
    selected_evidence:[clone(collectiveEvidence)],edges:proposalSelections.map(proposal=>({event_anchor_record_ref:proposal.record_ref,
      context_record_ref:clone(collective.record_ref),state:'SUPPORTED',evidence:[clone(collectiveEvidence),
        ...proposal.evidence_span_ids.map(id=>clone(evidence.get(id)))],rationale:'The selected source defines the August 11 Proposals as the Party 2 proposal together with the Pfizer proposal.'})),
    original_model_output_reused:false,human_review:'NOT_REVIEWED',fact_acceptance:false};
  if(reviewBody.edges.some(edge=>edge.evidence.some(row=>!row)))fail('COLLECTIVE_REVIEW_EVIDENCE_MISSING');
  const collective_source_review={...reviewBody,review_id:deps.contentId('metsera-reviewed-grouping-v4-collective-context-review',reviewBody)};

  const baseEvents=historical.context.prepared.event_draft.events.map(event=>rebindEvent(event,currentById));
  const augEvents=historical.aug.prepared.event_draft.events.map(event=>rebindEvent(event,currentById,{replaceCollective:true}));
  const event_draft={fact_account_id:current.account_id,events:[...baseEvents,...augEvents]};
  const links=rebindLinks([historical.base.prepared,historical.aug.prepared],currentById,current.account_id,deps.contentId);
  const event_account=deps.createCombinedEventAccount({fact_account:current,source_account:input.source_account,event_draft,...links});

  const basePairs=edgePairs(baseEvents),oldBasePairs=edgePairs(historical.context.prepared.event_draft.events);
  const oldAugUnaffected=edgePairs(historical.aug.prepared.event_draft.events).filter(pair=>!pair.endsWith(`|${COLLECTIVE}`));
  const newAugPairs=edgePairs(augEvents),collectivePairs=[`${PFIZER}|${COLLECTIVE}`,`${PARTY2}|${COLLECTIVE}`].sort();
  if(!equal(basePairs,oldBasePairs)||basePairs.length!==6||oldAugUnaffected.length!==3
    ||!oldAugUnaffected.every(pair=>newAugPairs.includes(pair))
    ||!equal(newAugPairs.filter(pair=>pair.endsWith(`|${COLLECTIVE}`)),collectivePairs)
    ||newAugPairs.length!==5||event_draft.events.length!==11
    ||event_account.events.reduce((count,event)=>count+event.members.length,0)!==21)fail('REBUILT_ACCOUNT_SCOPE_CHANGED');

  const provenance=historicalProvenance(historical);
  const planner_intersection=plannerIntersection({input,deps,eventAccount:event_account,reviewedIds:[...baseIds,...augIds,COLLECTIVE]});
  const body={schema:'metsera-reviewed-grouping-v4-reuse/1',selection_file:SELECTION_FILE,
    fact_account_id:current.account_id,source_account_id:current.source_account_id,event_account,event_draft,
    membership_links:links.membership_links,assessments:links.assessments,reused_record_count:21,corrected_context_record_count:1,
    context_edge_count:11,collective_source_review,historical_provenance:provenance,planner_intersection,provider_calls:0,
    source_review_kind:'AGENT_SOURCE_REVIEW',human_review:'NOT_REVIEWED',fact_acceptance:false};
  return {...body,preparation_id:deps.contentId('metsera-reviewed-grouping-v4-reuse',body)};
}

async function prepare({root=ROOT,implementation_root=root,input=null,load_inputs=null}={}) {
  const loader=load_inputs||require(path.join(implementation_root,'scripts/experiments/plan-metsera-event-grouping.cjs')).loadMetseraGroupingInputs;
  const loaded=input||await loader({selection_file:SELECTION_FILE});
  return prepareFromInput({root,implementation_root,input:loaded});
}

module.exports={prepare,prepareFromInput,constants:{SELECTION_FILE,COLLECTIVE,COLLECTIVE_REVISION,COLLECTIVE_EVIDENCE,
  OLD_COLLECTIVE_EVIDENCE,COLLECTIVE_QUOTATION,PFIZER,PARTY2}};
if(require.main===module)prepare().then(result=>console.log(JSON.stringify({preparation_id:result.preparation_id,
  event_account_id:result.event_account.event_account_id,reused_record_count:result.reused_record_count,
  corrected_context_record_count:result.corrected_context_record_count,context_edge_count:result.context_edge_count,
  provider_calls:result.provider_calls},null,2))).catch(error=>{console.error(error.stack);process.exitCode=1;});
