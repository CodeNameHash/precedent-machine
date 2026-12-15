'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const {verifyRetainedInputs:verify}=require('./run-selected-ownership-reading.cjs');
const {loadReviewedCorrectionContext}=require('./load-reviewed-correction-context.cjs');
const {createCombinedGeneratedReading}=require('../../lib/server/combined-generated-reading-adapter');
const {applyCombinedReadingSummaryRepair}=require('../../lib/server/combined-reading-summary-repair');
const {contentId}=require('../../lib/storylines/phase0-analysis');
async function assemble(config){
  const pins={},hash=f=>crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
  const read=f=>{pins[f]=hash(f);return JSON.parse(fs.readFileSync(f));};
  assert(!fs.existsSync(config.destination));
  verify(config.execution_directory,config.execution_sha256);
  const prep=read(path.join(config.execution_directory,'preparation.json'));
  const old=read(config.original_basis_file),prior=read(config.original_reading_file);
  assert.equal(pins[config.original_basis_file],config.original_basis_sha256);assert.equal(pins[config.original_reading_file],config.original_reading_sha256);
  const expected=config.expected_replaced_count??1;assert(Number.isSafeInteger(expected)&&expected>0);
  const replaced=new Set(prep.targeted_event_ids);assert.equal(replaced.size,expected);
  const checked=await loadReviewedCorrectionContext(prep);
  const originals=old.selected_generations||old.original_generations;assert(Array.isArray(originals));
  const generations=originals.map(g=>({...g,event_ids:(g.event_ids||g.request.event_ids).filter(id=>!replaced.has(id))})).filter(g=>g.event_ids.length);
  const presentationCorrections=structuredClone(old.presentation_corrections||[]);
  assert.equal(generations.reduce((n,g)=>n+g.event_ids.length,0),prior.draft.events.length-replaced.size);
  const batch=path.join(config.execution_directory,'batch-00'),request=read(path.join(batch,'request.json')),result=read(path.join(batch,'generation.result.json'));
  assert.deepEqual(request,prep.batches.requests[0]);let output=result.output;
  if(config.presentation_correction_directory){
    const dir=config.presentation_correction_directory,repair=read(path.join(dir,'request.json')),replacement=read(path.join(dir,'output.json')),review=read(path.join(dir,'review.json'));
    const {review_id,...body}=review;assert.equal(review_id,config.presentation_review_id);assert.equal(review_id,contentId('agent-summary-presentation-review',body));
    assert.deepEqual(repair.generation_request,request);assert.deepEqual(repair.draft,result.output);
    assert.equal(review.human_review,'NOT_REVIEWED');assert.equal(review.fact_acceptance,false);assert.equal(review.provider_calls,0);
    for(const [file,digest]of Object.entries(review.input_hashes))assert.equal(hash(file),digest);
    const applied=applyCombinedReadingSummaryRepair(replacement,repair);
    assert.deepEqual(applied.successor,read(path.join(dir,'successor.json')));assert.deepEqual(applied.lineage,read(path.join(dir,'lineage.json')));
    output=applied.successor;
    presentationCorrections.push({directory:config.presentation_correction_directory,review_id:config.presentation_review_id,original_result_file:path.join(batch,'generation.result.json')});
  }
  const review=read(config.source_review_file);
  assert.equal(review.state,'REVIEWED');assert.equal(review.acceptance,false);assert.equal(review.request_id,request.request_id);
  assert.equal(review.result_sha256,pins[path.join(batch,'generation.result.json')]);assert.deepEqual(review.reviewed_event_ids,request.event_ids);
  if(config.presentation_correction_directory)assert.equal(review.presentation_review_id,config.presentation_review_id);
  generations.push({request,output});
  const source_units=read(config.source_units_file);
  let meeting_kind_review=null;
  if(old.meeting_kind_review){
    const selectionConfig=read(path.join(prep.correction_selection_directory,'config.json'));
    const bundle=require('../../lib/storylines/local-source-bundle').loadLocalSourceBundle({directory:selectionConfig.product_directory});
    meeting_kind_review=require('../../lib/server/combined-meeting-kind-review').prepareMeetingKindReview({fact_account:prep.fact_account,event_account:prep.event_account,classifications:old.meeting_kind_review.classifications,source_units:bundle.bundle.source_units,canonical_bytes:bundle.readCanonicalBytes()});
  }
  const reading=createCombinedGeneratedReading({...checked.basis,generations,meeting_kind_review,source_units,source_origin_snapshot:prep.source_origin_snapshot,selected_bid_reference_policy:prep.event_account.selected_bid_reference_policy});
  assert.equal(reading.draft.events.length,prior.draft.events.length);
  const visible=v=>typeof v==='string'&&v.startsWith('combined-event-claim:')?'ACCOUNT_BOUND_CLAIM_ID':Array.isArray(v)?v.map(visible):v&&typeof v==='object'?Object.fromEntries(Object.entries(v).map(([k,x])=>[k,visible(x)])):v;
  for(const event of prior.draft.events)if(!replaced.has(event.id)){const next=reading.draft.events.find(e=>e.id===event.id);assert(next);for(const key of ['card','detail','date'])assert.deepEqual(visible(next[key]),visible(event[key]));}
  const verifyAll=()=>{checked.verify();verify(config.execution_directory,config.execution_sha256);for(const [file,digest]of Object.entries(pins))assert.equal(hash(file),digest);};verifyAll();
  fs.mkdirSync(config.destination,{mode:0o700});const save=require('./run-metsera-output-pilot.cjs').saveExclusive;
  save(path.join(config.destination,'reading.json'),reading);save(path.join(config.destination,'source-units.json'),source_units);
  save(path.join(config.destination,'basis.json'),{...prep,event_account:reading.event_account,source_index:reading.source_index,layout:reading.layout,meeting_kind_review,selected_generations:generations,original_generations:generations,
    ...(presentationCorrections.length?{presentation_corrections:presentationCorrections}:{})});
  const receipt={schema:'meeting-discussion-reading-assembly/1',input_hashes:{...pins,...checked.input_hashes},revision:reading.revision,event_count:reading.draft.events.length,reused_event_count:reading.draft.events.length-replaced.size,changed_event_ids:[...replaced],reading_sha256:hash(path.join(config.destination,'reading.json')),basis_sha256:hash(path.join(config.destination,'basis.json')),provider_calls:0,fact_acceptance:false,publication:false};
  save(path.join(config.destination,'receipt.json'),receipt);verifyAll();return {revision:reading.revision,event_count:receipt.event_count,reused_event_count:receipt.reused_event_count};
}
module.exports={assemble};
if(require.main===module)assemble(JSON.parse(fs.readFileSync(process.argv[2]))).then(x=>console.log(JSON.stringify(x))).catch(e=>{console.error(e.stack);process.exitCode=1;});
