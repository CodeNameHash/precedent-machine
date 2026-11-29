'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const {loadReviewedCorrectionContext}=require('./load-reviewed-correction-context.cjs');
const {createCombinedGeneratedReading}=require('../../lib/server/combined-generated-reading-adapter');
async function assemble(expected_execution_sha256){
 const dir=path.resolve(__dirname,'../../.extract-runs'),destination=path.join(dir,'qts-qualified-detail-generated-reading-20261019');assert(!fs.existsSync(destination));
 const pins={},sha=file=>crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
 const read=file=>{pins[file]=sha(file);return JSON.parse(fs.readFileSync(file));};
 const oldDir=path.join(dir,'qts-material-generated-reading-20261019'),oldBasisFile=path.join(oldDir,'basis.json');
 const old=read(oldBasisFile),oldReceipt=read(path.join(oldDir,'receipt.json'));assert.equal(pins[oldBasisFile],oldReceipt.basis_sha256);
 const oldPreparationFile=path.join(dir,'qts-material-reading-preparation-20261019/preparation.json'),oldPreparation=read(oldPreparationFile);
 assert.equal(pins[oldPreparationFile],oldReceipt.input_hashes[oldPreparationFile]);
 assert.equal(sha(path.join(oldDir,'reading.json')),oldReceipt.reading_sha256);
 const prepDir=path.join(dir,'qts-qualified-detail-reading-preparation-20261019'),prepFile=path.join(prepDir,'preparation.json');
 const preparation=read(prepFile),prepReceipt=read(path.join(prepDir,'receipt.json'));assert.equal(pins[prepFile],prepReceipt.preparation_sha256);
 const execution=path.join(dir,'qts-qualified-detail-reading-execution-20261019');
 const verify=require('./run-selected-ownership-reading.cjs').verifyRetainedInputs;
 verify(execution,expected_execution_sha256);
 const checked=await loadReviewedCorrectionContext(preparation),prior=await loadReviewedCorrectionContext(old);
 const changed=new Set(preparation.targeted_event_ids);assert.equal(changed.size,1);
 for(const event of oldPreparation.event_account.events)if(!changed.has(event.event_id)){
  const next=preparation.event_account.events.find(e=>e.event_id===event.event_id);assert(next);
  for(const key of ['anchor','members','context','claims'])assert.deepEqual(next[key],event[key]);
 }
 const generations=old.selected_generations.map(g=>({...g,event_ids:(g.event_ids||g.request.event_ids).filter(id=>!changed.has(id))})).filter(g=>g.event_ids.length);
 assert.equal(generations.reduce((n,g)=>n+g.event_ids.length,0),106);
 const batch=path.join(execution,'batch-00'),request=read(path.join(batch,'request.json'));
 assert.deepEqual(request,preparation.batches.requests[0]);const resultFile=path.join(batch,'generation.result.json');
 const result=read(resultFile),review=read(path.join(batch,'source-review.json'));
 assert.equal(review.state,'REVIEWED');assert.equal(review.acceptance,false);assert.equal(review.request_id,request.request_id);
 assert.equal(review.result_sha256,pins[resultFile]);assert.deepEqual(review.reviewed_event_ids,request.event_ids);
 const fresh={request,output:result.output};generations.push(fresh);
 const reading=createCombinedGeneratedReading({...checked.basis,generations,meeting_anchors:preparation.meeting_anchors,
  reference_limitations:preparation.reference_limitations,source_origin_snapshot:preparation.source_origin_snapshot,
  selected_bid_reference_policy:preparation.event_account.selected_bid_reference_policy});assert.equal(reading.draft.events.length,107);
 const verifyAll=()=>{checked.verify();prior.verify();verify(execution,expected_execution_sha256);
  for(const [file,hash]of Object.entries({...oldReceipt.input_hashes,...prepReceipt.input_hashes,...pins}))assert.equal(sha(file),hash);};verifyAll();
 fs.mkdirSync(destination,{mode:0o700});const save=(name,value)=>fs.writeFileSync(path.join(destination,name+'.json'),JSON.stringify(value)+'\n',{flag:'wx',mode:0o600});
 save('reading',reading);save('basis',{...old,source_account:preparation.source_account,fact_account:preparation.fact_account,
  event_account:reading.event_account,source_index:reading.source_index,layout:reading.layout,meeting_anchors:preparation.meeting_anchors,
  reference_limitations:preparation.reference_limitations,correction_selection_directory:preparation.correction_selection_directory,
  source_audit_handoff:preparation.source_audit_handoff,original_generations:[...old.original_generations,fresh],selected_generations:generations,generation_lineage:reading.generation_lineage});
 const receipt={schema:'qts-qualified-detail-reading/1',input_hashes:{...oldReceipt.input_hashes,...prepReceipt.input_hashes,...pins,...checked.input_hashes,...prior.input_hashes},
  reading_sha256:sha(path.join(destination,'reading.json')),basis_sha256:sha(path.join(destination,'basis.json')),revision:reading.revision,
  events:107,reused_events:106,newly_generated_events:1,provider_calls:0,original_outputs_changed:false,human_acceptance:false,publication:false};
 save('receipt',receipt);verifyAll();return {destination,revision:reading.revision,events:107};
}
module.exports={assemble};
if(require.main===module)assemble(process.argv[2]).then(console.log).catch(e=>{console.error(e.stack);process.exitCode=1;});
