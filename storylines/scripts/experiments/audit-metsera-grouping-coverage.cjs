'use strict';

const fs=require('node:fs'),path=require('node:path');
const {createHash}=require('node:crypto');
const {isDeepStrictEqual:equal}=require('node:util');
const {contentId}=require('../../lib/storylines/phase0-analysis');
const {createCombinedEventAccount}=require('../../lib/server/combined-event-account');
const {prepareCombinedGroupingPlan}=require('../../lib/server/combined-event-grouping-plan');
const {projectCombinedSemanticFacts}=require('../../lib/server/combined-semantic-review');
const {assembleReviewedCombinedGroupingPacket,validateCombinedGroupingPacket}=require('../../lib/server/combined-event-grouping-packet');
const {loadMetseraGroupingInputs}=require('./plan-metsera-event-grouping.cjs');
const runner=require('./run-metsera-grouping-packet.cjs');
const {recordedOutput}=require('./prepare-reviewed-grouping-reading.cjs');
const {prepareFromInput:rebuildReuse}=require('./reuse-metsera-reviewed-grouping-v4.cjs');
const ROOT=path.resolve(__dirname,'../..');
const BASE=path.join(ROOT,'.extract-runs/metsera-grouping-packets-20260913');
const FIRST='combined-event-grouping-request:919cd7140b1d4f28088580a3daefc5a51eb71d0e15cf535b6c0eada76e925284';
const fail=code=>{throw Error('METSERA_GROUPING_COVERAGE_'+code);};
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const assertEqual=(a,b,code)=>{if(!equal(a,b))fail(code);};
const sorted=values=>[...values].sort();

function applyRecordedSupersession({outcomes,successor_outcomes,receipt,expected_binding,request}){
  const {receipt_id,...receiptBody}=receipt||{};
  if(receiptBody.schema!=='metsera-grouping-reconsideration-receipt/1'
    ||!equal(sorted(Object.keys(receiptBody)),sorted(['schema','request_id','binding','launcher_sha256','provider_calls']))
    ||receipt_id!==contentId('metsera-grouping-reconsideration-receipt',receiptBody)
    ||receiptBody.provider_calls!==0||receiptBody.request_id!==request.request_id)fail('SUPERSESSION_RECEIPT_INVALID');
  const binding=receipt.binding,{binding_id,...body}=binding||{};
  if(binding_id!==contentId('metsera-grouping-reconsideration-binding',body))fail('SUPERSESSION_BINDING_INVALID');
  assertEqual(binding,expected_binding,'SUPERSESSION_BINDING_CHANGED');
  if(body.schema!=='metsera-grouping-reconsideration-binding/1'||body.selected_fact_changes!==false
    ||body.human_review!=='NOT_REVIEWED'||body.fact_acceptance!==false
    ||body.activity_scope!=='OCCURRENCES_AND_ONGOING_ACTIVITY'||request.activity_scope!==body.activity_scope
    ||body.record_ids?.length!==9||new Set(body.record_ids).size!==9||body.superseded?.length!==9)fail('SUPERSESSION_SCOPE_INVALID');
  assertEqual(request.owned_record_ids,body.record_ids,'SUPERSESSION_SCOPE_CHANGED');
  assertEqual(request.context_record_ids,body.context_record_ids,'SUPERSESSION_CONTEXT_CHANGED');
  assertEqual(sorted(successor_outcomes.map(row=>row.record_ref.record_id)),sorted(body.record_ids),'SUPERSESSION_SUCCESSOR_SCOPE_CHANGED');
  const retained=structuredClone(outcomes),history=[];
  for(const id of body.record_ids){
    const proof=body.superseded.filter(row=>row.record_ref.record_id===id),prior=retained.filter(row=>row.record_ref.record_id===id);
    const next=successor_outcomes.find(row=>row.record_ref.record_id===id);
    if(proof.length!==1||prior.length!==1)fail('SUPERSESSION_ORIGINAL_MISSING_OR_DUPLICATE');
    const original=prior[0],row=proof[0],review=row.original_source_review,decision=row.original_decision;
    if(original.disposition!=='UNRESOLVED'||original.review_state!=='UNRESOLVED'||original.owner_record_id!==null
      ||original.request_id!==body.original_request_id||original.review_id!==body.original_source_review_id
      ||original.decision_id!==row.decision_id||review.decision_id!==row.decision_id||review.state!=='UNRESOLVED'
      ||original.reason!==review.rationale||decision.record_id!==id||decision.disposition!=='UNRESOLVED'
      ||decision.owner_record_id!==null||next.request_id!==request.request_id)fail('SUPERSESSION_ORIGINAL_CHANGED');
    assertEqual(original.record_ref,row.record_ref,'SUPERSESSION_ORIGINAL_REVISION_CHANGED');
    assertEqual(next.record_ref,row.record_ref,'SUPERSESSION_SUCCESSOR_REVISION_CHANGED');
    history.push({record_ref:row.record_ref,receipt_id,binding_id,original_outcome:structuredClone(original),
      original_decision:structuredClone(decision),original_source_review:structuredClone(review),successor_outcome:structuredClone(next)});
    retained[retained.indexOf(original)]=structuredClone(next);
  }
  return {outcomes:retained,history};
}

