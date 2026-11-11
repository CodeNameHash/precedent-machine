'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const {contentId}=require('../../lib/storylines/phase0-analysis');
const {prepareExistingDealGrouping}=require('./prepare-existing-deal-grouping.cjs');
const {verifyFreeze}=require('./run-metsera-grouping-packet.cjs');
const {recordedOutput,prepareFromInput}=require('./prepare-reviewed-grouping-reading.cjs');
const {validateCombinedGroupingPacket,assembleReviewedCombinedGroupingPacket}=require('../../lib/server/combined-event-grouping-packet');
const {classifyRecordDispositions}=require('./audit-metsera-grouping-coverage.cjs');
const {loadLocalSourceBundle}=require('../../lib/storylines/local-source-bundle');
const {buildCombinedReferenceLimitations}=require('../../lib/server/combined-reference-limitations');
const {applyReviewedGroupingOwnershipAmendment}=require('../../lib/server/combined-grouping-ownership-amendment');
const {applyReviewedGroupingContextRemoval}=require('../../lib/server/combined-grouping-context-removal');
const ROOT=path.resolve(__dirname,'../..'),LOCAL=path.join(ROOT,'.extract-runs');
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const executionFiles=[__filename,require.resolve('./run-existing-deal-reading.cjs'),
  require.resolve('./prepare-existing-deal-grouping.cjs'),require.resolve('./prepare-reviewed-grouping-reading.cjs'),
  require.resolve('./run-reviewed-grouping-reading.cjs'),
  require.resolve('../../lib/server/combined-grouping-ownership-amendment'),
  require.resolve('../../lib/server/combined-grouping-context-removal'),
  require.resolve('./run-grouping-evidence-correction.cjs'),
  require.resolve('../../lib/server/combined-grouping-evidence-correction'),
  require.resolve('./run-contact-owner-evidence-correction.cjs'),
  require.resolve('../../lib/server/combined-grouping-contact-owner-correction'),
  require.resolve('../../lib/server/combined-grouping-future-context-hold'),
  require.resolve('../../lib/server/combined-grouping-selected-value-conversion'),
  require.resolve('../../lib/server/combined-grouping-unresolved-context-hold'),
  require.resolve('./defer-grouping-no-options-context.cjs'),
  require.resolve('../../lib/server/combined-grouping-no-options-hold'),
  require.resolve('../../lib/server/combined-grouping-evidence-hold'),
  require.resolve('../../lib/storylines/bounded-source-addition'),
  require.resolve('../../lib/server/combined-event-proposal-selection')];
const executionHashes=config=>Object.fromEntries([...executionFiles,...(config?.owned_proposal_card_policy?[require.resolve('../../lib/server/retained-context-execution-bytes')]:[]),...(config?.joined_source_config?[
  require.resolve('./prepare-bms-joined-grouping.cjs'),require.resolve('../../lib/server/combined-source-collection')]:[]),/* RETAINED_CONTEXT_HOOK_1_BEGIN */...(config?.retained_context_review_file?[require.resolve('../../lib/server/combined-grouping-retained-context-outcomes'),require.resolve('../../lib/server/retained-context-execution-bytes')]:[]),/* RETAINED_CONTEXT_HOOK_1_END */...(config?.bid_binding_correction_review_file
  ?[require.resolve('../../lib/server/reviewed-bid-binding-correction')]:[])].map(file=>[path.relative(ROOT,file),hash(/* RETAINED_CONTEXT_HOOK_2_BEGIN */require('../../lib/server/retained-context-execution-bytes').executionBytes(file,config,/* RETAINED_CONTEXT_HOOK_2_END */fs.readFileSync(file)/* RETAINED_CONTEXT_HOOK_3_BEGIN */)/* RETAINED_CONTEXT_HOOK_3_END */)]));
