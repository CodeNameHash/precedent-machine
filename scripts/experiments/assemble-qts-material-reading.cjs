'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const {verifyRetainedInputs:verify}=require('./run-selected-ownership-reading.cjs');
const {loadReviewedCorrectionContext}=require('./load-reviewed-correction-context.cjs');
const {createCombinedGeneratedReading}=require('../../lib/server/combined-generated-reading-adapter');
const root=path.resolve(__dirname,'../..'),dir=path.join(root,'.extract-runs');
async function assemble(){
 const destination=path.join(dir,'qts-material-generated-reading-20261019');assert(!fs.existsSync(destination));
 const execution=path.join(dir,'qts-material-reading-execution-20261019'),oldExecution=path.join(dir,'qts-corrected-reading-execution-20261019');
 const executionHash='06f2ab6690c4ce9fc9a83caa4ba5ec0d9fc9a8679f6971258221bb7a771dfb95',oldHash='1a5c356c6e792a2777fae122400c016aff92ecb567433b7abd11aab97bb734d6';
 verify(execution,executionHash);verify(oldExecution,oldHash);
 const sha=f=>crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex'),pins={};
 const read=f=>{const b=fs.readFileSync(f);pins[f]=crypto.createHash('sha256').update(b).digest('hex');return JSON.parse(b);};
 const preparationFile=path.join(dir,'qts-material-reading-preparation-20261019/preparation.json'),preparation=read(preparationFile);
 const preparationReceipt=read(path.join(path.dirname(preparationFile),'receipt.json'));assert.equal(pins[preparationFile],preparationReceipt.preparation_sha256);
 const oldBasisFile=path.join(dir,'qts-corrected-generated-reading-20261019/basis.json'),oldBasis=read(oldBasisFile);
 const oldReceipt=read(path.join(path.dirname(oldBasisFile),'receipt.json'));assert.equal(pins[oldBasisFile],oldReceipt.basis_sha256);
 const checked=await loadReviewedCorrectionContext(preparation);
 const replaced=new Set(preparation.targeted_event_ids),rawGenerations=[],generations=[];
 function reviewed(directory,request){
  assert.deepEqual(read(path.join(directory,'request.json')),request);
  const resultFile=path.join(directory,'generation.result.json'),result=read(resultFile),review=read(path.join(directory,'source-review.json'));
  assert.equal(review.state,'REVIEWED');assert.equal(review.acceptance,false);assert.equal(review.request_id,request.request_id);
  assert.equal(review.result_sha256,pins[resultFile]);assert.deepEqual(review.reviewed_event_ids,request.event_ids);return result.output;
 }
 for(const [index,generation]of oldBasis.original_generations.entries()){
  const directory=path.join(oldExecution,'batch-'+String(index).padStart(2,'0'));
  assert.deepEqual(reviewed(directory,generation.request),generation.output);rawGenerations.push(generation);
  const selected=oldBasis.selected_generations[index];assert.deepEqual(selected.request,generation.request);
  const conversion=oldBasis.generation_conversions.find(c=>c.batch_index===index);
  const output=conversion?require('../../lib/server/combined-reading-signing-reference-conversion').convertSigningReferences(generation).output:generation.output;
  assert.deepEqual(selected.output,output);const event_ids=generation.request.event_ids.filter(id=>!replaced.has(id));
  if(event_ids.length)generations.push({...selected,event_ids});
 }
 assert.equal(generations.reduce((n,g)=>n+g.event_ids.length,0),105);
 for(const [index,request]of preparation.batches.requests.entries()){
  const output=reviewed(path.join(execution,'batch-'+String(index).padStart(2,'0')),request);
  rawGenerations.push({request,output});generations.push({request,output});
 }
 const reading=createCombinedGeneratedReading({...checked.basis,generations,meeting_anchors:preparation.meeting_anchors,
  reference_limitations:preparation.reference_limitations,source_origin_snapshot:preparation.source_origin_snapshot,
  selected_bid_reference_policy:preparation.event_account.selected_bid_reference_policy});
 assert.equal(reading.draft.events.length,107);
 const verifyAll=()=>{checked.verify();verify(execution,executionHash);verify(oldExecution,oldHash);
  for(const [file,hash]of Object.entries({...preparationReceipt.input_hashes,...oldReceipt.input_hashes,...pins}))assert.equal(sha(file),hash);};verifyAll();
 fs.mkdirSync(destination,{mode:0o700});const save=(name,value)=>fs.writeFileSync(path.join(destination,name),JSON.stringify(value)+'\n',{flag:'wx',mode:0o600});
 save('reading.json',reading);save('basis.json',{source_account:preparation.source_account,fact_account:preparation.fact_account,
  event_account:reading.event_account,source_index:reading.source_index,layout:reading.layout,source_origin_snapshot:preparation.source_origin_snapshot,
  reference_limitations:preparation.reference_limitations,meeting_anchors:preparation.meeting_anchors,original_generations:rawGenerations,
  selected_generations:generations,generation_conversions:oldBasis.generation_conversions,generation_lineage:reading.generation_lineage,
  correction_selection_directory:preparation.correction_selection_directory,source_audit_handoff:preparation.source_audit_handoff});
 const receipt={schema:'qts-material-reading-assembly/1',input_hashes:{...preparationReceipt.input_hashes,...oldReceipt.input_hashes,...pins,...checked.input_hashes},
  revision:reading.revision,events:107,reused_event_count:105,newly_generated_event_count:2,provider_calls:0,
  reading_sha256:sha(path.join(destination,'reading.json')),basis_sha256:sha(path.join(destination,'basis.json')),
  original_outputs_changed:false,fact_acceptance:false,human_acceptance:false,publication:false};save('receipt.json',receipt);verifyAll();return receipt;
}
module.exports={assemble};
if(require.main===module)assemble().then(r=>console.log(JSON.stringify(r))).catch(e=>{console.error(e.stack);process.exitCode=1;});
