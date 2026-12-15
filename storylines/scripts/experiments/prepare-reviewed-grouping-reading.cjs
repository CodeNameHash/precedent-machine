'use strict';

const fs=require('node:fs');
const path=require('node:path');
const {isDeepStrictEqual:equal}=require('node:util');
const {createHash}=require('node:crypto');
const {verifyFreeze}=require('./run-metsera-grouping-packet.cjs');
const {validateCombinedGroupingPacket,assembleReviewedCombinedGroupingPacket,convertRecordedGroupingPacket}=require('../../lib/server/combined-event-grouping-packet');
const {parseCodexJsonLines}=require('../../lib/storylines/codex-cli-model-provider');
const {decodeCombinedModelReferences}=require('../../lib/server/combined-model-reference-codec');
const {prepareCombinedReadingBatches}=require('../../lib/server/combined-reading-batches');
const {loadLocalSourceBundle}=require('../../lib/storylines/local-source-bundle');

const ROOT=path.resolve(__dirname,'../..');
const BASE=path.join(ROOT,'.extract-runs/metsera-grouping-packets-20260913');
const PRODUCT=path.join(ROOT,'.extract-runs/combined-product-metsera-20260913');
const read=(directory,name)=>JSON.parse(fs.readFileSync(path.join(directory,name),'utf8'));
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');

function replayOriginalOutput(directory,{frozen,request,encoding}) {
  const reservation=read(directory,'reservation.json'),transport=read(directory,'transport.json');
  if(reservation.request_id!==request.request_id||reservation.request_sha256!==frozen.file_hashes['request.json']
    ||reservation.model_request_sha256!==frozen.file_hashes['model-request.json']
    ||reservation.frozen_sha256!==sha(fs.readFileSync(path.join(directory,'frozen.json')))
    ||reservation.authorised_calls!==1||reservation.request_retries!==0||reservation.stream_retries!==0||transport.exitCode!==0) {
    throw Error('REVIEWED_READING_RECORDED_CALL_CHANGED');
  }
  const parsed=parseCodexJsonLines(transport.stdout,{nativeFinalState:'PRESENT',
    nativeFinalResponse:fs.readFileSync(path.join(directory,'final.txt'),'utf8'),nativeFinalRequired:true});
  if(!equal(parsed,read(directory,'parsed.json')))throw Error('REVIEWED_READING_RECORDED_PARSE_CHANGED');
  const decoded=decodeCombinedModelReferences(parsed.output,{request,...encoding});
  if(!equal(decoded,read(directory,'decoded-output.json')))throw Error('REVIEWED_READING_RECORDED_DECODE_CHANGED');
  return {parsed,decoded};
}

