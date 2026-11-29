'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),assert=require('node:assert/strict');
const {contentId}=require('../../lib/storylines/phase0-analysis');
const {loadReviewedCorrectionContext}=require('./load-reviewed-correction-context.cjs');
async function prepare(){
 const root=path.resolve(__dirname,'../..'),at=n=>path.join(root,'.extract-runs',n),pins={};
 const hash=f=>crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
 const read=f=>{pins[f]=hash(f);return JSON.parse(fs.readFileSync(f));};
 const dir=at('tiffany-negotiation-decision-extension-20261019'),basis=read(path.join(dir,'basis.json')),extension=read(path.join(dir,'extension.json'));
 const context=await loadReviewedCorrectionContext(basis),facts=basis.fact_account;
 const event=extension.event_account.events.find(e=>e.event_id==='occurrence:867e034a219da3c79cd3f2c44323bf17decb9b199a247c38fb6d9f501c46124e');assert(event);
 const record=facts.records.find(r=>r.draft_correction_lineage?.original_record_ref.record_id==='candidate:e42d7191353d492d2a8ead262bcb55042cb81484859d0f64826c1bb1eaa6b3a6');assert(record);
 const member=event.members.find(m=>facts.records.find(r=>r.record_ref.record_id===m.record_ref.record_id)?.draft_correction_lineage?.original_record_ref.record_id==='candidate:b79fcecee26117463f3c1a0492e6b05f66bcbb867394fe3b2e958ead21e789d8');assert(member);
 const body={schema:'reviewed-negotiation-context/1',fact_account_id:facts.account_id,event_account_id:extension.event_account.event_account_id,event_id:event.event_id,anchor:event.anchor,member,record:{record_ref:record.record_ref,evidence_span_ids:record.selected_evidence_span_ids},rationale:'The October 24 Board instruction expressly refers to the October 23 $131.50 negotiating position. The exact prior quotation preserves its fourth-quarter-dividend pairing. This is context for the Board instruction, not a bidder offer, new event or agreed settlement. The instruction continues litigation.',reviewer_kind:'AGENT_SOURCE_REVIEW',human_acceptance:false};
 const review={review_id:contentId('reviewed-negotiation-context',body),...body};
 const result=require('../../lib/server/reviewed-negotiation-context-extension').extendReviewedNegotiationContext({extension,fact_account:facts,draft_correction_input:context.basis.draft_correction_input,review,expected_review_id:review.review_id});
 const verify=()=>{context.verify();for(const [file,sha]of Object.entries(pins))assert.equal(hash(file),sha);};
 const destination=at('tiffany-negotiation-context-extension-20261019');assert(!fs.existsSync(destination));verify();fs.mkdirSync(destination,{mode:0o700});
 for(const [name,value]of Object.entries({extension:result,basis:{...basis,event_account:result.event_account,meeting_anchors:result.meeting_anchors},review,'input-hashes':{...pins,...context.input_hashes}}))fs.writeFileSync(path.join(destination,name+'.json'),JSON.stringify(value,null,2)+'\n',{flag:'wx',mode:0o600});verify();
 console.log(JSON.stringify({event_count:result.event_account.events.length,changed_event_ids:result.changed_event_ids,deferred_record_ids:result.deferred_record_ids,provider_calls:0}));
}
if(require.main===module)prepare().catch(e=>{console.error(e.stack);process.exitCode=1;});
module.exports={prepare};
