'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const {verifyRetainedInputs}=require('./run-selected-ownership-reading.cjs');
const {saveExclusive}=require('./run-metsera-output-pilot.cjs');
const {loadLocalSourceBundle}=require('../../lib/storylines/local-source-bundle');
const {createCombinedGeneratedReading}=require('../../lib/server/combined-generated-reading-adapter');
const {buildCombinedReferenceLimitations}=require('../../lib/server/combined-reference-limitations');
const read=file=>JSON.parse(fs.readFileSync(file));
const sha=file=>crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
function assemble(config){
  const {execution_directory,execution_hash,grouping_basis_file,reading_preparation_file,ownership_replay_file,product_directory,destination}=config;
  const root=path.resolve(__dirname,'../../.extract-runs')+path.sep;
  for(const value of [execution_directory,grouping_basis_file,reading_preparation_file,ownership_replay_file,product_directory,destination]){
    assert(path.resolve(value).startsWith(root));
  }
  assert(!fs.existsSync(destination));
  verifyRetainedInputs(execution_directory,execution_hash);
  const hashes={};
  const boundRead=file=>{
    const bytes=require('node:fs').readFileSync(file);
    hashes[path.resolve(file)]=crypto.createHash('sha256').update(bytes).digest('hex');
    return JSON.parse(bytes);
  };
  const basis=boundRead(grouping_basis_file),preparation=boundRead(reading_preparation_file),replay=boundRead(ownership_replay_file);
  const source=loadLocalSourceBundle({directory:product_directory});
  const generations=preparation.batches.requests.map((expected,index)=>{
    const directory=path.join(execution_directory,'batch-'+String(index).padStart(2,'0'));
    const requestFile=path.join(directory,'request.json'),resultFile=path.join(directory,'generation.result.json'),reviewFile=path.join(directory,'source-review.json');
    const request=boundRead(requestFile),review=boundRead(reviewFile),result=boundRead(resultFile);
    assert.deepEqual(request,expected);
    assert.equal(review.request_id,request.request_id);assert.equal(review.state,'REVIEWED');
    assert.equal(review.result_sha256,hashes[path.resolve(resultFile)]);
    assert.deepEqual([...review.reviewed_event_ids].sort(),[...request.event_ids].sort());
    assert.equal(review.acceptance,false);
    return {request,output:result.output};
  });
  const ids=new Set(preparation.event_account.events.flatMap(event=>event.members.map(row=>row.record_ref.record_id)));
  const meeting_anchors=structuredClone(replay.meeting_anchors);
  meeting_anchors.anchors=meeting_anchors.anchors.filter(row=>ids.has(row.child_candidate_id)&&ids.has(row.meeting_candidate_id));
  const reference_limitations=buildCombinedReferenceLimitations({snapshot:basis.snapshot,fact_account:preparation.fact_account,
    source_units:source.bundle.source_units.map((unit,index)=>({...unit,index})),canonical_bytes:source.readCanonicalBytes()});
  const reading=createCombinedGeneratedReading({source_account:basis.source_account,fact_account:preparation.fact_account,
    event_account:preparation.event_account,generations,meeting_anchors,reference_limitations,
    selected_bid_reference_policy:preparation.selected_bid_reference_policy,source_origin_snapshot:basis.snapshot});
  assert.equal(reading.draft.events.length,preparation.batches.coverage.prepared_event_count);
  for(const [file,hash]of Object.entries(hashes))assert.equal(sha(file),hash);
  verifyRetainedInputs(execution_directory,execution_hash);
  fs.mkdirSync(destination,{mode:0o700});
  saveExclusive(path.join(destination,'reading.json'),reading);
  saveExclusive(path.join(destination,'basis.json'),{source_account:basis.source_account,fact_account:preparation.fact_account,
    event_account:reading.event_account,source_index:reading.source_index,layout:reading.layout,
    source_origin_snapshot:basis.snapshot,reference_limitations,meeting_anchors,original_generations:generations,
    generation_lineage:reading.generation_lineage,held_events:preparation.held_events,coverage:preparation.coverage});
  const receipt={schema:'selected-ownership-reading-assembly/1',input_hashes:hashes,execution_hash,
    reading_sha256:sha(path.join(destination,'reading.json')),basis_sha256:sha(path.join(destination,'basis.json')),
    revision:reading.revision,generated_event_count:reading.draft.events.length,held_event_count:preparation.held_events.length,
    source_reviews:'RECORDED_MACHINE_REVIEWS',fact_acceptance:false,provider_calls:0,publication:false};
  saveExclusive(path.join(destination,'receipt.json'),receipt);
  return {directory:destination,revision:reading.revision,events:reading.draft.events.length,held_events:preparation.held_events.length};
}
module.exports={assemble};
if(require.main===module){try{console.log(JSON.stringify(assemble(read(process.argv[2]))));}catch(error){console.error(error.stack);process.exitCode=1;}}
