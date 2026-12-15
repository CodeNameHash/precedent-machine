'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),assert=require('node:assert/strict');
const {verifyRetainedInputs:verify}=require('./run-selected-ownership-reading.cjs');
const {loadReviewedCorrectionContext}=require('./load-reviewed-correction-context.cjs');
const {createCombinedGeneratedReading}=require('../../lib/server/combined-generated-reading-adapter');
const {saveExclusive}=require('./run-metsera-output-pilot.cjs');
async function assemble(config){
 const root=path.resolve(__dirname,'../..'),pins={};
 const sha=f=>crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
 const read=f=>{f=path.resolve(f);pins[f]=sha(f);return JSON.parse(fs.readFileSync(f));};
 const execution=path.resolve(config.execution_directory);verify(execution,config.execution_sha256);
 const prep=read(path.join(execution,'preparation.json'));
 const oldBasis=read(config.original_basis_file),oldReading=read(config.original_reading_file);
 const source_units=read(path.join(path.dirname(config.original_basis_file),'source-units.json'));
 assert.equal(sha(config.original_basis_file),config.original_basis_sha256);
 assert.equal(sha(config.original_reading_file),config.original_reading_sha256);
 const checked=await loadReviewedCorrectionContext(prep),replaced=new Set(prep.targeted_event_ids);
 assert.equal(replaced.size,config.expected_replaced_count);
 const derivations=config.reuse_derivations_file?read(config.reuse_derivations_file):[],rebound=new Set();
 for(const row of derivations){
  const prior=oldBasis.original_generations.find(g=>g.request.request_id===row.original_request.request_id);assert(prior);
  assert.deepEqual(prior.request,row.original_request);assert.deepEqual(prior.output,row.original_output);
  const rebuilt=require('../../lib/server/reviewed-reading-membership-rebind').rebindReviewedReadingMembership({original_request:row.original_request,original_output:row.original_output,request:row.request,review:row.review,expected_review_id:row.review.review_id});
  assert.deepEqual(rebuilt,row);
  for(const id of row.request.event_ids){assert(!replaced.has(id)&&!rebound.has(id));rebound.add(id);}
 }
 const generations=[];
 for(const generation of oldBasis.original_generations){
  const event_ids=(generation.event_ids||generation.request.event_ids).filter(id=>!replaced.has(id)&&!rebound.has(id));
  if(event_ids.length)generations.push({...generation,event_ids});
 }
 assert.equal(generations.reduce((n,g)=>n+g.event_ids.length,0),oldReading.draft.events.length-replaced.size-rebound.size);
 generations.push(...derivations.map(row=>({request:row.request,output:row.output})));
 for(const [index,request]of prep.batches.requests.entries()){
  const dir=path.join(execution,'batch-'+String(index).padStart(2,'0'));
  assert.deepEqual(read(path.join(dir,'request.json')),request);
  const result=read(path.join(dir,'generation.result.json')),review=read(path.join(dir,'source-review.json'));
  assert.equal(review.state,'REVIEWED');assert.equal(review.acceptance,false);assert.equal(review.request_id,request.request_id);
  assert.equal(review.result_sha256,sha(path.join(dir,'generation.result.json')));assert.deepEqual(review.reviewed_event_ids,request.event_ids);
  generations.push({request,output:result.output});
 }
 let meeting_kind_review=null;
 if(oldBasis.meeting_kind_review){
  const configSelection=read(path.join(prep.correction_selection_directory,'config.json'));
  const bundle=require('../../lib/storylines/local-source-bundle').loadLocalSourceBundle({directory:configSelection.product_directory});
  meeting_kind_review=require('../../lib/server/combined-meeting-kind-review').prepareMeetingKindReview({
   fact_account:prep.fact_account,event_account:prep.event_account,classifications:oldBasis.meeting_kind_review.classifications,
   source_units:bundle.bundle.source_units,canonical_bytes:bundle.readCanonicalBytes()});
 }
 let reading=createCombinedGeneratedReading({...checked.basis,generations,meeting_kind_review,source_units,
  selected_bid_reference_policy:prep.event_account.selected_bid_reference_policy});
 const summaryRebinds=[];
 for(const file of config.summary_group_reviews||[]){
  const {contentId}=require('../../lib/storylines/phase0-analysis');
  const original=read(file),{review_id,...body}=original;
  assert.equal(review_id,contentId('combined-reading-summary-group-review',body));
  assert(!body.event_ids.some(id=>replaced.has(id)));
  const group=oldBasis.layout.views.timeline_groups.find(g=>JSON.stringify(g.event_ids)===JSON.stringify(body.event_ids));assert(group);
  const owner=oldBasis.event_account.events.find(e=>e.event_id===body.event_ids[0]);
  for(const [field,key]of [['title','title_claim_id'],['summary','summary_claim_id'],['date_label','date_claim_id']])assert.equal(owner.claims.find(c=>c.claim_id===group[key]).text,body[field]);
  const nextBody={...body,parent_revision:reading.revision},review={...nextBody,review_id:contentId('combined-reading-summary-group-review',nextBody)};
  const applied=require('../../lib/server/combined-reading-summary-group').applyReadingSummaryGroup({basis:{...checked.basis,event_account:reading.event_account,layout:reading.layout,source_index:reading.source_index},review,expected_review_id:review.review_id});
  reading={...reading,...applied.reading,event_account:applied.basis.event_account,layout:applied.basis.layout};
  summaryRebinds.push({original,review,receipt:applied.receipt});
 }
 assert.equal(reading.draft.events.length,oldReading.draft.events.length);
 const claimText=e=>e.claims.map(c=>({text:c.text,references:c.references}));
 for(const event of oldBasis.event_account.events)if(!replaced.has(event.event_id)){
  const next=reading.event_account.events.find(e=>e.event_id===event.event_id);assert(next);
  assert.deepEqual(claimText(next),claimText(event));
 }
 const verifyAll=()=>{checked.verify();verify(execution,config.execution_sha256);for(const [f,h]of Object.entries(pins))assert.equal(sha(f),h);};verifyAll();
 const destination=path.resolve(config.destination);assert(destination.startsWith(path.join(root,'.extract-runs')+path.sep)&&!fs.existsSync(destination));
 fs.mkdirSync(destination,{mode:0o700});
 saveExclusive(path.join(destination,'reading.json'),reading);
 saveExclusive(path.join(destination,'source-units.json'),source_units);
 saveExclusive(path.join(destination,'basis.json'),{source_account:prep.source_account,fact_account:prep.fact_account,event_account:reading.event_account,
  source_index:reading.source_index,layout:reading.layout,source_origin_snapshot:prep.source_origin_snapshot,
  reference_limitations:prep.reference_limitations,meeting_anchors:prep.meeting_anchors,meeting_kind_review,
  original_meeting_kind_review:oldBasis.meeting_kind_review,original_generations:generations,summary_group_rebinds:summaryRebinds,
  correction_selection_directory:prep.correction_selection_directory});
 const receipt={schema:'reviewed-event-extension-reading/1',input_hashes:{...pins,...checked.input_hashes},revision:reading.revision,
  reading_sha256:sha(path.join(destination,'reading.json')),basis_sha256:sha(path.join(destination,'basis.json')),
  replaced_event_count:replaced.size,reused_event_count:reading.draft.events.length-replaced.size,provider_calls:0,fact_acceptance:false,publication:false};
 saveExclusive(path.join(destination,'receipt.json'),receipt);verifyAll();return receipt;
}
module.exports={assemble};
if(require.main===module)assemble(JSON.parse(fs.readFileSync(process.argv[2]))).then(r=>console.log(JSON.stringify(r))).catch(e=>{console.error(e.message.slice(0,1000));process.exitCode=1;});
