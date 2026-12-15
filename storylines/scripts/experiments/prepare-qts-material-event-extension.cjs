'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),assert=require('node:assert/strict');
const {loadReviewedCorrectionContext}=require('./load-reviewed-correction-context.cjs');
const {extendDraftCorrectionEvents}=require('../../lib/server/extend-draft-correction-events');
const root=path.resolve(__dirname,'../..'),dir=path.join(root,'.extract-runs');
async function prepare({destination_name='qts-material-event-extension-20261019',selection_name='qts-selected-draft-corrections-20261019-v6'}={}){
 assert(/^[a-z0-9-]+$/.test(destination_name)&&/^[a-z0-9-]+$/.test(selection_name));
 const destination=path.join(dir,destination_name);assert(!fs.existsSync(destination));
 const paths=['qts-corrected-generated-reading-20261019/basis.json',selection_name+'/application.json',
  'qts-corrected-grouping-preparation-20261019-v3-execution/packet-10/reviewed-preparation.json'].map(p=>path.join(dir,p));
 const sha=p=>crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex'),hashes=Object.fromEntries(paths.map(p=>[p,sha(p)]));
 const [original_basis,application,original_preparation]=paths.map(p=>JSON.parse(fs.readFileSync(p)));
 const correction_selection_directory=path.join(dir,selection_name);
 const old=await loadReviewedCorrectionContext(original_basis),current=await loadReviewedCorrectionContext({
  source_account:application.source_account,fact_account:application.fact_account,correction_selection_directory});
 const extension=extendDraftCorrectionEvents({original_fact_account:original_basis.fact_account,original_source_account:original_basis.source_account,
  original_preparation,expected_preparation_id:original_preparation.preparation_id,
  original_draft_correction_input:old.basis.draft_correction_input,fact_account:application.fact_account,draft_correction_input:current.basis.draft_correction_input});
 const verify=()=>{old.verify();current.verify();for(const [file,hash]of Object.entries(hashes))assert.equal(sha(file),hash);};verify();
 const basis={source_account:application.source_account,fact_account:application.fact_account,event_account:extension.event_account,
  meeting_anchors:extension.meeting_anchors,source_origin_snapshot:original_basis.source_origin_snapshot,
  source_index:original_basis.source_index,layout:original_basis.layout,correction_selection_directory,
  original_reading_basis:paths[0],changed_event_ids:extension.changed_event_ids,new_event_ids:extension.new_event_ids,
  generated_reading_ready:false,human_acceptance:false,publication:false};
 fs.mkdirSync(destination,{mode:0o700});
 for(const [name,value]of Object.entries({extension,basis,'input-hashes':{...hashes,...old.input_hashes,...current.input_hashes}}))
  fs.writeFileSync(path.join(destination,name+'.json'),JSON.stringify(value)+'\n',{flag:'wx',mode:0o600});
 verify();return {destination,extension_id:extension.extension_id,events:extension.event_account.events.length,
  changed_events:extension.changed_event_ids,new_events:extension.new_event_ids,provider_calls:0,generated_reading_ready:false};
}
module.exports={prepare};
if(require.main===module)prepare().then(r=>console.log(JSON.stringify(r))).catch(e=>{console.error(e.stack);process.exitCode=1;});
