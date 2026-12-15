'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const root=path.resolve(__dirname,'../..'),sha=b=>crypto.createHash('sha256').update(b).digest('hex');
const {createCombinedGeneratedReading}=require('../../lib/server/combined-generated-reading-adapter');
const {validateCombinedReadingGeneration}=require('../../lib/server/combined-reading-generation');
async function assemble(config){
 const pins={};const read=file=>{file=path.resolve(file);assert(fs.realpathSync(file).startsWith(path.join(root,'.extract-runs')+path.sep));const bytes=fs.readFileSync(file);pins[file]=sha(bytes);return JSON.parse(bytes);};
 const original=read(config.original_basis_file),oldReading=read(config.original_reading_file),prep=read(config.preparation_file),preparationReceipt=read(path.join(path.dirname(config.preparation_file),'receipt.json'));
 assert.equal(pins[path.resolve(config.preparation_file)],preparationReceipt.preparation_sha256);
 const prior=read(config.original_preparation_file);assert.equal(prior.preparation_id,original.reviewed_grouping_binding.preparation_id);
 const originalGenerations=[];
 function recorded(meta){
  const d=path.resolve(root,meta.directory),request=read(path.join(d,'request.json')),result=read(path.join(d,'generation.result.json'));
  assert.equal(pins[path.join(d,'request.json')],meta.request_sha256);assert.equal(pins[path.join(d,'generation.result.json')],meta.result_sha256);
  const native=path.join(d,'generation.final.txt');pins[native]=sha(fs.readFileSync(native));assert.equal(pins[native],meta.native_final_sha256);
  assert.equal(result.generation_id,meta.generation_id);validateCombinedReadingGeneration(result.output,request);
  return {request,output:result.output};
 }
 for(const meta of original.generation_runs){
  let generation=recorded(meta.original||meta);
  if(meta.provenance==='DERIVED_FROM_TWO_RECORDED_OUTPUTS'){
   const d=path.resolve(root,meta.replacement_directory),request=read(path.join(d,'request.json')),result=read(path.join(d,'generation.result.json')),review=read(path.join(d,'source-review.json'));
   assert.equal(pins[path.join(d,'generation.result.json')],meta.replacement_result_sha256);assert.equal(review.result_sha256,meta.replacement_result_sha256);
   assert.equal(review.request_sha256,pins[path.join(d,'request.json')]);assert.equal(review.human_acceptance,false);assert.equal(review.fact_acceptance,false);
   assert.equal(review.claim_semantics,'SUPPORTED_WITH_EXPLICIT_COVERAGE_LIMIT');
   const replacement=require('../../lib/server/combined-reading-event-replacement').replaceReadingEvent({original_request:generation.request,original_output:generation.output,replacement_request:request,replacement_output:result.output});
   assert.equal(replacement.replacement_id,meta.replacement_id);generation={request:generation.request,output:replacement.output};
  }
  originalGenerations.push(generation);
 }
 const oldReplay=createCombinedGeneratedReading({fact_account:original.fact_account,source_account:original.source_account,
  event_account:prior.event_account,meeting_anchors:prior.meeting_anchors,reference_limitations:original.reference_limitations,
  semantic_review:original.semantic_review,generations:originalGenerations,selected_bid_reference_policy:prior.event_account.selected_bid_reference_policy||null});
 assert.equal(oldReplay.revision,oldReading.revision);assert.deepEqual(oldReplay.draft,oldReading.draft);assert.deepEqual(oldReplay.event_account,original.event_account);
 const execution=path.resolve(config.execution_directory),verify=require('./run-selected-ownership-reading.cjs').verifyRetainedInputs;
 verify(execution,config.execution_sha256);assert.deepEqual(read(path.join(execution,'preparation.json')),prep);
 const checked=await require('./load-reviewed-correction-context.cjs').loadReviewedCorrectionContext(prep);
 const replaced=new Set(prep.targeted_event_ids);assert.equal(replaced.size,1);
 const derivations=config.reuse_derivations_file?read(config.reuse_derivations_file):[];
 const rebound=new Set();
 for(const row of derivations){
  const prior=originalGenerations.find(g=>g.request.request_id===row.original_request.request_id);assert(prior);
  assert.deepEqual(prior.request,row.original_request);assert.deepEqual(prior.output,row.original_output);
  const rebuilt=require('../../lib/server/reviewed-reading-membership-rebind').rebindReviewedReadingMembership({original_request:row.original_request,original_output:row.original_output,request:row.request,review:row.review,expected_review_id:row.review.review_id});
  assert.deepEqual(rebuilt,row);for(const id of row.request.event_ids){assert(!replaced.has(id)&&!rebound.has(id));rebound.add(id);}
 }
 const generations=originalGenerations.map(g=>({...g,event_ids:g.request.event_ids.filter(id=>!replaced.has(id)&&!rebound.has(id))})).filter(g=>g.event_ids.length);
 assert.equal(generations.reduce((n,g)=>n+g.event_ids.length,0),177-rebound.size);
 generations.push(...derivations.map(row=>({request:row.request,output:row.output})));
 for(const [index,request]of prep.batches.requests.entries()){
  const d=path.join(execution,'batch-'+String(index).padStart(2,'0'));assert.deepEqual(read(path.join(d,'request.json')),request);
  const result=read(path.join(d,'generation.result.json')),review=read(path.join(d,'source-review.json'));
  assert.equal(review.state,'REVIEWED');assert.equal(review.acceptance,false);assert.equal(review.request_id,request.request_id);
  assert.equal(review.result_sha256,pins[path.join(d,'generation.result.json')]);assert.deepEqual(review.reviewed_event_ids,request.event_ids);
  generations.push({request,output:result.output});
 }
 const reading=createCombinedGeneratedReading({...checked.basis,generations,meeting_anchors:prep.meeting_anchors,
  selected_bid_reference_policy:prep.event_account.selected_bid_reference_policy||null});assert.equal(reading.draft.events.length,178);
 const mapping=new Map();
 for(const event of original.event_account.events)if(!replaced.has(event.event_id)){
  const next=reading.event_account.events.find(e=>e.event_id===event.event_id);assert(next);assert.equal(next.claims.length,event.claims.length);
  for(const [i,claim]of event.claims.entries()){for(const key of ['text','references','checks'])assert.deepEqual(next.claims[i][key],claim[key]);mapping.set(claim.claim_id,next.claims[i].claim_id);}
 }
 const remap=value=>typeof value==='string'?(mapping.get(value)||value):Array.isArray(value)?value.map(remap):value&&typeof value==='object'?Object.fromEntries(Object.entries(value).map(([k,v])=>[k,remap(v)])):value;
 const attendanceAdditions=[];
 for(const event of oldReading.draft.events)if(!replaced.has(event.id)){
  const expected=remap(event),next=reading.draft.events.find(e=>e.id===event.id);
  if(rebound.has(event.id)&&event.card.kind==='board'){
   const derivation=derivations.find(r=>r.request.event_ids.includes(event.id));
   const added=derivation.review.added_record_ids.map(id=>prep.fact_account.records.find(r=>r.record_ref.record_id===id));
   assert(added.every(r=>r?.record_ref.concept_id==='meeting.attendance'));
   const rows=added.map(r=>({name:r.record.value.attendee_name,role:r.record.value.attendee_role||'Role not stated',
    source_units:[...new Set(r.selected_evidence_span_ids.map(id=>{const e=reading.source_index.evidence.find(e=>e.evidence_span_id===id);assert(e);return e.index;}))].sort((a,b)=>a-b)}));
   expected.card.attendees.push(...rows);attendanceAdditions.push({event_id:event.id,records:added.map(r=>r.record_ref),rows});
  }
  assert.deepEqual(next,expected,'Unchanged event reading changed');
 }
 const verifyAll=()=>{checked.verify();verify(execution,config.execution_sha256);for(const [f,h]of Object.entries({...preparationReceipt.input_hashes,...pins}))assert.equal(sha(fs.readFileSync(f)),h);};verifyAll();
 const sourceUnits=read(path.join(path.dirname(config.original_basis_file),'source-units.json'));verifyAll();
 const destination=path.resolve(config.destination);assert(destination.startsWith(path.join(root,'.extract-runs')+path.sep)&&!fs.existsSync(destination));assert.equal(fs.realpathSync(path.dirname(destination)),path.dirname(destination));fs.mkdirSync(destination,{mode:0o700});
 const basis={source_account:prep.source_account,fact_account:prep.fact_account,event_account:reading.event_account,source_index:reading.source_index,layout:reading.layout,
  source_origin_snapshot:prep.source_origin_snapshot,meeting_anchors:prep.meeting_anchors,reference_limitations:prep.reference_limitations,
  correction_selection_directory:prep.correction_selection_directory,original_generations:generations,original_generation_runs:original.generation_runs};
 const receipt={schema:'separated-meeting-extension-assembly/1',input_hashes:{...preparationReceipt.input_hashes,...pins,...checked.input_hashes},revision:reading.revision,
  events:178,reused_event_count:177,changed_event_ids:[...replaced],membership_rebound_event_ids:[...rebound],typed_attendance_additions:attendanceAdditions,provider_calls:0,original_outputs_changed:false,fact_acceptance:false,human_acceptance:false,publication:false};
 for(const [name,value]of Object.entries({basis,reading,receipt,'source-units':sourceUnits}))fs.writeFileSync(path.join(destination,name+'.json'),JSON.stringify(value)+'\n',{flag:'wx',mode:0o600});
 verifyAll();return receipt;
}
module.exports={assemble};
if(require.main===module)assemble(JSON.parse(fs.readFileSync(process.argv[2]))).then(r=>console.log(JSON.stringify(r))).catch(e=>{console.error(e.stack);process.exitCode=1;});