function recordedOutput(directory,verified) {
  const {request,encoding}=verified,{parsed,decoded}=replayOriginalOutput(directory,verified);
  if(fs.existsSync(path.join(directory,'contact-owner-correction-selection.json'))) {
    if(['converted-output.json','evidence-correction-selection.json','evidence-deferral-selection.json',
      'no-options-context-hold-selection.json'].some(name=>fs.existsSync(path.join(directory,name))))
      throw Error('REVIEWED_READING_CORRECTION_SELECTION_CONFLICT');
    return require('./run-contact-owner-evidence-correction.cjs').replaySelectedCorrection(directory,verified).output;
  }
  if(fs.existsSync(path.join(directory,'no-options-context-hold-selection.json'))) {
    if(['converted-output.json','evidence-correction-selection.json','evidence-deferral-selection.json'].some(name=>fs.existsSync(path.join(directory,name))))
      throw Error('REVIEWED_READING_CORRECTION_SELECTION_CONFLICT');
    return require('./defer-grouping-no-options-context.cjs').replaySelected(directory,verified).output;
  }
  if(fs.existsSync(path.join(directory,'evidence-deferral-selection.json'))) {
    if(fs.existsSync(path.join(directory,'converted-output.json'))||fs.existsSync(path.join(directory,'evidence-correction-selection.json')))
      throw Error('REVIEWED_READING_CORRECTION_SELECTION_CONFLICT');
    return require('./defer-grouping-evidence-hold.cjs').replaySelectedDeferral(directory,verified).output;
  }
  if(fs.existsSync(path.join(directory,'evidence-correction-selection.json'))) {
    if(fs.existsSync(path.join(directory,'converted-output.json')))throw Error('REVIEWED_READING_CORRECTION_SELECTION_CONFLICT');
    return require('./run-grouping-evidence-correction.cjs').replaySelectedCorrection(directory,verified).output;
  }
  if(!fs.existsSync(path.join(directory,'converted-output.json'))) {
    validateCombinedGroupingPacket(decoded,request);
    return decoded;
  }
  const savedReceipt=read(directory,'conversion-receipt.json');
  const converted=savedReceipt.schema==='combined-grouping-unresolved-context-hold/1'
    ?require('../../lib/server/combined-grouping-unresolved-context-hold').holdUnresolvedContext(parsed.output,{request,...encoding})
    :savedReceipt.schema==='combined-grouping-future-context-hold/1'
    ?require('../../lib/server/combined-grouping-future-context-hold').holdFutureContext(parsed.output,{request,...encoding})
    :savedReceipt.schema==='combined-grouping-orphan-context-hold/1'
    ?require('../../lib/server/combined-grouping-orphan-context-hold').holdOrphanContext(parsed.output,{request,...encoding})
    :savedReceipt.schema==='combined-grouping-sibling-evidence-conversion/1'
    ?require('../../lib/server/combined-grouping-sibling-evidence-conversion').convertSiblingEvidence(parsed.output,{request,...encoding})
    :savedReceipt.schema==='combined-grouping-citation-label-conversion/1'
      ?require('../../lib/server/combined-grouping-citation-label-conversion').convertCitationLabels(parsed.output,{request,...encoding})
    :savedReceipt.schema==='combined-grouping-quotation-suffix-conversion/1'
      ?require('../../lib/server/combined-grouping-quotation-suffix-conversion').convertQuotationSuffix(parsed.output,{request,...encoding})
    :savedReceipt.schema==='combined-grouping-selected-value-copy-conversion/1'
      ?require('../../lib/server/combined-grouping-selected-value-conversion').convertSelectedValueCopy(parsed.output,{request,...encoding})
    :savedReceipt.schema==='combined-grouping-duplicate-proof-conversion/1'
      ?require('../../lib/server/combined-grouping-duplicate-proof-conversion').convertDuplicateProof(parsed.output,{request,...encoding})
    :savedReceipt.schema==='combined-grouping-source-context-conversion/1'
      ?require('../../lib/server/combined-grouping-source-context-conversion').convertSourceContext(parsed.output,{request,...encoding})
    :convertRecordedGroupingPacket(parsed.output,{request,...encoding});
  if(!equal(converted.output,read(directory,'converted-output.json'))
    ||!equal(converted.receipt,read(directory,'conversion-receipt.json'))
    ||!equal(converted.validation,read(directory,'converted-validation.json'))) {
    throw Error('REVIEWED_READING_RECORDED_CONVERSION_CHANGED');
  }
  if(savedReceipt.schema==='combined-grouping-source-context-conversion/1')
    require('../../lib/server/combined-grouping-source-context-conversion').verifySourceContextReview(
      converted,read(directory,'source-context-review.json'),read(directory,'source-review.json'));
  return converted.output;
}

function prepareFromInput({packet_input,request,output,source_review,reviewed_preparation,canonical_bytes,source_units,source_context_groups,ownership_amendment=null,context_removal=null},limits={}) {
  if(!Array.isArray(source_context_groups))throw Error('REVIEWED_READING_SOURCE_GROUPS_REQUIRED');
  const validation=validateCombinedGroupingPacket(output,request);
  let replay=assembleReviewedCombinedGroupingPacket({packet_input,request,validation,source_review});
  if(!equal(replay,reviewed_preparation))throw Error('REVIEWED_READING_GROUPING_REPLAY_CHANGED');
  if(ownership_amendment&&context_removal)throw Error('REVIEWED_READING_AMENDMENT_PARENTS_CONFLICT');
  if(context_removal)replay=require('../../lib/server/combined-grouping-context-removal')
    .applyReviewedGroupingContextRemoval({...context_removal,fact_account:packet_input.fact_account,
      source_account:packet_input.source_account,prior_preparation:replay}).preparation;
  if(ownership_amendment)replay=require('../../lib/server/combined-grouping-ownership-amendment')
    .applyReviewedGroupingOwnershipAmendment({...ownership_amendment,
      fact_account:packet_input.fact_account,source_account:packet_input.source_account,
      prior_preparation:replay,source_units,canonical_bytes,
      reference_limitations:packet_input.reference_limitations,semantic_review:packet_input.semantic_review||null}).preparation;
  const batches=prepareCombinedReadingBatches({
    fact_account:packet_input.fact_account,source_account:packet_input.source_account,event_account:replay.event_account,
    canonical_bytes,source_units,reference_limitations:packet_input.reference_limitations,
    semantic_review:packet_input.semantic_review||null,source_context_groups
  },limits);
  const owned=new Set(replay.event_account.events.flatMap(event=>event.members.map(row=>row.record_ref.record_id)));
  const context=new Set(replay.event_account.events.flatMap(event=>event.context.map(row=>row.record_ref.record_id)));
  return {batches,grouping_preparation_id:replay.preparation_id,
    coverage:{...batches.coverage,selected_record_count:packet_input.fact_account.records.length,
      owned_record_count:owned.size,context_only_record_ids:[...context].filter(id=>!owned.has(id)),
      records_outside_events:packet_input.fact_account.records.map(row=>row.record_ref.record_id).filter(id=>!owned.has(id)&&!context.has(id))},
    source_comparison:'NOT_RUN',full_coverage_acceptance:'NOT_ESTABLISHED',provider_calls:0,
    fact_acceptance:false,human_review_state:'NOT_REVIEWED'};
}