function classifyRecordDispositions({selected_records,planned_record_ids,events,outcomes,field_holds=[]}){
  const selected=new Map(selected_records.map(row=>[row.record_ref.record_id,row]));
  if(selected.size!==selected_records.length||new Set(planned_record_ids).size!==planned_record_ids.length
    ||!equal(sorted(selected.keys()),sorted(planned_record_ids)))fail('PLAN_SCOPE_INVALID');
  const decisions=new Map(),owners=new Map(),contexts=new Map(),anchors=new Map();
  for(const outcome of outcomes){
    const id=outcome.record_ref?.record_id,record=selected.get(id);
    if(!record||!equal(record.record_ref,outcome.record_ref))fail('OUTCOME_REFERENCE_INVALID');
    if(decisions.has(id))fail('DUPLICATE_OUTCOME_SUPERSESSION_NOT_IMPLEMENTED');
    if(!['SEPARATE','OWNED','CONTEXT','UNRESOLVED'].includes(outcome.disposition)
      ||!['SUPPORTED','CONFLICTING','UNRESOLVED'].includes(outcome.review_state)
      ||!outcome.review_id||!outcome.decision_id||!outcome.reason)fail('OUTCOME_INVALID');
    decisions.set(id,outcome);
  }
  function checkSelection(selection){
    const record=selected.get(selection.record_ref?.record_id);
    if(!record||!equal(selection.record_ref,record.record_ref)||!selection.evidence_span_ids?.length
      ||new Set(selection.evidence_span_ids).size!==selection.evidence_span_ids.length
      ||selection.evidence_span_ids.some(id=>!record.selected_evidence_span_ids.includes(id)))fail('EVENT_REFERENCE_INVALID');
    return record.record_ref.record_id;
  }
  for(const event of events){
    const anchor=checkSelection(event.anchor);
    if(anchors.has(anchor)||[...anchors.values()].includes(event.event_id))fail('DUPLICATE_EVENT');
    anchors.set(anchor,event.event_id);
    if(!event.members.some(row=>equal(row,event.anchor)))fail('ANCHOR_NOT_OWNED');
    for(const member of event.members){
      const id=checkSelection(member);
      if(owners.has(id))fail('DUPLICATE_OWNERSHIP');
      owners.set(id,{event_id:event.event_id,anchor_record_id:anchor});
    }
    const localContext=new Set();
    for(const context of event.context){
      const id=checkSelection(context);
      if(localContext.has(id)||event.members.some(row=>row.record_ref.record_id===id))fail('CONTEXT_MEMBERSHIP_INVALID');
      localContext.add(id);
      contexts.set(id,[...(contexts.get(id)||[]),{event_id:event.event_id,anchor_record_id:anchor}]);
    }
  }
  for(const hold of field_holds){
    if(!equal(selected.get(hold.record_ref?.record_id)?.record_ref,hold.record_ref)||!hold.field||!hold.assessment_id)fail('FIELD_HOLD_INVALID');
  }
  const counts={OWNED:0,CONTEXT_ONLY:0,UNRESOLVED_HELD:0,PENDING:0},records=[];
  for(const [id,record] of selected){
    const outcome=decisions.get(id),owner=owners.get(id),context=contexts.get(id)||[];
    let state,reason=null;
    if(!outcome){
      if(owner)fail('OWNERSHIP_WITHOUT_REVIEWED_OUTCOME');
      state='PENDING';reason='NO_RECORDED_GROUPING_OUTCOME';
    }else if(outcome.review_state!=='SUPPORTED'||outcome.disposition==='UNRESOLVED'){
      if(owner||context.length)fail('HELD_RECORD_DISPLAYED');
      state='UNRESOLVED_HELD';reason=outcome.reason;
    }else if(outcome.disposition==='CONTEXT'){
      if(owner)fail('CONTEXT_RECORD_REOWNED');
      const supportedTargets=outcome.context_anchor_record_ids||[];
      if(context.length&&supportedTargets.some(target=>!context.some(row=>row.anchor_record_id===target)))fail('CONTEXT_EDGE_LOST');
      if(!supportedTargets.length||!context.length){
        if(!outcome.withheld_reason)fail('CONTEXT_WITHOUT_RETAINED_EDGE');
        state='UNRESOLVED_HELD';reason=outcome.withheld_reason;
      }else state='CONTEXT_ONLY';
    }else{
      const expectedAnchor=outcome.disposition==='SEPARATE'?id:outcome.owner_record_id;
      if(!owner){
        const parent=decisions.get(expectedAnchor);
        if(outcome.disposition!=='OWNED'||!parent||parent.review_state==='SUPPORTED'&&parent.disposition!=='UNRESOLVED')fail('REVIEWED_OWNERSHIP_LOST');
        if(context.length)fail('HELD_RECORD_DISPLAYED');
        state='UNRESOLVED_HELD';reason='OWNER_DECISION_HELD';
      }else{
        if(owner.anchor_record_id!==expectedAnchor)fail('OWNER_CHANGED');
        state='OWNED';
      }
    }
    for(const row of context){
      if(outcome&&!outcome.context_anchor_record_ids?.includes(row.anchor_record_id))fail('CONTEXT_WITHOUT_REVIEWED_EDGE');
    }
    counts[state]++;
    records.push({record_ref:record.record_ref,state,reason,owner_event_id:owner?.event_id||null,
      context_event_ids:context.map(row=>row.event_id),outcome:outcome||null,
      field_holds:field_holds.filter(hold=>hold.record_ref.record_id===id)});
  }
  return {counts,records,selected_record_count:selected.size,recorded_outcome_count:decisions.size,
    event_count:events.length,context_use_count:[...contexts.values()].reduce((n,rows)=>n+rows.length,0),
    context_record_count:contexts.size,owned_context_overlap:[...owners.keys()].filter(id=>contexts.has(id)).length,
    disposition_coverage:counts.PENDING?'PARTIAL':'COMPLETE',unexplained_record_count:0};
}

