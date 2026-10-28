'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),assert=require('node:assert/strict');
const {contentId}=require('../../lib/storylines/phase0-analysis');
async function prepare(){
 const root=path.resolve(__dirname,'../..'),at=n=>path.join(root,'.extract-runs',n),input=at('tiffany-nov21-ordered-reading-20261019'),pins={},hash=f=>crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
 const read=f=>{pins[f]=hash(f);return JSON.parse(fs.readFileSync(f));},saved=read(path.join(input,'basis.json')),reading=read(path.join(input,'reading.json'));
 const checked=await require('./load-reviewed-correction-context.cjs').loadReviewedCorrectionContext(saved),basis=checked.basis;
 const item=(event_id,transform,rationale)=>{
  const layout=basis.layout.events.find(e=>e.event_id===event_id),event=basis.event_account.events.find(e=>e.event_id===event_id);assert(layout&&event);
  const summaryIds=new Set(layout.claims.filter(c=>c.card_role!=='NONE').map(c=>c.claim_id));
  return {event_id,original:layout.reading_limitations,replacement:transform(layout.reading_limitations),summary_claims:event.claims.filter(c=>summaryIds.has(c.claim_id)),rationale};
 };
 const items=[item('occurrence:867e034a219da3c79cd3f2c44323bf17decb9b199a247c38fb6d9f501c46124e',original=>{
  assert.equal(original.length,3);assert.equal(original[2],'Record ref0227 cites only a retrospective reference to the October 24 meeting. It does not support a separate meeting or any post-meeting action.');return original.slice(0,2);
 },'Reapply the prior checked removal of an internal record-label explanation. The two substantive limitations remain unchanged.'),
 item('occurrence:046abc6120073634b4f8350061d170086ff3f58139019c34011a72c071f95333',original=>{
  assert.equal(original[0],'Goldman Sachs’s opinion is supplied as context, not an owned member, although the source passage places it within the meeting narrative. It is retained as context in detail and is not reassigned to this event.');
  return original.slice(1);
 },'Remove only the internal ownership explanation from the reader limitations. Goldman remains visible in this meeting detail and as its separate existing event. Its source-backed oral/subsequent-written distinction is unchanged. The known grouping gap remains in the original generation and this review; it is not missing or uncertain source evidence. The substantive undisclosed-terms limitation remains.')];
 items.push(item('occurrence:0b38cfffbb4560a642716ab024698141c62b4f4dd660160aed2abcd70c2451fd',original=>{
  assert.equal(original[0],'Record ref0253 classifies the response as OUTRIGHT_REJECTION. The source also expressly authorises continued discussions about a higher price, so the classification cannot establish that negotiations ended.');return original.slice(1);
 },'Remove only the internal record/category explanation. The visible summary expressly preserves further-talks authority. Retain the separate limitations on rejection reasons, communication timing and undisclosed advice. Original output remains unchanged.'));
 items.push(item('occurrence:e021e46842e99ecd23d59d17416bb1608b20f4f231cd6ad70ea9e14b9e51bd1e',original=>{
  assert.equal(original.length,3);assert.equal(original[1],'The negotiation record’s related-event reference names candidate ref0192, but no selected record for that candidate is supplied. The relationship remains unresolved; the earlier proposal description is supported directly by selected evidence ref0189.');
  assert.equal(original[2],'The negotiation record omits the cash payment form and non-binding status stated in its selected November 11 evidence. Those qualifications are preserved through the source’s express identification of the reiterated $130.00 proposal.');
  return original.slice(0,1);
 },'Remove two internal record-delivery explanations only. The complete selected account resolves the exact November11 negotiation reference. The visible summary retains the cash and non-binding qualifications, while detail expressly separates the November11 diligence condition from November21. Preserve the substantive no-year limitation and all original generated text. This does not assert withdrawal, a new offer, or renewed conditions.'));
 const body={schema:'reading-limitation-review/1',event_account_id:basis.event_account.event_account_id,original_generations_id:contentId('reading-original-generations',basis.original_generations),reviewer_kind:'AGENT_SOURCE_REVIEW',human_review:'NOT_REVIEWED',fact_acceptance:false,items};
 const review={...body,review_id:contentId('reading-limitation-review',body)},result=require('../../lib/server/combined-reading-limitation-review').applyReadingLimitationReview({basis,reading,review});
 assert.deepEqual(result.basis.fact_account,basis.fact_account);assert.deepEqual(result.basis.event_account,basis.event_account);assert.equal(result.reading.draft.events.length,192);
 const verify=()=>{checked.verify();for(const[f,h]of Object.entries(pins))assert.equal(hash(f),h);};verify();
 const destination=at('tiffany-nov21-clean-reading-20261019');assert(!fs.existsSync(destination));fs.mkdirSync(destination,{mode:0o700});delete result.basis.draft_correction_input;
 for(const[name,value]of Object.entries({...result,'input-hashes':{...pins,...checked.input_hashes}}))fs.writeFileSync(path.join(destination,name+'.json'),JSON.stringify(value,null,2)+'\n',{flag:'wx',mode:0o600});verify();return {revision:result.reading.revision,review_id:review.review_id};
}
module.exports={prepare};if(require.main===module)prepare().then(r=>console.log(JSON.stringify(r))).catch(e=>{console.error(e.stack);process.exitCode=1;});