function readFile(filename,base=LOCAL) {
  const file=path.resolve(ROOT,filename);
  assert(file.startsWith(path.resolve(base)+path.sep),'Reading input outside selected directory');
  assert.equal(fs.realpathSync(file),file,'Reading input cannot be a symbolic link');
  const stat=fs.lstatSync(file);
  assert(stat.isFile()&&stat.size<=128*1024*1024,'Reading input must be a bounded regular file');
  const bytes=fs.readFileSync(file);
  return {file,value:JSON.parse(bytes),sha256:hash(bytes)};
}
function createPacketReader(base,additional=[]) {
  base=path.resolve(ROOT,base);
  assert(base.startsWith(LOCAL+path.sep),'Packet root outside local extraction directory');
  assert(Array.isArray(additional)&&additional.every(value=>typeof value==='string'&&value),'Invalid additional packet directories');
  const directories=additional.map(value=>path.resolve(ROOT,value)),used=new Set();
  assert.equal(new Set(directories).size,directories.length,'Duplicate additional packet directory');
  for(const directory of directories){
    assert(directory.startsWith(LOCAL+path.sep)&&!directory.startsWith(base+path.sep),'Additional packet directory outside allowed scope');
    assert.equal(path.basename(path.dirname(directory)),'packets','Exact packet directory required');
    assert(/^combined-event-grouping-request:[a-f0-9]{64}$/.test(path.basename(directory)),'Exact packet directory required');
    assert.equal(fs.realpathSync(directory),directory,'Symbolic packet directory');
    assert(fs.statSync(directory).isDirectory(),'Packet directory required');
  }
  return {read(filename){
    const file=path.resolve(ROOT,filename);
    if(file.startsWith(base+path.sep))return readFile(file,base);
    const directory=path.dirname(file);
    assert(directories.includes(directory),'Reading input outside selected packet directories');
    used.add(directory);return readFile(file,directory);
  },assertUsed(){assert.equal(used.size,directories.length,'Unused additional packet directory');}};
}
async function loadGroupingInputs(config){
  const inputFile=readFile(config.input_file),files=[inputFile];
  if(config.joined_source_config){
    assert(!config.selected_audit&&!config.context_removal_review_file
      &&!config.bid_binding_correction_review_file&&!config.retained_context_review_file,
    'Joined sources require component-bound correction reviews');
    const joined=config.joined_source_config;
    assert.equal(path.resolve(ROOT,joined.base.input_file),inputFile.file,'Joined base input changed');
    assert.equal(path.resolve(ROOT,joined.base.product_directory),path.resolve(ROOT,config.product_directory),'Joined base product changed');
    const supplementary=readFile(joined.supplement.input_file);files.push(supplementary);
    const component=(settings,input)=>({productDirectory:settings.product_directory,input,
      outlineDirectory:settings.outline_directory,savedReadScope:settings.saved_read_scope||null});
    const prepared=await require('./prepare-bms-joined-grouping.cjs').prepareJoinedGrouping({
      base:component(joined.base,inputFile.value),supplement:component(joined.supplement,supplementary.value),
      limits:config.grouping_limits||undefined,approvedOversizeSourceComponents:config.approved_oversize_source_components||null});
    return {inputFile,files,input:{...inputFile.value,source_units:prepared.basis.source_units},
      loaded:{basis:prepared.basis,plan:prepared.plan},canonical_bytes:prepared.canonical_bytes};
  }
  const loaded=await prepareExistingDealGrouping({productDirectory:config.product_directory,input:inputFile.value,
    outlineDirectory:config.outline_directory,savedReadScope:config.saved_read_scope||null,selectedAudit:config.selected_audit||null,
    groupingLimits:config.grouping_limits||null,approvedOversizeSourceComponents:config.approved_oversize_source_components||null});
  return {inputFile,files,input:inputFile.value,loaded,
    canonical_bytes:loadLocalSourceBundle({directory:config.product_directory}).readCanonicalBytes()};
}
function requiredPacketIndices(packets) {
  return packets.flatMap((packet,index)=>{
    assert(Array.isArray(packet.input?.owned_record_ids),'Invalid planned ownership');
    if(packet.input.owned_record_ids.length)return [index];
    assert.equal(packet.owned_record_count,0,'Empty packet ownership count changed');
    assert.equal(packet.context_record_count,0,'Empty packet contains context work');
    for(const key of ['context_only_record_ids','records','evidence','unresolved_references','unbound_reference_issues'])
      assert.deepEqual(packet.input[key],[],'Empty packet contains source work: '+key);
    return [];
  });
}
function requireComplete(coverage,packetCount) {
  assert.equal(coverage.disposition_coverage,'COMPLETE','Grouping has pending records');
  assert.equal(coverage.counts.PENDING,0,'Grouping has pending records');
  assert.deepEqual(coverage.packet_steps.map(row=>row.packet_index),
    Array.isArray(packetCount)?requiredPacketIndices(packetCount):Array.from({length:packetCount},(_,i)=>i),'Grouping packet coverage incomplete');
}
function assertPlannedPacket({meta,verified,packet,plan_id,reference_limitations}) {
  assert(packet,'Unknown grouping packet');
  const expectedCase={case_id:packet.packet_id,record_ids:packet.input.owned_record_ids,
    source_indices:packet.owned_source_indices};
  assert.equal(meta.packet_index,verified.frozen.packet_index,'Packet index changed');
  assert.equal(meta.plan_id,plan_id,'Packet plan changed');
  assert.equal(meta.planner_packet_id,packet.packet_id,'Planner packet changed');
  assert.deepEqual(meta.original_planner_owned_record_ids,packet.input.owned_record_ids,'Original ownership changed');
  assert.deepEqual(verified.request.owned_record_ids,packet.input.owned_record_ids,'Packet ownership changed');
  assert.deepEqual(meta.selected_case,expectedCase,'Selected case changed');
  assert.deepEqual(verified.packet_input.cases,[expectedCase],'Packet case changed');
  assert.deepEqual(meta.requested_context_record_ids,packet.input.context_only_record_ids,'Requested context changed');
  assert.deepEqual(verified.packet_input.context_record_ids,packet.input.context_only_record_ids,'Packet context changed');
  assert.deepEqual(meta.filtered_reviewed_record_ids,[],'Corrective packets require explicit supersession support');
  assert.equal(meta.reviewed_reuse_provenance,null,'Reviewed reuse requires explicit supersession support');
  assert.equal(verified.packet_input.activity_scope,'OCCURRENCES_AND_ONGOING_ACTIVITY','Activity scope changed');
  assert.deepEqual(verified.packet_input.reference_limitations,reference_limitations,'Reference limitations changed');
  assert.equal(verified.packet_input.semantic_review??null,null,'Semantic review requires explicit coverage support');
}
function assertFilesUnchanged(files) {
  for(const file of files)assert.equal(readFile(file.file).sha256,file.sha256,'Reading input changed: '+file.file);
}
function verifiedPlanVariants(saved,current,approved) {
  if(require('node:util').isDeepStrictEqual(saved,current))return [current];
  assert(Array.isArray(approved)&&approved.length,'Grouping plan changed');
  const successor=require('../../lib/server/combined-event-grouping-plan').approveOversizeSourceComponents(saved,approved);
  assert.deepEqual(successor,current,'Grouping plan changed beyond the exact approved source components');
  return [saved,current];
}
async function audit({config,preparation_file}) {
  config=structuredClone(config);
  const {inputFile,input,loaded,canonical_bytes,files:sourceFiles}=await loadGroupingInputs(config);
  const basisFile=readFile(path.join(config.output_directory,'basis.json'));
  const planFile=readFile(path.join(config.output_directory,'plan.json'));
  assert.deepEqual(loaded.basis,basisFile.value,'Grouping basis changed');
  const planVariants=verifiedPlanVariants(planFile.value,loaded.plan,config.approved_oversize_source_components);
  const requiredIndices=requiredPacketIndices(loaded.plan.packets);
  const reference_limitations=buildCombinedReferenceLimitations({...loaded.basis,canonical_bytes});
  const files=[...sourceFiles,basisFile,planFile];
  assertFilesUnchanged(files);
  const base=path.resolve(ROOT,config.output_directory,'packets'),steps=[],active=new Set();
  const packetReader=createPacketReader(base,config.additional_grouping_packet_directories||[]);
  if(requiredIndices.length!==loaded.plan.packets.length) {
    for(const name of fs.readdirSync(base)) {
      const directory=path.join(base,name),metaPath=path.join(directory,'preparation.json');
      if(!fs.existsSync(metaPath))continue;
      const meta=readFile(metaPath,base).value;
      if(requiredIndices.includes(meta.packet_index))continue;
      assert(loaded.plan.packets[meta.packet_index],'Unknown empty packet index');
      assert(!['reservation.json','transport.json','final.txt','parsed.json','result.json','reviewed-preparation.json']
        .some(filename=>fs.existsSync(path.join(directory,filename))),'Empty packet has recorded model work');
    }
  }
  function visit(filename) {
    const file=packetReader.read(filename),directory=path.dirname(file.file),preparation=file.value;
    assert(!active.has(file.file),'Grouping chain cycle');active.add(file.file);
    const verified=verifyFreeze(directory,{require_current_code:false});
    assert.deepEqual(verified.packet_input.fact_account,loaded.basis.fact_account,'Selected facts changed');
    assert.deepEqual(verified.packet_input.source_account,loaded.basis.source_account,'Source account changed');
    const groupingSources=config.joined_source_config?loaded.basis.source_units
      .map(({index,source_unit_id,text})=>({index,source_unit_id,text})):loaded.basis.source_units;
    assert.deepEqual(verified.packet_input.source_units,groupingSources,'Source units changed');
    const metaFile=packetReader.read(path.join(directory,'preparation.json')),meta=metaFile.value;
    files.push(file,metaFile,packetReader.read(path.join(directory,'frozen.json')));
    const selectedPlan=planVariants.find(plan=>plan.plan_id===meta.plan_id);
    assert(selectedPlan,'Unknown historical grouping plan');
    const packet=selectedPlan.packets[verified.frozen.packet_index];
    assert(packet?.state!=='BLOCKED_UNSPLITTABLE_SOURCE_COMPONENT','Blocked historical packet cannot be replayed');
    assertPlannedPacket({meta,verified,packet,plan_id:selectedPlan.plan_id,reference_limitations});
    if(meta.prior_grouping_provenance) {
      const prior=packetReader.read(meta.prior_grouping_provenance.file);
      assert.equal(prior.sha256,meta.prior_grouping_provenance.sha256,'Prior file changed');
      assert.deepEqual(prior.value,verified.packet_input.prior_grouping_preparation,'Prior input changed');
      visit(prior.file);
    } else assert.equal(verified.packet_input.prior_grouping_preparation,null,'Missing prior provenance');
    assert.equal(verified.frozen.packet_index,requiredIndices[steps.length],'Grouping chain must retain chronological packets');
    const output=recordedOutput(directory,verified),validation=validateCombinedGroupingPacket(output,verified.request);
    const source_review=packetReader.read(path.join(directory,'source-review.json')).value;
    assert.deepEqual(assembleReviewedCombinedGroupingPacket({validation,request:verified.request,
      packet_input:verified.packet_input,source_review}),preparation,'Grouping replay changed');
    const step={...verified,output,validation,source_review,preparation,file:file.file,sha256:file.sha256};
    steps.push(step);active.delete(file.file);return step;
  }
  const final=visit(preparation_file);
  packetReader.assertUsed();
  const outcomes=steps.flatMap(step=>step.validation.decision_bindings.map(binding=>{
    const decision=step.output.decisions.find(row=>row.record_id===binding.record_id);
    const review=step.source_review.decisions.find(row=>row.decision_id===binding.decision_id);
    return {record_ref:step.request.records.find(row=>row.record_ref.record_id===binding.record_id).record_ref,
      disposition:decision.disposition,owner_record_id:decision.owner_record_id,decision_id:binding.decision_id,
      request_id:step.request.request_id,review_state:review.state,review_id:step.source_review.review_id,
      reason:review.rationale,context_anchor_record_ids:[],withheld_reason:null};
  }));
  for(const step of steps)for(const edge of step.validation.context_edge_bindings) {
    const outcome=outcomes.find(row=>row.record_ref.record_id===edge.context_record_id);
    const withheld=step.preparation.withheld_context_edges.find(row=>row.edge_id===edge.edge_id);
    if(!outcome)continue;
    if(withheld)outcome.withheld_reason=[outcome.withheld_reason,withheld.reason].filter(Boolean).join('; ');
    else if(!outcome.context_anchor_record_ids.includes(edge.event_anchor_record_id))
      outcome.context_anchor_record_ids.push(edge.event_anchor_record_id);
  }
  let preparation=final.preparation,selectedOutcomes=outcomes,amendment=null,amendmentInput=null;
  let contextRemoval=null,contextRemovalInput=null;
  assert(!(config.ownership_review_file&&config.context_removal_review_file),'Amendments require separate pinned parents');
  if(config.context_removal_review_file) {
    assert.equal(steps.length,requiredIndices.length,'Finish original grouping before context removal');
    const reviewFile=readFile(config.context_removal_review_file);files.push(reviewFile);
    contextRemovalInput={review:reviewFile.value,prior_preparation_sha256:final.sha256,prior_outcomes:outcomes};
    contextRemoval=applyReviewedGroupingContextRemoval({...contextRemovalInput,
      fact_account:loaded.basis.fact_account,source_account:loaded.basis.source_account,prior_preparation:final.preparation});
    preparation=contextRemoval.preparation;selectedOutcomes=contextRemoval.outcomes;
  }
  if(config.ownership_review_file) {
    assert.equal(steps.length,requiredIndices.length,'Finish original grouping before ownership repair');
    const reviewFile=readFile(config.ownership_review_file);files.push(reviewFile);
    amendmentInput={review:reviewFile.value,prior_preparation_sha256:final.sha256,prior_outcomes:outcomes};
    amendment=applyReviewedGroupingOwnershipAmendment({...amendmentInput,
      fact_account:loaded.basis.fact_account,source_account:loaded.basis.source_account,
      source_units:input.source_units,canonical_bytes,prior_preparation:final.preparation,reference_limitations});
    preparation=amendment.preparation;selectedOutcomes=amendment.outcomes;
  }
  let selectedPacketInput=final.packet_input,bidBindingCorrection=null;
  if(config.bid_binding_correction_review_file){
    const reviewFile=readFile(config.bid_binding_correction_review_file);files.push(reviewFile);
    bidBindingCorrection=require('../../lib/server/reviewed-bid-binding-correction').applyReviewedBidBindingCorrection({
      snapshot:loaded.basis.snapshot,fact_account:loaded.basis.fact_account,source_account:loaded.basis.source_account,
      preparation,outcomes:selectedOutcomes,steps,canonical_bytes,review:reviewFile.value});
    preparation=bidBindingCorrection.preparation;selectedOutcomes=bidBindingCorrection.outcomes;
    selectedPacketInput={...final.packet_input,fact_account:bidBindingCorrection.fact_account,source_account:bidBindingCorrection.source_account,
      reference_limitations:buildCombinedReferenceLimitations({snapshot:loaded.basis.snapshot,fact_account:bidBindingCorrection.fact_account,
        source_units:input.source_units,canonical_bytes}),reviewed_bid_binding_correction:bidBindingCorrection.receipt};
  }
/* RETAINED_CONTEXT_HOOK_4_BEGIN */  let retainedContext=null;
  if(config.retained_context_review_file){
    assert.equal(steps.length,requiredIndices.length,'Finish grouping before context outcome correction');
    assert(!amendment&&!contextRemoval&&!bidBindingCorrection,'Context outcome correction requires original facts and membership');
    const reviewFile=readFile(config.retained_context_review_file);files.push(reviewFile);
    const proofSteps=steps.map(step=>{
      const receiptPath=path.join(path.dirname(step.file),'conversion-receipt.json');
      if(!fs.existsSync(receiptPath))return step;
      const receiptFile=readFile(receiptPath);files.push(receiptFile);
      return {...step,conversion_receipt:receiptFile.value};
    });
    retainedContext=require('../../lib/server/combined-grouping-retained-context-outcomes').applyRetainedContextOutcomes({
      fact_account:selectedPacketInput.fact_account,preparation,outcomes:selectedOutcomes,steps:proofSteps,review:reviewFile.value});
    selectedOutcomes=retainedContext.outcomes;
  }
/* RETAINED_CONTEXT_HOOK_4_END */  const classified=classifyRecordDispositions({selected_records:selectedPacketInput.fact_account.records,
    planned_record_ids:loaded.plan.packets.flatMap(packet=>packet.input.owned_record_ids),
    events:preparation.event_account.events,outcomes:selectedOutcomes});
  const coverage={schema:'existing-deal-grouping-coverage/1',...classified,
    fact_account_id:selectedPacketInput.fact_account.account_id,source_account_id:selectedPacketInput.fact_account.source_account_id,
    plan_id:loaded.plan.plan_id,preparation_id:preparation.preparation_id,
    event_account_id:preparation.event_account.event_account_id,
    ...(amendment?{ownership_amendment:amendment.receipt}:{}),
    ...(contextRemoval?{context_removal:contextRemoval.receipt}:{}),
    ...(bidBindingCorrection?{reviewed_bid_binding_correction:bidBindingCorrection.receipt}:{}),
/* RETAINED_CONTEXT_HOOK_5_BEGIN */    ...(retainedContext?{retained_context_outcomes:retainedContext.receipt}:{}),
/* RETAINED_CONTEXT_HOOK_5_END */    packet_steps:steps.map(step=>({file:path.relative(ROOT,step.file),sha256:step.sha256,
      packet_index:step.frozen.packet_index,preparation_id:step.preparation.preparation_id,source_review_id:step.source_review.review_id})),
    recorded_output_and_source_review_replay:'PASS',human_review:'NOT_REVIEWED',fact_acceptance:false,provider_calls:0};
  assertFilesUnchanged(files);
  return {coverage,final,preparation,amendmentInput,contextRemovalInput,bidBindingCorrection,selectedPacketInput,outcomes:selectedOutcomes,input,loaded,config,canonical_bytes,files,steps,input_sha256:inputFile.sha256};
}
async function prepare({config,preparation_file,limits={whole_account_budget:'LAWYER_READING_2400_15000_V1'}}) {
  limits=structuredClone(limits);
  if(config.owned_proposal_card_policy)limits.owned_proposal_card_policy=config.owned_proposal_card_policy;
  const execution_hashes=executionHashes(config);
  const audited=await audit({config,preparation_file});
  const {coverage,final,preparation,amendmentInput,contextRemovalInput,bidBindingCorrection,selectedPacketInput,input,loaded,canonical_bytes,files,steps,input_sha256}=audited;
  config=audited.config;
  requireComplete(coverage,loaded.plan.packets);
  const prepared=bidBindingCorrection?{batches:require('../../lib/server/combined-reading-batches').prepareCombinedReadingBatches({
    fact_account:selectedPacketInput.fact_account,source_account:selectedPacketInput.source_account,event_account:preparation.event_account,
    canonical_bytes,source_units:input.source_units,reference_limitations:selectedPacketInput.reference_limitations,
    semantic_review:selectedPacketInput.semantic_review||null,source_context_groups:loaded.basis.source_outline.events
      .map(event=>({id:event.id,source_indices:event.source_units}))},limits)}:prepareFromInput({...final,reviewed_preparation:final.preparation,ownership_amendment:amendmentInput,
    context_removal:contextRemovalInput,
    canonical_bytes,
    source_units:input.source_units,source_context_groups:loaded.basis.source_outline.events
      .map(event=>({id:event.id,source_indices:event.source_units}))},limits);
  assert.equal(prepared.batches.blocked.length,0,'Reading batch is blocked');
  const eventIds=prepared.batches.requests.flatMap(request=>request.event_ids);
  assert.equal(new Set(eventIds).size,eventIds.length,'Duplicate reading event');
  assert.deepEqual([...eventIds].sort(),preparation.event_account.events.map(event=>event.event_id).sort(),
    'Reading event coverage changed');
  const reread=await loadGroupingInputs(config);
  assert.deepEqual(reread.loaded,loaded,'Selected reading inputs changed during preparation');
  assert.deepEqual(reread.canonical_bytes,canonical_bytes,'Canonical sources changed during preparation');
  assertFilesUnchanged(files);
  for(const step of steps) {
    const verified=verifyFreeze(path.dirname(step.file),{require_current_code:false});
    assert.deepEqual(verified.packet_input,step.packet_input,'Packet inputs changed during preparation');
    assert.deepEqual(recordedOutput(path.dirname(step.file),verified),step.output,'Recorded output changed during preparation');
    assert.deepEqual(readFile(path.join(path.dirname(step.file),'source-review.json')).value,
      step.source_review,'Source review changed during preparation');
  }
  assert.equal(hash(loadLocalSourceBundle({directory:config.product_directory}).readCanonicalBytes()),
    loaded.basis.fact_account.source_binding.canonical_sha256,'Canonical source changed during preparation');
  assert.deepEqual(executionHashes(config),execution_hashes,'Reading preparation code changed');
  const inputFiles=new Map(files.map(file=>[file.file,file.sha256]));
  for(const step of steps) {
    const directory=path.dirname(step.file);
    for(const file of require('./run-grouping-evidence-correction.cjs').selectedCorrectionFiles(directory))
      inputFiles.set(file,hash(fs.readFileSync(file)));
    for(const file of require('./run-contact-owner-evidence-correction.cjs').selectedCorrectionFiles(directory))
      inputFiles.set(file,hash(fs.readFileSync(file)));
    for(const file of require('./defer-grouping-evidence-hold.cjs').selectedDeferralFiles(directory))
      inputFiles.set(file,hash(fs.readFileSync(file)));
    for(const file of require('./defer-grouping-no-options-context.cjs').selectedFiles(directory))
      inputFiles.set(file,hash(fs.readFileSync(file)));
    for(const name of [...Object.keys(step.frozen.file_hashes),'source-review.json','reservation.json',
      'transport.json','final.txt','parsed.json','decoded-output.json','converted-output.json',
      'conversion-receipt.json','converted-validation.json']) {
      const file=path.join(directory,name);
      if(!fs.existsSync(file))continue;
      assert.equal(fs.realpathSync(file),file,'Symbolic replay file');
      inputFiles.set(file,hash(fs.readFileSync(file)));
    }
  }
  const body={schema:'reviewed-grouping-reading-basis/1',preparation_file:path.relative(ROOT,final.file),
    existing_deal_inputs:{config,input_sha256,execution_hashes},
    preparation_sha256:final.sha256,grouping_request_id:final.request.request_id,
    grouping_preparation_id:preparation.preparation_id,event_account_id:coverage.event_account_id,
    fact_account_id:coverage.fact_account_id,source_account_id:coverage.source_account_id,
    batch_plan_id:prepared.batches.batch_plan_id,coverage_audit_id:contentId('existing-deal-grouping-coverage',coverage),
    limits,human_review:'NOT_REVIEWED',fact_acceptance:false};
  return {state:'PREPARED_NO_CALL',binding:{...body,binding_id:contentId('reviewed-grouping-reading-basis',body)},
    requests:prepared.batches.requests,coverage,preparation,packet_input:selectedPacketInput,
    input_files:Object.fromEntries([...inputFiles].map(([file,sha256])=>[path.relative(ROOT,file),sha256])),provider_calls:0};
}
module.exports={audit,prepare,requireComplete,requiredPacketIndices,assertPlannedPacket,assertFilesUnchanged,verifiedPlanVariants,loadGroupingInputs,createPacketReader};
/* RETAINED_CONTEXT_HOOK_6_BEGIN */module.exports.executionHashes=executionHashes;
/* RETAINED_CONTEXT_HOOK_6_END */if(require.main===module) {
  const [action,configFile,preparation_file,...extra]=process.argv.slice(2);
  assert(['audit','prepare'].includes(action)&&configFile&&preparation_file&&!extra.length,
    'Use audit|prepare GROUPING_CONFIG PREPARATION');
  (action==='audit'?audit:prepare)({config:readFile(configFile).value,preparation_file}).then(result=>{
    const {records,...coverage}=result.coverage;
    console.log(JSON.stringify({coverage,...(result.binding?{binding:result.binding,
      requests:result.requests.map(row=>({request_id:row.request_id,events:row.event_ids.length}))}:{}),provider_calls:0}));
  }).catch(error=>{console.error(error.stack);process.exitCode=1;});
}
