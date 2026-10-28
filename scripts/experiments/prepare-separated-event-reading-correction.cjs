'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),{createHash}=require('node:crypto');
const {prepare}=require('./prepare-separated-deal-reading.cjs');
const {buildCombinedReadingGenerationRequest}=require('../../lib/server/combined-reading-generation');
const {loadLocalSourceBundle}=require('../../lib/storylines/local-source-bundle');
const {freezeRequest,verifyPriorAttempt}=require('./run-combined-reading-generation.cjs');
const {saveExclusive}=require('./run-metsera-output-pilot.cjs');
const root=path.resolve(__dirname,'../..'),hash=bytes=>createHash('sha256').update(bytes).digest('hex');
async function prepareCorrection(config){
  const files=new Map();
  function read(file){
    file=path.resolve(root,file);assert(file.startsWith(path.join(root,'.extract-runs')+path.sep));
    assert.equal(fs.realpathSync(file),file);assert(fs.statSync(file).isFile());
    const bytes=fs.readFileSync(file);files.set(file,hash(bytes));return JSON.parse(bytes);
  }
  const originalDirectory=path.resolve(root,config.original_directory),destination=path.resolve(root,config.destination);
  assert(destination.startsWith(path.join(root,'.extract-runs')+path.sep)&&!fs.existsSync(destination));
  const original=read(path.join(originalDirectory,'request.json')),result=read(path.join(originalDirectory,'generation.result.json'));
  const grouping=read(config.grouping_config_file);
  read(config.preparation_file);read(config.review_file);
  assert(original.event_ids.includes(config.event_id));
  assert.equal(result.output.request_id,original.request_id);
  verifyPriorAttempt({request:original,prior_attempt:{directory:path.relative(root,originalDirectory),
    result_filename:'generation.result.json',request_sha256:files.get(path.join(originalDirectory,'request.json')),
    result_sha256:files.get(path.join(originalDirectory,'generation.result.json'))}});
  const rebuilt=await prepare({config:grouping,preparation_file:config.preparation_file,review_file:config.review_file});
  assert.deepEqual(rebuilt.requests.find(request=>request.request_id===original.request_id),original);
  const basis=read(path.join(grouping.output_directory,'basis.json'));
  const bundle=loadLocalSourceBundle({directory:grouping.product_directory});
  const request=buildCombinedReadingGenerationRequest({source_account:basis.source_account,fact_account:basis.fact_account,
    event_account:rebuilt.preparation.event_account,source_units:bundle.bundle.source_units,
    canonical_bytes:bundle.readCanonicalBytes(),
    event_ids:[config.event_id],source_context_groups:basis.source_outline.events.map(event=>({id:event.id,source_indices:event.source_units})),
    reference_limitations:rebuilt.packet_input.reference_limitations,semantic_review:rebuilt.packet_input.semantic_review||null,
    whole_account_budget:original.reading_budget.account.policy});
  assert.deepEqual(request.events[0],original.events.find(event=>event.event_id===config.event_id));
  for(const row of request.records)assert.deepEqual(row,original.records.find(old=>old.record_ref.record_id===row.record_ref.record_id));
  for(const row of request.source_units)assert.deepEqual(row,original.source_units.find(old=>old.source_unit_id===row.source_unit_id));
  assert(config.findings.length&&config.findings.every(row=>row.event_id===config.event_id&&row.source_indices.every(index=>request.source_units.some(unit=>unit.index===index))));
  for(const [file,digest]of files)assert.equal(hash(fs.readFileSync(file)),digest);
  const frozen=freezeRequest({directory:destination,request,selection:[{event_id:config.event_id}],
    validation_findings:config.findings,pack_references:true,
    approval:'Released pilot work: one affected-event reading correction after exact source review, no retry, acceptance or publication.'});
  saveExclusive(path.join(destination,'correction-binding.json'),{schema:'separated-event-reading-correction/1',
    original_directory:path.relative(root,originalDirectory),original_request_id:original.request_id,event_id:config.event_id,
    input_hashes:Object.fromEntries(files),request_id:request.request_id,
    original_other_event_ids:original.event_ids.filter(id=>id!==config.event_id),
    replacement_scope:'ONE_EVENT_ONLY_AFTER_SOURCE_REVIEW',fact_acceptance:false,publication:false});
  for(const [file,digest]of files)assert.equal(hash(fs.readFileSync(file)),digest);
  return frozen;
}
module.exports={prepareCorrection};
if(require.main===module)prepareCorrection(JSON.parse(fs.readFileSync(process.argv[2],'utf8')))
  .then(value=>console.log(JSON.stringify(value))).catch(error=>{console.error(error.stack);process.exitCode=1;});
