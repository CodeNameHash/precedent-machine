'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const {contentId}=require('../../lib/storylines/phase0-analysis');
async function prepare(config){
  assert(!fs.existsSync(config.destination));const pins={},hash=f=>crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
  const read=f=>{pins[f]=hash(f);return JSON.parse(fs.readFileSync(f));};
  const original=read(config.original_basis_file),extension=read(config.original_extension_file);
  assert.deepEqual(original.event_account,extension.event_account);
  const application=read(path.join(config.selection_directory,'application.json'));
  const load=require('./load-reviewed-correction-context.cjs').loadReviewedCorrectionContext;
  const old=await load(original),next=await load({...application,correction_selection_directory:config.selection_directory});
  const body={schema:'checked-rebound-event-preparation/1',event_account:extension.event_account,event_draft:extension.event_draft,
    meeting_anchors:extension.meeting_anchors,membership_links:extension.membership_links,assessments:extension.assessments,
    original_extension_file:config.original_extension_file,original_extension_sha256:pins[config.original_extension_file]};
  const prior={...body,preparation_id:contentId('combined-reviewed-grouping-packet-preparation',body)};
  const input={original_fact_account:original.fact_account,original_source_account:original.source_account,original_preparation:prior,
    expected_preparation_id:prior.preparation_id,original_draft_correction_input:old.basis.draft_correction_input,
    fact_account:application.fact_account,draft_correction_input:next.basis.draft_correction_input};
  assert(config.context_bound===undefined||typeof config.context_bound==='boolean');
  const rebind=config.context_bound
    ?require('../../lib/server/context-bound-anchor-correction-rebind').rebindContextBoundAnchorCorrection
    :require('../../lib/server/isolated-anchor-correction-rebind').rebindIsolatedAnchorCorrections;
  const rebound=rebind(input);assert.deepEqual(rebound.changed_event_ids,config.expected_changed_event_ids);
  assert.throws(()=>rebind({...input,original_draft_correction_input:{}}));
  const tampered=structuredClone(prior);tampered.event_draft.events.find(e=>e.anchor.record_ref.occurrence_id===config.expected_changed_event_ids[0]).context.push({record_ref:{record_id:'foreign'}});
  assert.throws(()=>rebind({...input,original_preparation:tampered}));
  const selectionConfig=read(path.join(config.selection_directory,'config.json'));
  const bundle=require('../../lib/storylines/local-source-bundle').loadLocalSourceBundle({directory:selectionConfig.product_directory});
  const canonical_bytes=bundle.readCanonicalBytes(),source_units=bundle.bundle.source_units.map((row,index)=>({...row,index}));
  const reference_limitations=require('../../lib/server/combined-reference-limitations').buildCombinedReferenceLimitations({snapshot:original.source_origin_snapshot,fact_account:application.fact_account,source_units,canonical_bytes,draft_correction_input:next.basis.draft_correction_input});
  const request=require('../../lib/server/combined-reading-generation').buildCombinedReadingGenerationRequest({source_account:application.source_account,fact_account:application.fact_account,event_account:rebound.event_account,source_units,canonical_bytes,event_ids:rebound.changed_event_ids,reference_limitations});
  const preparation={schema:config.context_bound?'reviewed-context-bound-anchor-reading/1':'reviewed-isolated-anchor-reading/1',source_account:application.source_account,fact_account:application.fact_account,event_account:rebound.event_account,
    meeting_anchors:rebound.meeting_anchors,source_origin_snapshot:original.source_origin_snapshot,correction_selection_directory:config.selection_directory,
    reference_limitations,source_audit_handoff:read(path.join(config.selection_directory,'source-audit-holds.json')),selected_replay_id:prior.preparation_id,
    targeted_event_ids:rebound.changed_event_ids,changed_event_ids:rebound.changed_event_ids,
    batches:{requests:[request],coverage:{prepared_event_count:rebound.changed_event_ids.length,request_count:1}},
    unchanged_event_count:rebound.event_account.events.length-rebound.changed_event_ids.length,provider_calls:0,fact_acceptance:false,publication:false};
  const verify=()=>{old.verify();next.verify();for(const [f,h]of Object.entries(pins))assert.equal(hash(f),h);};verify();
  fs.mkdirSync(config.destination,{mode:0o700});const save=require('./run-metsera-output-pilot.cjs').saveExclusive;
  for(const [name,value]of Object.entries({config,preparation,rebind:rebound}))save(path.join(config.destination,name+'.json'),value);
  const receipt={schema:'reviewed-isolated-anchor-reading-preparation/1',input_hashes:{...pins,...old.input_hashes,...next.input_hashes},preparation_sha256:hash(path.join(config.destination,'preparation.json')),
    request_id:request.request_id,request_bytes:Buffer.byteLength(JSON.stringify(request)),event_ids:request.event_ids,unchanged_event_count:preparation.unchanged_event_count,provider_calls:0,fact_acceptance:false};
  save(path.join(config.destination,'receipt.json'),receipt);verify();return {request_id:request.request_id,bytes:receipt.request_bytes,event_ids:request.event_ids,unchanged:receipt.unchanged_event_count};
}
module.exports={prepare};
if(require.main===module)prepare(JSON.parse(fs.readFileSync(process.argv[2]))).then(x=>console.log(JSON.stringify(x))).catch(e=>{console.error(e.stack);process.exitCode=1;});
