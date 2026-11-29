'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const {verifyRetainedInputs:verify}=require('./run-selected-ownership-reading.cjs');
const {prepareDraftCorrectionSource}=require('./prepare-draft-correction-source.cjs');
const {createDraftCorrectionContext}=require('../../lib/server/draft-correction-selection');
const {createCombinedGeneratedReading}=require('../../lib/server/combined-generated-reading-adapter');
const {saveExclusive}=require('./run-metsera-output-pilot.cjs');
const read=file=>JSON.parse(fs.readFileSync(file)),hash=file=>crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
async function assemble(config){
  const root=path.resolve(__dirname,'../../.extract-runs')+path.sep;
  assert(path.resolve(config.destination).startsWith(root)&&!fs.existsSync(config.destination));
  verify(config.execution_directory,config.execution_hash);verify(config.original_execution_directory,config.original_execution_hash);
  const files=[config.preparation_file,config.original_basis_file,...['config.json','selections.json','application.json','input-hashes.json']
    .map(name=>path.join(config.selection_directory,name))];
  const input_hashes=Object.fromEntries(files.map(file=>[file,hash(file)]));
  const preparation=read(config.preparation_file),oldBasis=read(config.original_basis_file),savedConfig=read(path.join(config.selection_directory,'config.json'));
  const selections=read(path.join(config.selection_directory,'selections.json'));
  const originalHashes=read(path.join(config.selection_directory,'input-hashes.json'));
  for(const [file,digest]of Object.entries(originalHashes))assert.equal(hash(file),digest);
  const selected=await prepareDraftCorrectionSource({product_directory:savedConfig.product_directory,selected_audit:savedConfig.selected_audit,
    selections,source_review_ids:selections.map(row=>row.source_review_id)});
  assert.deepEqual(selected.application,read(path.join(config.selection_directory,'application.json')));
  assert.deepEqual(preparation.fact_account,selected.application.fact_account);assert.deepEqual(preparation.source_account,selected.application.source_account);
  const context=createDraftCorrectionContext({base_input:selected.base_input,selections,source_review_ids:selections.map(row=>row.source_review_id)});
  const generations=oldBasis.original_generations.map((generation,index)=>{
    const dir=path.join(config.original_execution_directory,'batch-'+String(index).padStart(2,'0'));
    assert.deepEqual(generation.request,read(path.join(dir,'request.json')));
    assert.deepEqual(generation.output,read(path.join(dir,'generation.result.json')).output);
    const reviewFile=path.join(dir,'source-review.json'),review=read(reviewFile);input_hashes[reviewFile]=hash(reviewFile);
    assert.equal(review.state,'REVIEWED');assert.equal(review.acceptance,false);
    assert.equal(review.result_sha256,hash(path.join(dir,'generation.result.json')));
    assert.deepEqual([...review.reviewed_event_ids].sort(),[...generation.request.event_ids].sort());
    return generation;
  });
  assert.equal(generations.flatMap(row=>row.request.event_ids).length,preparation.unchanged_event_count);
  for(const [index,request]of preparation.batches.requests.entries()){
    const dir=path.join(config.execution_directory,'batch-'+String(index).padStart(2,'0'));
    assert.deepEqual(request,read(path.join(dir,'request.json')));
    const resultFile=path.join(dir,'generation.result.json'),reviewFile=path.join(dir,'source-review.json'),review=read(reviewFile);
    input_hashes[reviewFile]=hash(reviewFile);input_hashes[resultFile]=hash(resultFile);
    assert.equal(review.state,'REVIEWED');assert.equal(review.acceptance,false);assert.equal(review.request_id,request.request_id);
    assert.equal(review.result_sha256,hash(resultFile));assert.deepEqual(review.reviewed_event_ids,request.event_ids);
    generations.push({request,output:read(resultFile).output});
  }
  const reading=createCombinedGeneratedReading({source_account:preparation.source_account,fact_account:preparation.fact_account,
    event_account:preparation.event_account,generations,meeting_anchors:preparation.meeting_anchors,
    reference_limitations:preparation.reference_limitations,selected_bid_reference_policy:preparation.selected_bid_reference_policy,
    source_origin_snapshot:preparation.source_origin_snapshot,draft_correction_input:context});
  assert.equal(reading.draft.events.length,preparation.unchanged_event_count+preparation.changed_event_ids.length);
  for(const [file,digest]of Object.entries({...originalHashes,...input_hashes}))assert.equal(hash(file),digest);
  verify(config.execution_directory,config.execution_hash);verify(config.original_execution_directory,config.original_execution_hash);
  fs.mkdirSync(config.destination,{mode:0o700});
  saveExclusive(path.join(config.destination,'reading.json'),reading);
  saveExclusive(path.join(config.destination,'basis.json'),{source_account:preparation.source_account,fact_account:preparation.fact_account,
    event_account:reading.event_account,source_index:reading.source_index,layout:reading.layout,source_origin_snapshot:preparation.source_origin_snapshot,
    reference_limitations:preparation.reference_limitations,meeting_anchors:preparation.meeting_anchors,original_generations:generations,
    generation_lineage:reading.generation_lineage,correction_selection_directory:config.selection_directory});
  const receipt={schema:'draft-correction-reading-assembly/1',input_hashes,revision:reading.revision,
    reused_event_count:preparation.unchanged_event_count,new_event_count:preparation.changed_event_ids.length,
    reading_sha256:hash(path.join(config.destination,'reading.json')),original_outputs_changed:false,
    provider_calls:0,fact_acceptance:false,publication:false};
  saveExclusive(path.join(config.destination,'receipt.json'),receipt);return receipt;
}
module.exports={assemble};
if(require.main===module)assemble(read(process.argv[2])).then(value=>console.log(JSON.stringify(value)))
  .catch(error=>{console.error(error.stack);process.exitCode=1;});