function checkedFile(filename){
  const file=path.resolve(ROOT,filename),relative=path.relative(BASE,file);
  if(!relative||relative.startsWith('..')||path.isAbsolute(relative))fail('FILE_OUTSIDE_RUN');
  const stat=fs.lstatSync(file);
  if(!stat.isFile()||stat.isSymbolicLink()||stat.size>128*1024*1024||fs.realpathSync(file)!==file)fail('FILE_UNSAFE');
  const bytes=fs.readFileSync(file);
  return {file,value:JSON.parse(bytes),sha256:hash(bytes)};
}
const read=file=>checkedFile(file).value;

async function audit({preparation_file}){
  if(typeof preparation_file!=='string'||!preparation_file.trim())fail('EXPLICIT_PREPARATION_REQUIRED');
  const first=checkedFile(preparation_file),loaded=await loadMetseraGroupingInputs({selection_file:'automated-source-correction-selection-v4.json'});
  const plan=prepareCombinedGroupingPlan({...loaded,structural_groups:loaded.snapshot.section_manifest.structural_groups,
    unresolved_references:loaded.snapshot.unresolved_references,limits:{max_owned_source_units:4,max_owned_records:20,max_model_request_bytes:120000}});
  const steps=[],active=new Set(),resolved=new Map();let reused=null;
  function packetOutcomes(step){
    const {request,validation,source_review:review,preparation}=step;
    const withheld=new Map(preparation.withheld_context_edges.map(row=>[row.edge_id,row]));
    return validation.decision_bindings.map(binding=>{
      const decision=validation.output.decisions.find(row=>row.record_id===binding.record_id);
      const reviewRow=review.decisions.find(row=>row.decision_id===binding.decision_id);
      const edges=validation.context_edge_bindings.filter(row=>row.context_record_id===binding.record_id);
      return {record_ref:request.records.find(row=>row.record_ref.record_id===binding.record_id).record_ref,
        disposition:decision.disposition,owner_record_id:decision.owner_record_id,decision_id:binding.decision_id,
        request_id:request.request_id,review_state:reviewRow.state,review_id:review.review_id,reason:reviewRow.rationale,
        context_anchor_record_ids:edges.filter(row=>!withheld.has(row.edge_id)).map(row=>row.event_anchor_record_id),
        withheld_reason:edges.filter(row=>withheld.has(row.edge_id)).map(row=>withheld.get(row.edge_id).reason).join('; ')||null};
    });
  }
  function visit(filename){
    const file=checkedFile(filename),prep=file.value;
    if(active.has(prep.preparation_id))fail('PREPARATION_CYCLE');
    if(resolved.has(prep.preparation_id)){assertEqual(resolved.get(prep.preparation_id),prep,'PREPARATION_ID_COLLISION');return prep;}
    active.add(prep.preparation_id);
    if(prep.schema==='metsera-combined-reviewed-grouping-seed/1'){
      const {preparation_id,...body}=prep;
      if(preparation_id!==contentId('metsera-combined-reviewed-grouping-seed',body))fail('SEED_HASH_INVALID');
      const initial=visit(path.join(BASE,FIRST,'reviewed-preparation.json'));
      reused=read(path.join(BASE,'reused-v4-preparation.json'));
      assertEqual(rebuildReuse({root:ROOT,implementation_root:ROOT,input:loaded}),reused,'REUSE_REPLAY_CHANGED');
      assertEqual(prep.source_preparation_ids,[initial.preparation_id,reused.preparation_id],'SEED_SOURCE_CHANGED');
      const expected=[initial,reused];
      for(const key of ['membership_links','assessments'])assertEqual(prep[key],expected.flatMap(row=>row[key]),'SEED_PROOF_CHANGED');
      assertEqual(prep.event_draft,{fact_account_id:loaded.fact_account.account_id,events:expected.flatMap(row=>row.event_draft.events)},'SEED_MEMBERSHIP_CHANGED');
      assertEqual(prep.meeting_anchors,initial.meeting_anchors,'SEED_MEETING_ANCHORS_CHANGED');
      assertEqual(createCombinedEventAccount({fact_account:loaded.fact_account,source_account:loaded.source_account,
        event_draft:prep.event_draft,membership_links:prep.membership_links,assessments:prep.assessments,
        meeting_anchors:prep.meeting_anchors}),prep.event_account,'SEED_ACCOUNT_CHANGED');
      if(prep.human_review!=='NOT_REVIEWED'||prep.fact_acceptance!==false)fail('SEED_ACCEPTANCE_CHANGED');
    }else{
      const directory=path.dirname(file.file);
      const verified=runner.verifyFreeze(directory,{require_current_code:false});
      assertEqual(verified.packet_input.fact_account,loaded.fact_account,'SELECTED_FACTS_CHANGED');
      assertEqual(verified.packet_input.source_account,loaded.source_account,'SOURCE_ACCOUNT_CHANGED');
      assertEqual(verified.packet_input.source_units,loaded.source_units,'SOURCE_UNITS_CHANGED');
      const output=recordedOutput(directory,verified),validation=validateCombinedGroupingPacket(output,verified.request);
      const reviews=fs.readdirSync(directory).filter(name=>/^source-review.*\.json$/.test(name))
        .map(name=>read(path.join(directory,name))).filter(review=>review.review_id===prep.source_review_id);
      if(!reviews.length||reviews.some(review=>!equal(review,reviews[0])))fail('EXACT_SOURCE_REVIEW_MISSING');
      const meta=read(path.join(directory,'preparation.json'));
      if(meta.prior_grouping_provenance){
        const prior=checkedFile(meta.prior_grouping_provenance.file);
        if(prior.sha256!==meta.prior_grouping_provenance.sha256)fail('PRIOR_FILE_CHANGED');
        assertEqual(prior.value,verified.packet_input.prior_grouping_preparation,'PRIOR_INPUT_CHANGED');
        if(prior.value.event_account.event_account_id!==prep.prior_event_account_id)fail('PRIOR_ACCOUNT_CHANGED');
        visit(prior.file);
      }else if(verified.packet_input.prior_grouping_preparation!==null||prep.prior_event_account_id!==null)fail('PRIOR_PROVENANCE_MISSING');
      assertEqual(assembleReviewedCombinedGroupingPacket({validation,request:verified.request,
        packet_input:verified.packet_input,source_review:reviews[0]}),prep,'PACKET_REPLAY_CHANGED');
      let supersession=null;
      if(fs.existsSync(path.join(directory,'superseded-decisions.json'))){
        const receipt=checkedFile(path.join(directory,'superseded-decisions.json'));
        const launcherFile=path.join(BASE,'freeze-packet1-ongoing-reconsideration.cjs');
        if(receipt.value.launcher_sha256!==hash(fs.readFileSync(launcherFile)))fail('SUPERSESSION_LAUNCHER_CHANGED');
        if(verified.frozen.packet_index!==0||!meta.prior_grouping_provenance)fail('SUPERSESSION_PREDECESSOR_MISSING');
        const replay=require(launcherFile).createOptions(meta.prior_grouping_provenance.file);
        replay.options.packetBuilder(verified.packet_input);
        assertEqual(replay.binding.prior_preparation_id,verified.packet_input.prior_grouping_preparation.preparation_id,'SUPERSESSION_PRIOR_CHANGED');
        supersession={receipt:receipt.value,expected_binding:replay.binding,file:path.relative(ROOT,receipt.file),sha256:receipt.sha256};
      }
      steps.push({request:verified.request,validation,source_review:reviews[0],preparation:prep,
        file:path.relative(ROOT,file.file),sha256:file.sha256,packet_index:verified.frozen.packet_index,supersession});
    }
    active.delete(prep.preparation_id);resolved.set(prep.preparation_id,prep);return prep;
  }
  const final=visit(first.file),supersession_history=[];let outcomes=[];
  for(const step of steps){
    const next=packetOutcomes(step);
    if(!step.supersession){outcomes.push(...next);continue;}
    const applied=applyRecordedSupersession({outcomes,successor_outcomes:next,...step.supersession,request:step.request});
    outcomes=applied.outcomes;supersession_history.push(...applied.history);
  }
  if(reused){
    const historical=new Map();
    for(const [directory,proofKey,validationFile] of [
      ['event-grouping-metsera-20260913','base','validation.json'],
      ['event-grouping-aug11-metsera-20260913','august_11','expanded-validation.json']]){
      const historicalRead=name=>{
        const bytes=fs.readFileSync(path.join(ROOT,'.extract-runs',directory,name));
        if(hash(bytes)!==reused.historical_provenance.file_proofs[proofKey][name].sha256)fail('HISTORICAL_OUTCOME_CHANGED');
        return JSON.parse(bytes);
      };
      const savedValidation=historicalRead(validationFile),validation=savedValidation.grouping_validation||savedValidation;
      const review=historicalRead('source-review.json');
      for(const binding of validation.decision_bindings){
        if(historical.has(binding.record_id))fail('DUPLICATE_REUSED_HISTORY');
        historical.set(binding.record_id,{decision_id:binding.decision_id,request_id:validation.request_id,
          review_id:review.review_id,review:review.decisions.find(row=>row.decision_id===binding.decision_id)});
      }
    }
    const reusedIds=new Set(reused.planner_intersection.packets.flatMap(row=>row.reviewed_owned_record_ids));
    const reuseOutcomes=[];
    for(const event of reused.event_account.events)for(const member of event.members){
      const original=historical.get(member.record_ref.record_id);
      if(original?.review?.state!=='SUPPORTED')fail('REUSED_SOURCE_REVIEW_MISSING');
      reuseOutcomes.push({
      record_ref:member.record_ref,disposition:member.record_ref.record_id===event.anchor.record_ref.record_id?'SEPARATE':'OWNED',
      owner_record_id:member.record_ref.record_id===event.anchor.record_ref.record_id?null:event.anchor.record_ref.record_id,
      decision_id:original.decision_id,request_id:original.request_id,review_state:'SUPPORTED',
      review_id:original.review_id,reason:original.review.rationale,reuse_preparation_id:reused.preparation_id,
      context_anchor_record_ids:reused.event_account.events.filter(row=>row.context.some(item=>item.record_ref.record_id===member.record_ref.record_id))
        .map(row=>row.anchor.record_ref.record_id)});
    }
    const collective=reused.collective_source_review;
    const originalCollective=historical.get(collective.context_record_ref.record_id);
    if(!originalCollective)fail('COLLECTIVE_HISTORY_MISSING');
    reuseOutcomes.push({record_ref:collective.context_record_ref,disposition:'CONTEXT',owner_record_id:null,
      decision_id:originalCollective.decision_id,request_id:originalCollective.request_id,review_state:'SUPPORTED',review_id:collective.review_id,
      historical_source_review_id:originalCollective.review_id,reuse_preparation_id:reused.preparation_id,
      reason:collective.edges.map(row=>row.rationale).join(' '),context_anchor_record_ids:collective.edges.map(row=>row.event_anchor_record_ref.record_id)});
    assertEqual(sorted(reuseOutcomes.map(row=>row.record_ref.record_id)),sorted(reusedIds),'REUSED_OUTCOME_SCOPE_CHANGED');
    outcomes.push(...reuseOutcomes);
  }
  // Later packets may add context to a record whose ownership was already decided.
  for(const step of steps)for(const edge of step.validation.context_edge_bindings){
    if(step.preparation.withheld_context_edges.some(row=>row.edge_id===edge.edge_id))continue;
    const outcome=outcomes.find(row=>row.record_ref.record_id===edge.context_record_id);
    if(outcome&&!outcome.context_anchor_record_ids.includes(edge.event_anchor_record_id))outcome.context_anchor_record_ids.push(edge.event_anchor_record_id);
  }
  const semantic=JSON.parse(fs.readFileSync(path.join(ROOT,runner.SEMANTIC_REVIEW_FILE),'utf8'));
  projectCombinedSemanticFacts({fact_account:loaded.fact_account,source_account:loaded.source_account,review:semantic,expected_review_id:semantic.review_id});
  const result=classifyRecordDispositions({selected_records:loaded.fact_account.records,
    planned_record_ids:plan.packets.flatMap(packet=>packet.input.owned_record_ids),events:final.event_account.events,outcomes,
    field_holds:semantic.assessments.map(row=>({record_ref:row.record_ref,field:row.field,state:row.state,assessment_id:row.assessment_id,issue:row.issue}))});
  return {schema:'metsera-cumulative-grouping-coverage/1',fact_account_id:loaded.fact_account.account_id,
    source_account_id:loaded.fact_account.source_account_id,plan_id:plan.plan_id,preparation_id:final.preparation_id,
    event_account_id:final.event_account.event_account_id,...result,
    packet_steps:steps.map(step=>({file:step.file,sha256:step.sha256,packet_index:step.packet_index,
      preparation_id:step.preparation.preparation_id,source_review_id:step.source_review.review_id})),
    ...(supersession_history.length?{supersession_history,supersession_receipts:steps.filter(step=>step.supersession).map(step=>({
      file:step.supersession.file,sha256:step.supersession.sha256,receipt_id:step.supersession.receipt.receipt_id}))}:{}),
    reused_outcome_count:reused?reused.reused_record_count+reused.corrected_context_record_count:0,
    semantic_review_id:semantic.review_id,recorded_output_and_source_review_replay:'PASS',
    new_source_comparison:'NOT_RUN',human_review:'NOT_REVIEWED',fact_acceptance:false,provider_calls:0};
}

module.exports={audit,classifyRecordDispositions,applyRecordedSupersession};
if(require.main===module){
  const [preparation_file,mode,...extra]=process.argv.slice(2);
  if(!preparation_file||mode&&mode!=='--full'||extra.length)throw Error('Supply one explicit reviewed-preparation path, optionally followed by --full.');
  audit({preparation_file}).then(result=>{
    const {records,...summary}=result;
    console.log(JSON.stringify(mode==='--full'?result:summary,null,2));
  }).catch(error=>{console.error(error);process.exitCode=1;});
}