function prepare({request_id,limits={}}) {
  if(!/^combined-event-grouping-request:[a-f0-9]{64}$/.test(request_id||''))throw Error('REVIEWED_READING_REQUEST_ID_INVALID');
  const directory=path.join(BASE,request_id);
  const verified=verifyFreeze(directory,{require_current_code:false});
  const {request,packet_input}=verified;
  const output=recordedOutput(directory,verified);
  const canonical_bytes=loadLocalSourceBundle({directory:PRODUCT}).readCanonicalBytes();
  const source_units=read(path.join(ROOT,'.extract-runs/extraction-full-background-20260913'),'inputs.json').source_units;
  const sourceDirectory=path.join(ROOT,'.extract-runs/extraction-full-background-20260913');
  const outlineSources=read(sourceDirectory,'source-outline.request.json').source_units;
  if(outlineSources.length!==source_units.length||outlineSources.some((row,index)=>row.index!==index||row.text!==source_units[index].text)) {
    throw Error('REVIEWED_READING_OUTLINE_SOURCE_CHANGED');
  }
  const source_context_groups=read(sourceDirectory,'source-outline.result.json').output.events
    .map(event=>({id:event.id,source_indices:event.source_units}));
  return prepareFromInput({packet_input,request,output,
    source_review:read(directory,'source-review.json'),reviewed_preparation:read(directory,'reviewed-preparation.json'),
    canonical_bytes,source_units,source_context_groups},limits);
}

