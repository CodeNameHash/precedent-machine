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
const ROOT=path.resolve(__dirname,'../..'),LOCAL=path.join(ROOT,'.extract-runs');
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const executionFiles=[__filename,require.resolve('./run-existing-deal-reading.cjs'),
  require.resolve('./prepare-existing-deal-grouping.cjs'),require.resolve('./prepare-reviewed-grouping-reading.cjs'),
  require.resolve('./run-reviewed-grouping-reading.cjs'),
  require.resolve('../../lib/server/combined-grouping-ownership-amendment')];
const executionHashes=()=>Object.fromEntries(executionFiles.map(file=>[path.relative(ROOT,file),hash(fs.readFileSync(file))]));
function readFile(filename,base=LOCAL) {
  const file=path.resolve(ROOT,filename);
  assert(file.startsWith(path.resolve(base)+path.sep),'Reading input outside selected directory');
  assert.equal(fs.realpathSync(file),file,'Reading input cannot be a symbolic link');
  const stat=fs.lstatSync(file);
  assert(stat.isFile()&&stat.size<=128*1024*1024,'Reading input must be a bounded regular file');
  const bytes=fs.readFileSync(file);
  return {file,value:JSON.parse(bytes),sha256:hash(bytes)};
}
function requireComplete(coverage,packetCount) {
  assert.equal(coverage.disposition_coverage,'COMPLETE','Grouping has pending records');
  assert.equal(coverage.counts.PENDING,0,'Grouping has pending records');
  assert.deepEqual(coverage.packet_steps.map(row=>row.packet_index),
    Array.from({length:packetCount},(_,i)=>i),'Grouping packet coverage incomplete');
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
async function audit({config,preparation_file}) {
  config=structuredClone(config);
  const inputFile=readFile(config.input_file),input=inputFile.value;
  const loaded=await prepareExistingDealGrouping({productDirectory:config.product_directory,input,
    outlineDirectory:config.outline_directory,savedReadScope:config.saved_read_scope||null,selectedAudit:config.selected_audit||null});
  const basisFile=readFile(path.join(config.output_directory,'basis.json'));
  const planFile=readFile(path.join(config.output_directory,'plan.json'));
  assert.deepEqual(loaded.basis,basisFile.value,'Grouping basis changed');
  assert.deepEqual(loaded.plan,planFile.value,'Grouping plan changed');
  const canonical_bytes=loadLocalSourceBundle({directory:config.product_directory}).readCanonicalBytes();
  const reference_limitations=buildCombinedReferenceLimitations({...loaded.basis,canonical_bytes});
  const files=[inputFile,basisFile,planFile];
  assertFilesUnchanged(files);
  const base=path.resolve(ROOT,config.output_directory,'packets'),steps=[],active=new Set();
  function visit(filename) {
    const file=readFile(filename,base),directory=path.dirname(file.file),preparation=file.value;
    assert(!active.has(file.file),'Grouping chain cycle');active.add(file.file);
    const verified=verifyFreeze(directory,{require_current_code:false});
    assert.deepEqual(verified.packet_input.fact_account,loaded.basis.fact_account,'Selected facts changed');
    assert.deepEqual(verified.packet_input.source_account,loaded.basis.source_account,'Source account changed');
    assert.deepEqual(verified.packet_input.source_units,loaded.basis.source_units,'Source units changed');
    const metaFile=readFile(path.join(directory,'preparation.json'),base),meta=metaFile.value;
    files.push(file,metaFile,readFile(path.join(directory,'frozen.json'),base));
    const packet=loaded.plan.packets[verified.frozen.packet_index];
    assertPlannedPacket({meta,verified,packet,plan_id:loaded.plan.plan_id,reference_limitations});
    if(meta.prior_grouping_provenance) {
      const prior=readFile(meta.prior_grouping_provenance.file,base);
      assert.equal(prior.sha256,meta.prior_grouping_provenance.sha256,'Prior file changed');
      assert.deepEqual(prior.value,verified.packet_input.prior_grouping_preparation,'Prior input changed');
      visit(prior.file);
    } else assert.equal(verified.packet_input.prior_grouping_preparation,null,'Missing prior provenance');
    assert.equal(verified.frozen.packet_index,steps.length,'Grouping chain must retain chronological packets');
    const output=recordedOutput(directory,verified),validation=validateCombinedGroupingPacket(output,verified.request);
    const source_review=readFile(path.join(directory,'source-review.json'),base).value;
    assert.deepEqual(assembleReviewedCombinedGroupingPacket({validation,request:verified.request,
      packet_input:verified.packet_input,source_review}),preparation,'Grouping replay changed');
    const step={...verified,output,validation,source_review,preparation,file:file.file,sha256:file.sha256};
    steps.push(step);active.delete(file.file);return step;
  }
  const final=visit(preparation_file),outcomes=steps.flatMap(step=>step.validation.decision_bindings.map(binding=>{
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
  if(config.ownership_review_file) {
    assert.equal(steps.length,loaded.plan.packets.length,'Finish original grouping before ownership repair');
    const reviewFile=readFile(config.ownership_review_file);files.push(reviewFile);
    amendmentInput={review:reviewFile.value,prior_preparation_sha256:final.sha256,prior_outcomes:outcomes};
    amendment=applyReviewedGroupingOwnershipAmendment({...amendmentInput,
      fact_account:loaded.basis.fact_account,source_account:loaded.basis.source_account,
      source_units:input.source_units,canonical_bytes,prior_preparation:final.preparation,reference_limitations});
    preparation=amendment.preparation;selectedOutcomes=amendment.outcomes;
  }
  const classified=classifyRecordDispositions({selected_records:loaded.basis.fact_account.records,
    planned_record_ids:loaded.plan.packets.flatMap(packet=>packet.input.owned_record_ids),
    events:preparation.event_account.events,outcomes:selectedOutcomes});
  const coverage={schema:'existing-deal-grouping-coverage/1',...classified,
    fact_account_id:loaded.basis.fact_account.account_id,source_account_id:loaded.basis.fact_account.source_account_id,
    plan_id:loaded.plan.plan_id,preparation_id:preparation.preparation_id,
    event_account_id:preparation.event_account.event_account_id,
    ...(amendment?{ownership_amendment:amendment.receipt}:{}),
    packet_steps:steps.map(step=>({file:path.relative(ROOT,step.file),sha256:step.sha256,
      packet_index:step.frozen.packet_index,preparation_id:step.preparation.preparation_id,source_review_id:step.source_review.review_id})),
    recorded_output_and_source_review_replay:'PASS',human_review:'NOT_REVIEWED',fact_acceptance:false,provider_calls:0};
  assertFilesUnchanged(files);
  return {coverage,final,preparation,amendmentInput,outcomes:selectedOutcomes,input,loaded,config,canonical_bytes,files,steps,input_sha256:inputFile.sha256};
}
async function prepare({config,preparation_file,limits={whole_account_budget:'LAWYER_READING_2400_15000_V1'}}) {
  limits=structuredClone(limits);
  const execution_hashes=executionHashes();
  const audited=await audit({config,preparation_file});
  const {coverage,final,preparation,amendmentInput,input,loaded,canonical_bytes,files,steps,input_sha256}=audited;
  config=audited.config;
  requireComplete(coverage,loaded.plan.packets.length);
  const prepared=prepareFromInput({...final,reviewed_preparation:final.preparation,ownership_amendment:amendmentInput,
    canonical_bytes,
    source_units:input.source_units,source_context_groups:loaded.basis.source_outline.events
      .map(event=>({id:event.id,source_indices:event.source_units}))},limits);
  assert.equal(prepared.batches.blocked.length,0,'Reading batch is blocked');
  const eventIds=prepared.batches.requests.flatMap(request=>request.event_ids);
  assert.equal(new Set(eventIds).size,eventIds.length,'Duplicate reading event');
  assert.deepEqual([...eventIds].sort(),preparation.event_account.events.map(event=>event.event_id).sort(),
    'Reading event coverage changed');
  const reread=await prepareExistingDealGrouping({productDirectory:config.product_directory,
    input:readFile(config.input_file).value,outlineDirectory:config.outline_directory,
    savedReadScope:config.saved_read_scope||null,selectedAudit:config.selected_audit||null});
  assert.deepEqual(reread,loaded,'Selected reading inputs changed during preparation');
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
  assert.deepEqual(executionHashes(),execution_hashes,'Reading preparation code changed');
  const inputFiles=new Map(files.map(file=>[file.file,file.sha256]));
  for(const step of steps) {
    const directory=path.dirname(step.file);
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
    requests:prepared.batches.requests,coverage,preparation,packet_input:final.packet_input,
    input_files:Object.fromEntries([...inputFiles].map(([file,sha256])=>[path.relative(ROOT,file),sha256])),provider_calls:0};
}
module.exports={audit,prepare,requireComplete,assertPlannedPacket,assertFilesUnchanged};
if(require.main===module) {
  const [action,configFile,preparation_file,...extra]=process.argv.slice(2);
  assert(['audit','prepare'].includes(action)&&configFile&&preparation_file&&!extra.length,
    'Use audit|prepare GROUPING_CONFIG PREPARATION');
  (action==='audit'?audit:prepare)({config:readFile(configFile).value,preparation_file}).then(result=>{
    const {records,...coverage}=result.coverage;
    console.log(JSON.stringify({coverage,...(result.binding?{binding:result.binding,
      requests:result.requests.map(row=>({request_id:row.request_id,events:row.event_ids.length}))}:{}),provider_calls:0}));
  }).catch(error=>{console.error(error.stack);process.exitCode=1;});
}
