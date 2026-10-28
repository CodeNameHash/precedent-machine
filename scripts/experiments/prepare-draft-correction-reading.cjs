'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const {prepareDraftCorrectionSource}=require('./prepare-draft-correction-source.cjs');
const {createDraftCorrectionContext}=require('../../lib/server/draft-correction-selection');
const {rebindDraftCorrectionEvents}=require('../../lib/server/draft-correction-event-rebind');
const {buildCombinedReadingGenerationRequest}=require('../../lib/server/combined-reading-generation');
const {buildCombinedReferenceLimitations}=require('../../lib/server/combined-reference-limitations');
const {saveExclusive}=require('./run-metsera-output-pilot.cjs');
const read=file=>JSON.parse(fs.readFileSync(file));
const hash=file=>crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
async function prepare(config){
  const root=path.resolve(__dirname,'../../.extract-runs')+path.sep,destination=path.resolve(config.destination);
  assert(destination.startsWith(root)&&!fs.existsSync(destination));
  const selectionDirectory=path.resolve(config.selection_directory);
  const inputFiles=['config.json','selections.json','application.json','input-hashes.json'].map(name=>path.join(selectionDirectory,name));
  inputFiles.push(path.resolve(config.original_basis_file),path.resolve(config.original_replay_file));
  const input_hashes=Object.fromEntries(inputFiles.map(file=>[file,hash(file)]));
  const savedConfig=read(inputFiles[0]),selections=read(inputFiles[1]);
  const originalHashes=read(path.join(selectionDirectory,'input-hashes.json'));
  for(const [file,digest]of Object.entries(originalHashes))assert.equal(hash(file),digest);
  const prepared=await prepareDraftCorrectionSource({product_directory:savedConfig.product_directory,
    selected_audit:savedConfig.selected_audit,selections,source_review_ids:selections.map(row=>row.source_review_id)});
  assert.deepEqual(prepared.application,read(path.join(selectionDirectory,'application.json')));
  const checked_input={base_input:prepared.base_input,selections,source_review_ids:selections.map(row=>row.source_review_id)};
  const context=createDraftCorrectionContext(checked_input),basis=read(config.original_basis_file),replay=read(config.original_replay_file);
  const rebound=rebindDraftCorrectionEvents({original_fact_account:basis.fact_account,original_source_account:basis.source_account,
    original_replay:replay,expected_replay_id:config.expected_replay_id,
    fact_account:prepared.application.fact_account,draft_correction_input:context});
  assert.equal(rebound.changed_event_ids.length,1,'ONE_TARGETED_EVENT_REQUIRED');
  const source_units=prepared.bundle.bundle.source_units.map((row,index)=>({...row,index}));
  const reference_limitations=buildCombinedReferenceLimitations({snapshot:prepared.base_input.snapshot,
    fact_account:prepared.application.fact_account,source_units,canonical_bytes:prepared.base_input.canonical_bytes,draft_correction_input:context});
  const request=buildCombinedReadingGenerationRequest({source_account:prepared.application.source_account,
    fact_account:prepared.application.fact_account,event_account:rebound.event_account,source_units,
    canonical_bytes:prepared.base_input.canonical_bytes,event_ids:rebound.changed_event_ids,reference_limitations});
  const preparation={schema:'draft-correction-targeted-reading/1',source_account:prepared.application.source_account,
    fact_account:prepared.application.fact_account,event_account:rebound.event_account,meeting_anchors:rebound.meeting_anchors,
    membership_links:rebound.membership_links,assessments:rebound.assessments,assessment_rebinds:rebound.assessment_rebinds,
    selected_bid_reference_policy:rebound.event_account.selected_bid_reference_policy,
    source_origin_snapshot:prepared.base_input.snapshot,reference_limitations,
    source_audit_handoff:prepared.source_audit_holds,selected_replay_id:replay.replay_id,
    changed_event_ids:rebound.changed_event_ids,batches:{requests:[request],coverage:{prepared_event_count:1,request_count:1}},
    unchanged_event_count:rebound.event_account.events.length-1,provider_calls:0,fact_acceptance:false,publication:false};
  for(const [file,digest]of Object.entries({...originalHashes,...input_hashes}))assert.equal(hash(file),digest);
  fs.mkdirSync(destination,{mode:0o700});
  saveExclusive(path.join(destination,'config.json'),config);saveExclusive(path.join(destination,'preparation.json'),preparation);
  const receipt={schema:'draft-correction-targeted-reading-preparation/1',input_hashes:{...originalHashes,...input_hashes},
    preparation_sha256:hash(path.join(destination,'preparation.json')),request_id:request.request_id,
    request_bytes:Buffer.byteLength(JSON.stringify(request)),event_ids:request.event_ids,
    unchanged_event_count:preparation.unchanged_event_count,original_outputs_changed:false,provider_calls:0,
    fact_acceptance:false,publication:false};
  saveExclusive(path.join(destination,'receipt.json'),receipt);return receipt;
}
module.exports={prepare};
if(require.main===module)prepare(read(process.argv[2])).then(value=>console.log(JSON.stringify(value)))
  .catch(error=>{console.error(error.stack);process.exitCode=1;});
