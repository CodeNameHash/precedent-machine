'use strict';
const {isDeepStrictEqual:equal}=require('node:util');
const {contentId}=require('../storylines/phase0-analysis');
const fail=code=>{throw Error('READING_LIMITATION_REVIEW_'+code);};
const exact=(value,keys)=>value&&equal(Object.keys(value).sort(),keys.sort());
const sentences=new Intl.Segmenter('en',{granularity:'sentence'});
const retainedText=(original,text)=>original===text||Array.from(sentences.segment(original),row=>row.segment.trim()).includes(text);
function validateReadingLimitationReview(basis,review,{applied=false}={}){
  if(!review||!exact(review,['schema','event_account_id','original_generations_id','reviewer_kind','human_review','fact_acceptance','items','review_id']))fail('INVALID');
  const {review_id,...body}=review;
  if(review_id!==contentId('reading-limitation-review',body)||body.schema!=='reading-limitation-review/1'
    ||body.event_account_id!==basis.event_account.event_account_id
    ||body.original_generations_id!==contentId('reading-original-generations',basis.original_generations)
    ||body.reviewer_kind!=='AGENT_SOURCE_REVIEW'||body.human_review!=='NOT_REVIEWED'||body.fact_acceptance!==false
    ||!Array.isArray(body.items)||!body.items.length)fail('BINDING_INVALID');
  const seen=new Set();
  for(const item of body.items){
    if(!exact(item,['event_id','original','replacement','summary_claims','rationale'])||seen.has(item.event_id)
      ||typeof item.rationale!=='string'||!item.rationale.trim())fail('ITEM_INVALID');
    seen.add(item.event_id);
    const layout=basis.layout.events.find(row=>row.event_id===item.event_id),event=basis.event_account.events.find(row=>row.event_id===item.event_id);
    if(!layout||!event||!Array.isArray(item.original)||!Array.isArray(item.replacement)
      ||!item.original.every(text=>typeof text==='string'&&text.trim())
      ||!item.replacement.every(text=>typeof text==='string'&&text.trim()&&item.original.some(old=>retainedText(old,text)))
      ||new Set(item.replacement).size!==item.replacement.length||equal(item.original,item.replacement))fail('ITEM_INVALID');
    const summaryIds=new Set(layout.claims.filter(row=>row.card_role!=='NONE').map(row=>row.claim_id));
    const summaries=event.claims.filter(row=>summaryIds.has(row.claim_id));
    if(!summaries.length||!equal(summaries,item.summary_claims)
      ||!equal(layout.reading_limitations,applied?item.replacement:item.original))fail('EVENT_CHANGED');
    const generated=basis.original_generations.filter(row=>!row.event_ids||row.event_ids.includes(item.event_id)).flatMap(row=>row.output.proposed_claims)
      .filter(row=>row.event_id===item.event_id);
    if(generated.length!==1||!equal(generated[0].limitations,item.original))fail('ORIGINAL_CHANGED');
  }
  return true;
}
function applyReadingLimitationReview({basis,reading,review}){
  const {createCombinedLawyerReadingDraft}=require('./combined-lawyer-reading-draft');
  const original=createCombinedLawyerReadingDraft(basis);
  if(!equal(original.draft,reading.draft)||original.revision!==reading.revision)fail('READING_CHANGED');
  if(basis.reading_limitation_reviews?.length)fail('ALREADY_REVIEWED');
  validateReadingLimitationReview(basis,review);
  const layout=structuredClone(basis.layout);
  layout.reading_limitation_review_ids=[review.review_id];
  for(const item of review.items)layout.events.find(row=>row.event_id===item.event_id).reading_limitations=structuredClone(item.replacement);
  delete layout.layout_id;layout.layout_id=contentId('combined-lawyer-reading-layout',layout);
  const next={...basis,layout,reading_limitation_reviews:[structuredClone(review)]};
  return {basis:next,reading:{...reading,...createCombinedLawyerReadingDraft(next),layout},review};
}
module.exports={validateReadingLimitationReview,applyReadingLimitationReview};
