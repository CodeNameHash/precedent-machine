'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),{createHash}=require('node:crypto');
const {contentId}=require('../../lib/storylines/phase0-analysis');
const {createCompletedModelRunRecord}=require('../../lib/storylines/phase1a-analysis');
const {createFilePhase1AStore}=require('../../lib/storylines/phase1a-store');
const {parseCodexJsonLines}=require('../../lib/storylines/codex-cli-model-provider');
const {encodeCombinedModelReferences}=require('../../lib/server/combined-model-reference-codec');
const {expandGroupingResolutionRecordHandles}=require('../../lib/server/combined-event-grouping-generation');
const {convertRecordedGroupingPacket}=require('../../lib/server/combined-event-grouping-packet');
const {appendRecordedReferenceCorrections}=require('../../lib/storylines/recorded-reference-correction');
const {createAutomatedDraftRevisionSelections}=require('../../lib/storylines/automated-source-correction');
const {saveExclusive}=require('./run-metsera-output-pilot.cjs');
const ROOT=path.resolve(__dirname,'../..');
const OUTPUT=path.join(ROOT,'.extract-runs/secureworks-prior-bid-corrections-20261018-v2');
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const read=file=>JSON.parse(fs.readFileSync(file));
function recordedPacket(directory,current,facts){
  const bytes=name=>fs.readFileSync(path.join(directory,name)),json=name=>JSON.parse(bytes(name));
  const frozen=json('frozen.json'),reservation=json('reservation.json'),transport=json('transport.json');
  const names=frozen.file_hashes||Object.fromEntries([
    ['request.json','request_sha256'],['model-request.json','model_request_sha256'],['reference-binding.json','reference_binding_sha256'],
    ['basis.json','basis_sha256'],['reference-limitations.json','limitations_sha256'],['expected-cases.json','evaluation_sha256']
  ].map(([name,key])=>[name,frozen[key]]));
  for(const [name,digest]of Object.entries(names))assert.equal(hash(bytes(name)),digest);
  assert.equal(reservation.frozen_sha256,hash(bytes('frozen.json')));assert.equal(transport.exitCode,0);
  const parsed=parseCodexJsonLines(transport.stdout,{nativeFinalState:'PRESENT',nativeFinalResponse:bytes('final.txt').toString(),nativeFinalRequired:true});
  assert.deepEqual(parsed,json('parsed.json'));
  const request=json('request.json'),encoding=encodeCombinedModelReferences(request);
  assert.equal(request.fact_account_id,facts.account_id);
  assert.deepEqual(encoding.reference_binding,json('reference-binding.json'));
  const converted=request.schema==='combined-event-grouping-request/3'
    ?convertRecordedGroupingPacket(parsed.output,{request,...encoding})
    :expandGroupingResolutionRecordHandles(parsed.output,{request,...encoding});
  const model=createCompletedModelRunRecord({analysis_run_id:current.analysis_run_id,purpose:'recorded-source-grouping-reference-proposal',
    request:json('model-request.json'),response:{provider:'codex-cli',model:frozen.settings.model,
      parameters:{reasoning_effort:frozen.settings.reasoning,recorded_import:true,actual_model:null,actual_model_basis:'NOT_REPORTED_BY_CLI',
        original_request_sha256:hash(bytes('model-request.json')),original_final_sha256:hash(bytes('final.txt')),original_raw_output:true},
      output:parsed.output,usage:parsed.usage,diagnostics:parsed.diagnostics},
    prompt_template_digest:contentId('recorded-grouping-prompt',request.instructions),extraction_profile_version:current.extraction_profile.version,
    source_unit_digest:contentId('recorded-grouping-source',request.source_units),started_at_ms:Date.parse(reservation.started_at),
    completed_at_ms:Date.parse(reservation.started_at)+transport.elapsed_ms});
  return {request,encoding,converted,parsed,model,directory};
}
function prepare(){
  const basis=read(path.join(ROOT,'.extract-runs/secureworks-grouping-20261017/basis.json'));
  const current=basis.snapshot,facts=basis.fact_account;
  const store=createFilePhase1AStore({directory:path.join(ROOT,'.extract-runs/combined-product-secureworks-20261017/analysis'),readOnly:true});
  assert.equal(store.getRun(current.analysis_run_id).analysis_snapshot_id,current.analysis_snapshot_id);
  const base=store.getSnapshot(current.automated_source_corrections[0].base_analysis_snapshot_id);
  const packets=[recordedPacket(path.join(ROOT,'.extract-runs/secureworks-grouping-20261017/packets/combined-event-grouping-request:29ad818fc86dc88837a5a9bf765348f22ec6897c2d4ddaf773a5794989b60871'),current,facts),
    recordedPacket(path.join(ROOT,'.extract-runs/secureworks-prior-bid-resolution-20261018'),current,facts)];
  const rationales={
    a37334f8:'Sources 81 and 83 identify the October 11 differential offer and October 14 revised offer. Preserve the mixed price direction and all other fields.',
    '0d07e611':'Sources 83, 85, 86, 89 and 90 establish the October 14 $8.25 offer, intervening Board direction and October 16 $8.35 offer. Link the prior proposal only; retain the unknown target name and payment form.',
    '9336821c':'Sources 90, 101 and 103 identify the October 16 $8.35 offer and October 18 $8.50 offer, reported at the October 19 Board meeting. Preserve offer and report timing separately. Do not infer unchanged terms.'
  };
  const reviews=[],proposals=[];
  for(const packet of packets)for(const resolution of packet.converted.output.reference_resolutions){
    const key=Object.keys(rationales).find(prefix=>resolution.unresolved_reference_id.startsWith('unresolved-reference:'+prefix));
    if(!key)continue;
    assert.equal(resolution.state,'PROPOSED_TARGETS');
    const resolution_id=contentId('combined-proposed-reference-resolution',{request_id:packet.request.request_id,row:resolution});
    const review={resolution_id,unresolved_reference_id:resolution.unresolved_reference_id,state:'SUPPORTED_PROPOSAL_NOT_SELECTED',
      evidence:resolution.evidence,reference_list_complete:true,selected_value_unchanged:true,rationale:rationales[key]};
    reviews.push(review);
    proposals.push({recorded_model_run:packet.model,provenance:{schema:'recorded-grouping-reference-correction-proof/2',request:packet.request,
      reference_binding:packet.encoding.reference_binding,raw_output:packet.parsed.output,resolution_id,source_review:review,
      source_review_artifact_sha256:hash(JSON.stringify(review)),parent_fact_account_id:facts.account_id,
      parent_analysis_snapshot_id:current.analysis_snapshot_id,human_review:'NOT_REVIEWED',fact_acceptance:false}});
  }
  assert.equal(proposals.length,3);
  const priorRuns=store.listModelRuns(current.analysis_run_id).filter(row=>current.model_runs.some(saved=>saved.model_run_id===row.model_run_id));
  const result=appendRecordedReferenceCorrections({base_snapshot:base,current_snapshot:current,fact_account:facts,recorded_model_runs:priorRuns,proposals});
  const selections=createAutomatedDraftRevisionSelections({base_snapshot:base,current_snapshot:result.snapshot,
    selections:result.snapshot.revisions.filter(row=>row.automated_source_correction_id&&!result.snapshot.revisions.some(child=>child.prior_revision_id===row.revision_id))
      .map(row=>({candidate_id:row.candidate_id,prior_revision_id:row.prior_revision_id,selected_revision_id:row.revision_id,automated_source_correction_id:row.automated_source_correction_id}))});
  return {...result,proposed_selections:selections,source_reviews:reviews,starting_snapshot_id:current.analysis_snapshot_id,
    conversions:packets.map(packet=>({directory:path.relative(ROOT,packet.directory),receipt:packet.converted.receipt||null,validation:packet.converted.validation})),
    selected:false,selected_preview_unchanged:true};
}
function save(result){
  fs.mkdirSync(OUTPUT,{mode:0o700});
  const files={'proposed-snapshot.json':result.snapshot,'recorded-model-runs.json':result.recorded_model_runs,
    'proposed-selections.json':result.proposed_selections,'source-reviews.json':result.source_reviews,'conversions.json':result.conversions};
  for(const [name,value]of Object.entries(files))saveExclusive(path.join(OUTPUT,name),value);
  const receipt={state:result.state,starting_snapshot_id:result.starting_snapshot_id,snapshot_id:result.snapshot.analysis_snapshot_id,
    correction_ids:result.corrections.map(row=>row.automated_source_correction_id),provider_calls:0,selected:false,fact_acceptance:false,
    files:Object.keys(files).map(name=>({name,sha256:hash(fs.readFileSync(path.join(OUTPUT,name)))}))};
  saveExclusive(path.join(OUTPUT,'preparation.json'),receipt);return receipt;
}
module.exports={prepare,save,OUTPUT};
if(require.main===module){try{const result=prepare();console.log(JSON.stringify(process.argv[2]==='--save'?save(result):
  {snapshot_id:result.snapshot.analysis_snapshot_id,corrections:result.corrections.length,selections:result.proposed_selections.length,state:result.state}));
}catch(error){console.error(error.stack);process.exitCode=1;}}
