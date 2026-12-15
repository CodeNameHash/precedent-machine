'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),{createHash}=require('node:crypto');
const read=file=>JSON.parse(fs.readFileSync(file)),hash=file=>createHash('sha256').update(fs.readFileSync(file)).digest('hex');
async function prepare(config){
  const root=path.resolve(__dirname,'../..'),destination=path.resolve(config.destination);
  assert(destination.startsWith(path.join(root,'.extract-runs')+path.sep)&&!fs.existsSync(destination));
  const directory=path.resolve(config.selection_directory);
  const files=['config.json','selections.json','application.json','receipt.json','input-hashes.json'].map(name=>path.join(directory,name));
  files.push(path.resolve(config.original_basis_file),path.resolve(config.original_preparation_file));
  const input_hashes={...read(path.join(directory,'input-hashes.json')),
    ...Object.fromEntries(files.map(file=>[file,hash(file)]))};
  const verify=()=>{for(const [file,digest]of Object.entries(input_hashes))assert.equal(hash(file),digest);};verify();
  const saved=read(files[0]),selections=read(files[1]),original=read(config.original_basis_file),prior=read(config.original_preparation_file);
  const source_review_ids=saved.selections?saved.selections.map(row=>row.source_review_id):[saved.expected_review_id];
  assert.deepEqual(source_review_ids,selections.map(row=>row.source_review_id));
  const prepared=await require('./prepare-draft-correction-source.cjs').prepareDraftCorrectionSource({
    product_directory:saved.product_directory,selected_audit:saved.selected_audit,selections,
    source_review_ids});
  assert.deepEqual(prepared.application,read(path.join(directory,'application.json')));
  const context=require('../../lib/server/draft-correction-selection').createDraftCorrectionContext({
    base_input:prepared.base_input,selections,source_review_ids});
  const rebound=require('../../lib/server/isolated-anchor-correction-rebind').rebindIsolatedAnchorCorrections({
    original_fact_account:original.fact_account,original_source_account:original.source_account,
    original_preparation:prior,expected_preparation_id:config.expected_preparation_id,
    fact_account:prepared.application.fact_account,draft_correction_input:context});
  assert.deepEqual([...rebound.changed_event_ids].sort(),[...config.expected_changed_event_ids].sort());
  const source_units=prepared.bundle.bundle.source_units.map((row,index)=>({...row,index}));
  const reference_limitations=require('../../lib/server/combined-reference-limitations').buildCombinedReferenceLimitations({
    snapshot:prepared.base_input.snapshot,fact_account:prepared.application.fact_account,source_units,
    canonical_bytes:prepared.base_input.canonical_bytes,draft_correction_input:context});
  const request=require('../../lib/server/combined-reading-generation').buildCombinedReadingGenerationRequest({
    source_account:prepared.application.source_account,fact_account:prepared.application.fact_account,
    event_account:rebound.event_account,source_units,canonical_bytes:prepared.base_input.canonical_bytes,
    event_ids:rebound.changed_event_ids,reference_limitations});
  const preparation={schema:'isolated-anchor-targeted-reading/1',source_account:prepared.application.source_account,
    fact_account:prepared.application.fact_account,event_account:rebound.event_account,meeting_anchors:rebound.meeting_anchors,
    membership_links:rebound.membership_links,assessments:rebound.assessments,
    selected_bid_reference_policy:rebound.event_account.selected_bid_reference_policy,
    source_origin_snapshot:prepared.base_input.snapshot,source_units,reference_limitations,
    source_audit_handoff:prepared.source_audit_holds,selected_replay_id:config.expected_preparation_id,
    correction_selection_directory:directory,changed_event_ids:rebound.changed_event_ids,
    batches:{requests:[request],coverage:{prepared_event_count:rebound.changed_event_ids.length,request_count:1}},
    unchanged_event_count:rebound.event_account.events.length-rebound.changed_event_ids.length,
    provider_calls:0,fact_acceptance:false,publication:false};
  verify();fs.mkdirSync(destination,{mode:0o700});
  const save=require('./run-metsera-output-pilot.cjs').saveExclusive;
  save(path.join(destination,'config.json'),config);save(path.join(destination,'preparation.json'),preparation);
  save(path.join(destination,'rebind.json'),rebound);
  const receipt={schema:'isolated-anchor-reading-preparation/1',input_hashes,
    preparation_sha256:hash(path.join(destination,'preparation.json')),request_id:request.request_id,
    request_bytes:Buffer.byteLength(JSON.stringify(request)),event_ids:request.event_ids,
    unchanged_event_count:preparation.unchanged_event_count,provider_calls:0,fact_acceptance:false,publication:false};
  save(path.join(destination,'receipt.json'),receipt);verify();return receipt;
}
module.exports={prepare};
if(require.main===module)prepare(read(process.argv[2])).then(value=>console.log(JSON.stringify(value)))
  .catch(error=>{console.error(error.stack);process.exitCode=1;});
