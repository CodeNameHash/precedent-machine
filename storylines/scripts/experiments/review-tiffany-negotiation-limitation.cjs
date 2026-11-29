'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),assert=require('node:assert/strict');
const {contentId}=require('../../lib/storylines/phase0-analysis');
async function prepare(){
 const root=path.resolve(__dirname,'../..'),at=n=>path.join(root,'.extract-runs',n),input=at('tiffany-negotiation-ordered-reading-20261019'),pins={},hash=f=>crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
 const read=f=>{pins[f]=hash(f);return JSON.parse(fs.readFileSync(f));},saved=read(path.join(input,'basis.json')),reading=read(path.join(input,'reading.json'));
 const checked=await require('./load-reviewed-correction-context.cjs').loadReviewedCorrectionContext(saved),basis=checked.basis,event_id='occurrence:867e034a219da3c79cd3f2c44323bf17decb9b199a247c38fb6d9f501c46124e';
 const layout=basis.layout.events.find(e=>e.event_id===event_id),event=basis.event_account.events.find(e=>e.event_id===event_id);assert(layout&&event);
 const original=layout.reading_limitations;assert.equal(original.length,3);assert.equal(original[2],'Record ref0227 cites only a retrospective reference to the October 24 meeting. It does not support a separate meeting or any post-meeting action.');
 const summaryIds=new Set(layout.claims.filter(c=>c.card_role!=='NONE').map(c=>c.claim_id));
 const body={schema:'reading-limitation-review/1',event_account_id:basis.event_account.event_account_id,original_generations_id:contentId('reading-original-generations',basis.original_generations),reviewer_kind:'AGENT_SOURCE_REVIEW',human_review:'NOT_REVIEWED',fact_acceptance:false,items:[{event_id,original,replacement:original.slice(0,2),summary_claims:event.claims.filter(c=>summaryIds.has(c.claim_id)),rationale:'Remove only the internal record-label explanation about a retrospective reference already attached to this same meeting. It supplies no additional occurrence or substantive action. The two substantive limitations remain unchanged: undisclosed reasons/advice and unknown proposal originator, payment form and dividend amount. No source record, evidence, check or generated output is removed.'}]};
 const review={...body,review_id:contentId('reading-limitation-review',body)},result=require('../../lib/server/combined-reading-limitation-review').applyReadingLimitationReview({basis,reading,review});
 assert.deepEqual(result.basis.fact_account,basis.fact_account);assert.deepEqual(result.basis.event_account,basis.event_account);assert.equal(result.reading.draft.events.length,192);
 const verify=()=>{checked.verify();for(const [f,h]of Object.entries(pins))assert.equal(hash(f),h);};verify();
 const dir=at('tiffany-negotiation-clean-reading-20261019');assert(!fs.existsSync(dir));fs.mkdirSync(dir,{mode:0o700});delete result.basis.draft_correction_input;
 for(const [name,value]of Object.entries({...result,'input-hashes':{...pins,...checked.input_hashes}}))fs.writeFileSync(path.join(dir,name+'.json'),JSON.stringify(value,null,2)+'\n',{flag:'wx',mode:0o600});verify();
 return {revision:result.reading.revision,removed_redundant_limitations:1,remaining_substantive_limitations:2,provider_calls:0};
}
module.exports={prepare};if(require.main===module)prepare().then(r=>console.log(JSON.stringify(r))).catch(e=>{console.error(e.stack);process.exitCode=1;});
