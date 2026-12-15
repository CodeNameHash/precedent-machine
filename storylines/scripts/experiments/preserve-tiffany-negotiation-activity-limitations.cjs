'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const {contentId}=require('../../lib/storylines/phase0-analysis');
async function prepare(){
 const root=path.resolve(__dirname,'../..'),at=n=>path.join(root,'.extract-runs',n),pins={},read=f=>{const bytes=fs.readFileSync(f);pins[f]=crypto.createHash('sha256').update(bytes).digest('hex');return JSON.parse(bytes);};
 const input=at('tiffany-negotiation-activity-ordered-reading-20261019'),saved=read(path.join(input,'basis.json')),reading=read(path.join(input,'reading.json')),prior=read(at('tiffany-nov21-clean-reading-20261019/reading.json')),priorReview=read(at('tiffany-nov21-clean-reading-20261019/review.json'));
 const {review_id,...oldBody}=priorReview;assert.equal(review_id,contentId('reading-limitation-review',oldBody));
 const checked=await require('./load-reviewed-correction-context.cjs').loadReviewedCorrectionContext(saved),basis=checked.basis;
 const normalise=v=>typeof v==='string'&&['combined-event-claim:','combined-fact-account:','combined-event-membership:'].some(prefix=>v.startsWith(prefix))?v.slice(0,v.indexOf(':'))+':ACCOUNT_BOUND_ID':Array.isArray(v)?v.map(normalise):v&&typeof v==='object'?Object.fromEntries(Object.entries(v).map(([k,x])=>[k,normalise(x)])):v;
 const items=priorReview.items.map(item=>{const layout=basis.layout.events.find(e=>e.event_id===item.event_id),event=basis.event_account.events.find(e=>e.event_id===item.event_id),ids=new Set(layout.claims.filter(c=>c.card_role!=='NONE').map(c=>c.claim_id)),claims=event.claims.filter(c=>ids.has(c.claim_id));assert.deepEqual(layout.reading_limitations,item.original);assert.deepEqual(normalise(claims),normalise(item.summary_claims));return {...item,summary_claims:claims};});
 const body={...oldBody,event_account_id:basis.event_account.event_account_id,original_generations_id:contentId('reading-original-generations',basis.original_generations),items},review={...body,review_id:contentId('reading-limitation-review',body)};
 const result=require('../../lib/server/combined-reading-limitation-review').applyReadingLimitationReview({basis,reading,review});assert.deepEqual(normalise(result.reading.draft.events),normalise(prior.draft.events));assert.equal(result.reading.draft.events.length,192);
 const verify=()=>{checked.verify();for(const[f,h]of Object.entries(pins))assert.equal(crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex'),h);};verify();
 const destination=at('tiffany-negotiation-activity-clean-reading-20261019');assert(!fs.existsSync(destination));fs.mkdirSync(destination,{mode:0o700});delete result.basis.draft_correction_input;
 for(const[name,value]of Object.entries({...result,receipt:{schema:'unchanged-reading-limitations-rebind/1',input_hashes:pins,prior_review_id:review_id,review_id:review.review_id,unchanged_event_count:192,provider_calls:0,human_acceptance:false,publication:false}}))require('./run-metsera-output-pilot.cjs').saveExclusive(path.join(destination,name+'.json'),value);verify();return {destination,revision:result.reading.revision,unchanged_event_count:192};
}
module.exports={prepare};if(require.main===module)prepare().then(r=>console.log(JSON.stringify(r))).catch(e=>{console.error(e.stack);process.exitCode=1;});
