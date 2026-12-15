'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const {loadReviewedCorrectionContext}=require('./load-reviewed-correction-context.cjs');
const {attachReviewedProposal}=require('../../lib/server/reviewed-proposal-event-attachment');
const {contentId}=require('../../lib/storylines/phase0-analysis');
const {saveExclusive}=require('./run-metsera-output-pilot.cjs');
async function prepare(config){
 const pins={},sha=f=>crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
 const read=f=>{f=path.resolve(f);pins[f]=sha(f);return JSON.parse(fs.readFileSync(f));};
 const basis=read(path.join(config.extension_directory,'basis.json')),extension=read(path.join(config.extension_directory,'extension.json'));
 const priorHashes=read(path.join(config.extension_directory,'input-hashes.json'));
 const review=read(config.review_file);assert.equal(contentId('proposal-event-attachment-review',review),config.expected_review_id);
 const checked=await loadReviewedCorrectionContext(basis);
 const attached=attachReviewedProposal({extension,fact_account:basis.fact_account,source_account:basis.source_account,
  draft_correction_input:checked.basis.draft_correction_input,review,expected_review_id:config.expected_review_id});
 const verify=()=>{checked.verify();for(const [f,h]of Object.entries({...priorHashes,...pins}))assert.equal(sha(f),h);};verify();
 const destination=path.resolve(config.destination);assert(destination.startsWith(path.resolve(__dirname,'../../.extract-runs')+path.sep)&&!fs.existsSync(destination));
 fs.mkdirSync(destination,{mode:0o700});
 const next={...basis,event_account:attached.event_account,meeting_anchors:attached.meeting_anchors,changed_event_ids:attached.changed_event_ids,new_event_ids:[]};
 for(const [name,value]of Object.entries({config,basis:next,extension:attached,'input-hashes':{...priorHashes,...pins,...checked.input_hashes}}))saveExclusive(path.join(destination,name+'.json'),value);
 verify();return{attachment_id:attached.attachment_id,event_count:attached.event_account.events.length,changed_event_ids:attached.changed_event_ids,provider_calls:0};
}
module.exports={prepare};
if(require.main===module)prepare(JSON.parse(fs.readFileSync(process.argv[2]))).then(r=>console.log(JSON.stringify(r))).catch(e=>{console.error(e.stack);process.exitCode=1;});