function prepareFromSelectedReplay({packets,selected_replay,canonical_bytes,source_units,source_context_groups=null,source_audit_input=null},limits={}) {
  if(!selected_replay||selected_replay.schema!=='verified-selected-ownership-replay/1')throw Error('REVIEWED_READING_SELECTED_REPLAY_REQUIRED');
  const replay=require('../../lib/server/selected-ownership-replay').replaySelectedOwnership({packets});
  if(!equal(replay,selected_replay))throw Error('REVIEWED_READING_SELECTED_REPLAY_CHANGED');
  const input=packets[0].packet_input;
  let facts=input.fact_account,account=replay.event_account,audit=null;
  const heldEvents=[],assessmentBindings=[];
  if(source_audit_input){
    const {createCombinedFactAccount}=require('../../lib/server/combined-fact-account');
    const {createCombinedEventAccount}=require('../../lib/server/combined-event-account');
    const {prepareSavedSourceAuditHolds}=require('../../lib/server/combined-source-audit-holds');
    const {fact_inputs,selectedAudit,sourceAuditProfile,directory}=source_audit_input;
    if(!fact_inputs||fact_inputs.model_assessments!==undefined)throw Error('REVIEWED_READING_AUDIT_FACT_INPUT_INVALID');
    const original=createCombinedFactAccount({...fact_inputs,canonical_bytes});
    if(!equal(original,facts))throw Error('REVIEWED_READING_AUDIT_ORIGINAL_CHANGED');
    audit=prepareSavedSourceAuditHolds({snapshot:fact_inputs.snapshot,directory,selectedAudit,sourceAuditProfile,
      source_account:input.source_account,fact_account:facts});
    facts=createCombinedFactAccount({...fact_inputs,canonical_bytes,model_assessments:audit.model_assessments});
    const heldIds=new Set(audit.model_assessments.map(row=>row.record_ref.record_id));
    const draft=structuredClone(replay.event_draft);draft.fact_account_id=facts.account_id;
    draft.events=draft.events.filter(event=>{
      const affected=[event.anchor,...event.members,...event.context].filter(row=>heldIds.has(row.record_ref.record_id));
      if(!affected.length)return true;
      heldEvents.push({state:'REVIEW_REQUIRED',reason:'ORIGINAL_SOURCE_AUDIT_ISSUE',original_event:structuredClone(event),
        affected_record_refs:affected.map(row=>row.record_ref),source_audit_receipt_id:audit.receipt_id});
      return false;
    });
    const ids=new Set(draft.events.flatMap(event=>[event.anchor,...event.members].map(row=>row.record_ref.record_id)));
    const anchors=structuredClone(replay.meeting_anchors);
    anchors.anchors=anchors.anchors.filter(row=>ids.has(row.child_candidate_id)&&ids.has(row.meeting_candidate_id));
    const {contentId}=require('../../lib/storylines/phase0-analysis');
    const retainedLinks=replay.membership_links.filter(row=>ids.has(row.anchor.record_ref.record_id)&&ids.has(row.member.record_ref.record_id));
    const links=retainedLinks.map(row=>({...structuredClone(row),fact_account_id:facts.account_id}));
    const assessments=retainedLinks.map((row,index)=>{
      const oldId=contentId('combined-event-membership-link',row);
      const original=replay.assessments.find(item=>item.target_id===oldId);
      if(!original)throw Error('REVIEWED_READING_AUDIT_LINK_ASSESSMENT_MISSING');
      const target_id=contentId('combined-event-membership-link',links[index]);
      assessmentBindings.push({original_target_id:oldId,target_id,assessment_id:original.assessment_id,
        basis:'UNCHANGED_LINK_FIELDS_NEW_FACT_ACCOUNT_ID_ONLY'});
      return {...original,target_id};
    });
    account=createCombinedEventAccount({fact_account:facts,source_account:input.source_account,event_draft:draft,
      meeting_anchors:anchors,membership_links:links,assessments,selected_bid_reference_policy:replay.event_account.selected_bid_reference_policy});
  }
  const batches=prepareCombinedReadingBatches({fact_account:facts,source_account:input.source_account,
    event_account:account,canonical_bytes,source_units,source_context_groups,
    reference_limitations:audit?require('../../lib/server/combined-reference-limitations').buildCombinedReferenceLimitations({
      snapshot:source_audit_input.fact_inputs.snapshot,fact_account:facts,source_units:source_units.map((unit,index)=>({...unit,index})),canonical_bytes}):input.reference_limitations||null,
    semantic_review:input.semantic_review||null},limits);
  const owned=new Set(account.events.flatMap(event=>event.members.map(row=>row.record_ref.record_id)));
  const context=new Set(account.events.flatMap(event=>event.context.map(row=>row.record_ref.record_id)));
  return {batches,selected_replay_id:replay.replay_id,grouping_preparation_id:replay.original_preparation_id,
    selected_bid_reference_policy:replay.event_account.selected_bid_reference_policy,
    ...(audit?{source_audit_handoff:audit,held_events:heldEvents,retained_link_assessment_bindings:assessmentBindings,
      fact_account:facts,event_account:account}:{}),
    coverage:{...batches.coverage,selected_record_count:input.fact_account.records.length,owned_record_count:owned.size,
      context_only_record_ids:[...context].filter(id=>!owned.has(id)),
      records_outside_events:input.fact_account.records.map(row=>row.record_ref.record_id).filter(id=>!owned.has(id)&&!context.has(id)),
      held_record_refs:structuredClone(replay.held_record_refs),unresolved:structuredClone(replay.unresolved)},
    source_comparison:'NOT_RUN',full_coverage_acceptance:'NOT_ESTABLISHED',provider_calls:0,
    fact_acceptance:false,human_review_state:'NOT_REVIEWED'};
}

module.exports={prepare,prepareFromInput,prepareFromSelectedReplay,recordedOutput,replayOriginalOutput};
if(require.main===module) {
  if(process.argv.length!==3)throw Error('Use the checked grouping request ID. This command makes no model calls.');
  try {
    const result=prepare({request_id:process.argv[2]});
    console.log(JSON.stringify({...result,batches:{batch_plan_id:result.batches.batch_plan_id,blocked:result.batches.blocked,
      requests:result.batches.requests.map(request=>({request_id:request.request_id,event_ids:request.event_ids,
        bytes:Buffer.byteLength(JSON.stringify(request))}))}},null,2));
  } catch(error){console.error(error.stack);process.exitCode=1;}
}
