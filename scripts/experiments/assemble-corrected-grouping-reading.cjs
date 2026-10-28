'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const {verifyRetainedInputs:verify}=require('./run-selected-ownership-reading.cjs');
const {loadReviewedCorrectionContext}=require('./load-reviewed-correction-context.cjs');
const {createCombinedGeneratedReading}=require('../../lib/server/combined-generated-reading-adapter');
const root=path.resolve(__dirname,'../..');
const read=file=>JSON.parse(fs.readFileSync(file)),hash=file=>crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
async function assemble({execution_directory,execution_hash,preparation_file,destination,generation_conversions=[]}){
 const privateRoot=fs.realpathSync(path.join(root,'.extract-runs'));
 const inside=file=>{const resolved=fs.realpathSync(file);assert(resolved===privateRoot||resolved.startsWith(privateRoot+path.sep),'CORRECTED_READING_PATH_ESCAPE');};
 const checkPaths=()=>{
  for(const file of [execution_directory,preparation_file,destination])assert(path.resolve(file).startsWith(path.join(root,'.extract-runs')+path.sep),'CORRECTED_READING_PATH_ESCAPE');
  inside(execution_directory);inside(preparation_file);inside(path.dirname(path.resolve(destination)));
 };
 checkPaths();
 assert(!fs.existsSync(destination));verify(execution_directory,execution_hash);
 const pins={},boundRead=file=>{const bytes=fs.readFileSync(file);pins[file]=crypto.createHash('sha256').update(bytes).digest('hex');return JSON.parse(bytes);};
 const preparation=boundRead(preparation_file),receipt=boundRead(path.join(path.dirname(preparation_file),'receipt.json'));
 assert.equal(pins[preparation_file],receipt.preparation_sha256);assert.equal(preparation.schema,'corrected-grouping-reading-preparation/1');
 const originals=boundRead(path.join(path.dirname(preparation_file),'input-hashes.json'));
 const check=()=>{for(const [file,digest]of Object.entries({...originals,...pins}))assert.equal(hash(file),digest,file);};check();
 const base={source_account:preparation.source_account,fact_account:preparation.fact_account,event_account:preparation.event_account,
  correction_selection_directory:path.resolve(root,preparation.correction_selection_directory)};
 const checked=await loadReviewedCorrectionContext(base);
 assert(Array.isArray(generation_conversions)&&new Set(generation_conversions.map(row=>row.batch_index)).size===generation_conversions.length);
 const conversions=generation_conversions.map(row=>{
  assert(Number.isSafeInteger(row.batch_index)&&row.batch_index>=0&&row.batch_index<preparation.batches.requests.length);
  inside(row.file);const conversion=boundRead(row.file);assert.equal(pins[row.file],row.sha256);
  assert.equal(conversion.schema,'combined-reading-signing-reference-conversion/1');return {...row,conversion};
 });
 const providerGenerations=[];
 const generations=preparation.batches.requests.map((request,index)=>{
  const directory=path.join(execution_directory,'batch-'+String(index).padStart(2,'0'));
  assert.deepEqual(boundRead(path.join(directory,'request.json')),request);
  const resultFile=path.join(directory,'generation.result.json'),result=boundRead(resultFile),review=boundRead(path.join(directory,'source-review.json'));
  assert.equal(review.request_id,request.request_id);assert.equal(review.state,'REVIEWED');assert.equal(review.acceptance,false);
  assert.equal(review.result_sha256,pins[resultFile]);assert.deepEqual(review.reviewed_event_ids,request.event_ids);
  providerGenerations.push({request,output:result.output});
  const selected=conversions.find(row=>row.batch_index===index);
  if(selected){const rederived=require('../../lib/server/combined-reading-signing-reference-conversion').convertSigningReferences({request,output:result.output});
   assert.deepEqual(selected.conversion,rederived,'CORRECTED_READING_CONVERSION_CHANGED');return {request,output:rederived.output};}
  return {request,output:result.output};
 });
 const args={...checked.basis,generations,meeting_anchors:preparation.meeting_anchors,reference_limitations:preparation.reference_limitations,
  semantic_review:preparation.semantic_review,selected_bid_reference_policy:preparation.event_account.selected_bid_reference_policy,
  source_origin_snapshot:preparation.source_origin_snapshot};
 const reading=createCombinedGeneratedReading(args);
 assert.equal(reading.draft.events.length,preparation.batches.coverage.prepared_event_count);
 checked.verify();check();verify(execution_directory,execution_hash);checkPaths();
 fs.mkdirSync(destination,{mode:0o700});
 const save=(name,value)=>fs.writeFileSync(path.join(destination,name),JSON.stringify(value,null,2),{flag:'wx',mode:0o600});
 save('reading.json',reading);save('basis.json',{...base,event_account:reading.event_account,source_index:reading.source_index,layout:reading.layout,
  meeting_anchors:preparation.meeting_anchors,reference_limitations:preparation.reference_limitations,source_origin_snapshot:preparation.source_origin_snapshot,
  original_generations:providerGenerations,selected_generations:generations,generation_conversions:conversions,
  generation_lineage:reading.generation_lineage,source_audit_handoff:preparation.source_audit_handoff});
 const result={schema:'corrected-grouping-reading-assembly/1',input_hashes:{...originals,...pins,...checked.input_hashes},revision:reading.revision,
  events:reading.draft.events.length,reading_sha256:hash(path.join(destination,'reading.json')),basis_sha256:hash(path.join(destination,'basis.json')),
  provider_calls:0,fact_acceptance:false,human_review:'NOT_REVIEWED',publication:false};
 save('receipt.json',result);checked.verify();check();return result;
}
module.exports={assemble};
if(require.main===module)assemble(read(process.argv[2])).then(value=>console.log(JSON.stringify(value))).catch(error=>{console.error(error.stack);process.exitCode=1;});
