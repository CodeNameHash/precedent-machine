'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const {verifyFreeze}=require('./run-metsera-grouping-packet.cjs');
const {saveExclusive}=require('./run-metsera-output-pilot.cjs');
const {prepareFromSelectedReplay}=require('./prepare-reviewed-grouping-reading.cjs');
const {createSavedStorylineReadScopeReader}=require('../../lib/server/storyline-read-scope');
const {loadLocalSourceBundle}=require('../../lib/storylines/local-source-bundle');
const read=file=>JSON.parse(fs.readFileSync(file));
const sha=file=>crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
async function prepare({completion_file,replay_file,product_directory,selected_audit_file,destination}){
  const root=path.resolve(__dirname,'../..'),extract=path.join(root,'.extract-runs')+path.sep;
  for(const value of [completion_file,replay_file,product_directory,selected_audit_file,destination])assert(path.resolve(value).startsWith(extract));
  assert(!fs.existsSync(destination));
  const inputHashes={};
  for(const file of [completion_file,replay_file,selected_audit_file])inputHashes[path.resolve(file)]=sha(file);
  const completion=read(completion_file);
  const packets=completion.packets.map(row=>{
    const dir=path.resolve(root,row.directory);assert(dir.startsWith(extract));
    const checked=verifyFreeze(dir,{require_current_code:false});
    for(const name of fs.readdirSync(dir)){const file=path.join(dir,name);if(fs.statSync(file).isFile())inputHashes[file]=sha(file);}
    return {packet_input:checked.packet_input,request:checked.request,
      validation:read(path.join(dir,fs.existsSync(path.join(dir,'converted-validation.json'))?'converted-validation.json':'validation.json')),
      source_review:read(path.join(dir,'source-review.json'))};
  });
  const first=path.resolve(root,completion.packets[0].directory),snapshot=read(path.join(first,'original-snapshot.json'));
  const scope=packets[0].packet_input.fact_account.source_binding.read_scope;
  const reader=createSavedStorylineReadScopeReader({directory:path.resolve(product_directory),reviewStore:{readByStorylineReleaseId:async()=>null},
    pinnedSnapshot:{...scope,analysis_snapshot_id:snapshot.analysis_snapshot_id}});
  const read_scope=await reader.read(scope),source=loadLocalSourceBundle({directory:path.resolve(product_directory)});
  const result=prepareFromSelectedReplay({packets,selected_replay:read(replay_file),canonical_bytes:source.readCanonicalBytes(),
    source_units:source.bundle.source_units,source_audit_input:{directory:path.resolve(product_directory),selectedAudit:read(selected_audit_file),
      fact_inputs:{snapshot,read_scope,ordered_background_directory:path.resolve(product_directory),
        evidence_catalog:await reader.readAllEvidence(scope,{before_bytes:0,after_bytes:0})}}});
  for(const [file,hash]of Object.entries(inputHashes))assert.equal(sha(file),hash,file);
  const runtimeHashes=Object.fromEntries(Object.keys(require.cache).map(file=>[file,sha(file)]));
  fs.mkdirSync(destination,{mode:0o700});
  saveExclusive(path.join(destination,'preparation.json'),result);
  saveExclusive(path.join(destination,'receipt.json'),{schema:'selected-ownership-reading-preparation/1',
    input_hashes:inputHashes,runtime_hashes:runtimeHashes,preparation_sha256:sha(path.join(destination,'preparation.json')),
    source_bundle_id:source.bundle.bundle_id,source_audit_receipt_id:result.source_audit_handoff.receipt_id,
    original_event_count:result.batches.coverage.event_count+result.held_events.length,
    generated_event_count:0,prepared_event_count:result.batches.coverage.prepared_event_count,
    held_event_count:result.held_events.length,coverage:result.coverage,provider_calls:0,
    fact_acceptance:false,qualification:false,publication:false});
  return {directory:destination,coverage:result.batches.coverage,held_events:result.held_events.length,provider_calls:0};
}
module.exports={prepare};
if(require.main===module)prepare(read(process.argv[2])).then(value=>console.log(JSON.stringify(value))).catch(error=>{console.error(error.stack);process.exitCode=1;});
