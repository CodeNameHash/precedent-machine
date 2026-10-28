'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),assert=require('node:assert/strict');
const {loadReviewedCorrectionContext}=require('./load-reviewed-correction-context.cjs');
const {extendDraftCorrectionEvents}=require('../../lib/server/extend-draft-correction-events');
const {contentId}=require('../../lib/storylines/phase0-analysis');
const {saveExclusive}=require('./run-metsera-output-pilot.cjs');
async function prepare(config){
 const root=path.resolve(__dirname,'../..'),pins={};
 const hash=file=>crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
 const read=file=>{file=path.resolve(file);assert(fs.realpathSync(file).startsWith(path.join(root,'.extract-runs')+path.sep));pins[file]=hash(file);return JSON.parse(fs.readFileSync(file));};
 const original_basis=read(config.original_basis_file),rebind=read(config.original_rebind_file);
 assert.deepEqual(rebind.event_account,original_basis.event_account);
 const application=read(path.join(config.selection_directory,'application.json'));
 const old=await loadReviewedCorrectionContext(original_basis);
 const current=await loadReviewedCorrectionContext({source_account:application.source_account,fact_account:application.fact_account,correction_selection_directory:config.selection_directory});
 const body={schema:'checked-rebound-event-preparation/1',event_account:rebind.event_account,event_draft:rebind.event_draft,
  meeting_anchors:rebind.meeting_anchors,membership_links:rebind.membership_links,assessments:rebind.assessments,
  original_rebind_file:path.resolve(config.original_rebind_file),original_rebind_sha256:pins[path.resolve(config.original_rebind_file)]};
 const original_preparation={preparation_id:contentId('combined-reviewed-grouping-packet-preparation',body),...body};
 let reviewedOwnerInput={};
 if(config.meeting_owner_review_file){
  const review=read(config.meeting_owner_review_file),selectedConfig=read(path.join(config.selection_directory,'config.json'));
  const bundle=require('../../lib/storylines/local-source-bundle').loadLocalSourceBundle({directory:selectedConfig.product_directory});
  reviewedOwnerInput={reviewed_meeting_owners:review,expected_meeting_owner_review_id:config.expected_meeting_owner_review_id,
   source_units:bundle.bundle.source_units,canonical_bytes:bundle.readCanonicalBytes()};
 }
 const extension=extendDraftCorrectionEvents({original_fact_account:original_basis.fact_account,original_source_account:original_basis.source_account,
  original_preparation,expected_preparation_id:original_preparation.preparation_id,original_draft_correction_input:old.basis.draft_correction_input,
  fact_account:application.fact_account,draft_correction_input:current.basis.draft_correction_input,
  legacy_material_meeting_members:config.legacy_material_meeting_members??false,
  deferred_record_ids:config.deferred_record_ids??[],...reviewedOwnerInput});
 assert.deepEqual([...extension.changed_event_ids].sort(),[...config.expected_changed_event_ids].sort());
 assert.deepEqual([...extension.new_event_ids].sort(),[...config.expected_new_event_ids].sort());
 const verify=()=>{old.verify();current.verify();for(const [file,digest]of Object.entries(pins))assert.equal(hash(file),digest);};
 const destination=path.resolve(config.destination);assert(destination.startsWith(path.join(root,'.extract-runs')+path.sep)&&!fs.existsSync(destination));
 const basis={source_account:application.source_account,fact_account:application.fact_account,event_account:extension.event_account,
  meeting_anchors:extension.meeting_anchors,source_origin_snapshot:original_basis.source_origin_snapshot,
  source_index:original_basis.source_index,layout:original_basis.layout,correction_selection_directory:path.resolve(config.selection_directory),
  original_reading_basis:path.resolve(config.original_basis_file),changed_event_ids:extension.changed_event_ids,new_event_ids:extension.new_event_ids,
  generated_reading_ready:false,human_acceptance:false,publication:false};
 verify();fs.mkdirSync(destination,{mode:0o700});
 for(const [name,value]of Object.entries({config,extension,basis,original_preparation,'input-hashes':{...pins,...old.input_hashes,...current.input_hashes}}))saveExclusive(path.join(destination,name+'.json'),value);
 verify();return{extension_id:extension.extension_id,changed_event_ids:extension.changed_event_ids,provider_calls:0};
}
module.exports={prepare};
if(require.main===module)prepare(JSON.parse(fs.readFileSync(process.argv[2]))).then(r=>console.log(JSON.stringify(r))).catch(e=>{console.error(e.stack);process.exitCode=1;});
