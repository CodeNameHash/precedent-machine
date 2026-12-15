'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),assert=require('node:assert/strict');
const {contentId}=require('../../lib/storylines/phase0-analysis');
const {loadReviewedCorrectionContext}=require('./load-reviewed-correction-context.cjs');
async function prepare(config){
 const root=path.resolve(__dirname,'../..'),hashes={};
 const hash=f=>crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
 const read=f=>{const file=path.resolve(f);assert(fs.realpathSync(file).startsWith(path.join(root,'.extract-runs')+path.sep));hashes[file]=hash(file);return JSON.parse(fs.readFileSync(file));};
 const basis=read(config.original_basis_file),prior=read(config.original_rebind_file),application=read(path.join(config.selection_directory,'application.json'));assert.deepEqual(prior.event_account,basis.event_account);
 const old=await loadReviewedCorrectionContext(basis),current=await loadReviewedCorrectionContext({source_account:application.source_account,fact_account:application.fact_account,correction_selection_directory:config.selection_directory});
 const body={schema:'checked-rebound-event-preparation/1',event_account:prior.event_account,event_draft:prior.event_draft,meeting_anchors:prior.meeting_anchors,membership_links:prior.membership_links,assessments:prior.assessments,
  original_rebind_file:path.resolve(config.original_rebind_file),original_rebind_sha256:hashes[path.resolve(config.original_rebind_file)]};
 const original_preparation={preparation_id:contentId('combined-reviewed-grouping-packet-preparation',body),...body};
 const result=require('../../lib/server/reference-only-member-rebind').rebindReferenceOnlyMember({original_fact_account:basis.fact_account,original_source_account:basis.source_account,original_preparation,expected_preparation_id:original_preparation.preparation_id,original_draft_correction_input:old.basis.draft_correction_input,fact_account:application.fact_account,draft_correction_input:current.basis.draft_correction_input});
 assert.deepEqual(result.changed_event_ids,config.expected_changed_event_ids);assert.deepEqual(result.new_event_ids,[]);
 const next={...basis,source_account:application.source_account,fact_account:application.fact_account,event_account:result.event_account,meeting_anchors:result.meeting_anchors,correction_selection_directory:path.resolve(config.selection_directory),changed_event_ids:result.changed_event_ids,generated_reading_ready:false};
 const verify=()=>{old.verify();current.verify();for(const [file,sha]of Object.entries(hashes))assert.equal(hash(file),sha);};
 const destination=path.resolve(config.destination);assert(destination.startsWith(path.join(root,'.extract-runs')+path.sep)&&!fs.existsSync(destination));verify();fs.mkdirSync(destination,{mode:0o700});
 for(const [key,value]of Object.entries({config,extension:result,basis:next,original_preparation,'input-hashes':{...hashes,...old.input_hashes,...current.input_hashes}}))fs.writeFileSync(path.join(destination,key+'.json'),JSON.stringify(value,null,2)+'\n',{flag:'wx',mode:0o600});verify();
 return {changed_event_ids:result.changed_event_ids,event_count:result.event_account.events.length,provider_calls:0};
}
module.exports={prepare};
if(require.main===module)prepare(JSON.parse(fs.readFileSync(process.argv[2]))).then(r=>console.log(JSON.stringify(r))).catch(e=>{console.error(e.stack);process.exitCode=1;});
