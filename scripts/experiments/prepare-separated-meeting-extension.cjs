'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const root=path.resolve(__dirname,'../..'),local=path.join(root,'.extract-runs');
const sha=bytes=>crypto.createHash('sha256').update(bytes).digest('hex');
async function prepare(config){
 const hashes={};const read=file=>{file=path.resolve(file);assert(fs.realpathSync(file).startsWith(local+path.sep));const b=fs.readFileSync(file);hashes[file]=sha(b);return JSON.parse(b);};
 const original=read(config.original_basis_file),application=read(path.join(config.selection_directory,'application.json')),review=read(config.owner_review_file);
 const binding=original.reviewed_grouping_binding;assert.equal(binding.schema,'reviewed-separated-grouping-reading-basis/1');
 const replay=config.original_preparation_file?{preparation:read(config.original_preparation_file)}:
  await require('./prepare-separated-deal-reading.cjs').prepare({...binding.separated_inputs,limits:binding.limits});
 if(config.original_preparation_file)assert.equal(hashes[path.resolve(config.original_preparation_file)],config.original_preparation_sha256);
 assert.equal(replay.preparation.preparation_id,binding.preparation_id);assert.equal(replay.preparation.event_account.events.length,original.event_account.events.length);
 for(const event of original.event_account.events){const prior=replay.preparation.event_account.events.find(e=>e.event_id===event.event_id);assert(prior);
  for(const key of ['anchor','members','context'])assert.deepEqual(prior[key],event[key]);
 }
 const current=await require('./load-reviewed-correction-context.cjs').loadReviewedCorrectionContext({source_account:application.source_account,
  fact_account:application.fact_account,correction_selection_directory:path.resolve(config.selection_directory)});
 const bundle=read(path.join(config.source_directory,'local-source-bundle.json')),store=read(path.join(config.source_directory,'analysis/phase1a-analysis.json'));
 const snapshot=store.snapshots[application.source_account.analysis_snapshot_id];assert(snapshot);
 const canonical_bytes=Buffer.from(bundle.package_document.canonical_utf8_base64,'base64'),source_units=bundle.source_units;
 const extension=require('../../lib/server/extend-draft-correction-events').extendDraftCorrectionEvents({
  original_fact_account:original.fact_account,original_source_account:original.source_account,original_preparation:replay.preparation,
  expected_preparation_id:binding.preparation_id,fact_account:application.fact_account,draft_correction_input:current.basis.draft_correction_input,
  reviewed_meeting_owners:review,expected_meeting_owner_review_id:config.expected_owner_review_id,source_units,canonical_bytes,
  deferred_record_ids:config.deferred_record_ids||[],legacy_material_meeting_members:config.legacy_material_meeting_members||false});
 assert.deepEqual(extension.changed_event_ids,config.expected_changed_event_ids);assert.deepEqual(extension.new_event_ids,[]);
 const reference_limitations=require('../../lib/server/combined-reference-limitations').buildCombinedReferenceLimitations({
  snapshot,fact_account:application.fact_account,source_units:source_units.map((s,index)=>({...s,index})),canonical_bytes,
  draft_correction_input:current.basis.draft_correction_input});
 const request=require('../../lib/server/combined-reading-generation').buildCombinedReadingGenerationRequest({
  source_account:application.source_account,fact_account:application.fact_account,event_account:extension.event_account,
  source_units:source_units.map((s,index)=>({...s,index})),canonical_bytes,event_ids:extension.changed_event_ids,reference_limitations});
 const basis={source_account:application.source_account,fact_account:application.fact_account,event_account:extension.event_account,
  meeting_anchors:extension.meeting_anchors,source_origin_snapshot:snapshot,reference_limitations,source_index:original.source_index,layout:original.layout,
  correction_selection_directory:path.resolve(config.selection_directory),original_reading_basis:path.resolve(config.original_basis_file),
  changed_event_ids:extension.changed_event_ids,new_event_ids:[],generated_reading_ready:false,human_acceptance:false,publication:false};
 const verify=()=>{current.verify();for(const [file,hash]of Object.entries(hashes))assert.equal(sha(fs.readFileSync(file)),hash);};
 const destination=path.resolve(config.destination);assert(destination.startsWith(local+path.sep)&&!fs.existsSync(destination));assert.equal(fs.realpathSync(path.dirname(destination)),path.dirname(destination));
 verify();fs.mkdirSync(destination,{mode:0o700});
 const receipt={schema:'separated-meeting-extension-preparation/1',extension_id:extension.extension_id,request_id:request.request_id,
  request_bytes:Buffer.byteLength(JSON.stringify(request)),changed_event_ids:extension.changed_event_ids,
  unchanged_event_count:original.event_account.events.length-extension.changed_event_ids.length,provider_calls:0,human_acceptance:false,publication:false};
 for(const [name,value]of Object.entries({config,basis,extension,request,receipt,original_preparation:replay.preparation,'input-hashes':{...hashes,...current.input_hashes}}))
  fs.writeFileSync(path.join(destination,name+'.json'),JSON.stringify(value)+'\n',{flag:'wx',mode:0o600});
 verify();return receipt;
}
module.exports={prepare};
if(require.main===module)prepare(JSON.parse(fs.readFileSync(process.argv[2]))).then(r=>console.log(JSON.stringify(r))).catch(e=>{console.error(e.stack);process.exitCode=1;});
