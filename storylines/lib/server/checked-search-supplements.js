'use strict';
const {isDeepStrictEqual:equal}=require('node:util');
const {contentId}=require('../storylines/phase0-analysis');
const {prepareCheckedEvidence}=require('./checked-search-evidence');
const fail=()=>{throw Error('COMBINED_SEARCH_ANSWER_SUPPLEMENT_INVALID');};
function prepareCheckedSupplements({review,index,question,outputId,link}){
  const {review_id,...body}=review||{};
  if(body.schema!=='checked-search-supplements/1'||review_id!==contentId('checked-search-supplements',body)
    ||body.question!==question||body.original_output_id!==outputId||body.current_index_id!==index.index_id
    ||!equal(body.review,{method:'AGENT_SOURCE_REVIEW',independent_review:true,human_review:false,fact_acceptance:false})
    ||!Array.isArray(body.entries)||!body.entries.length||new Set(body.entries.map(row=>row.id)).size!==body.entries.length)fail();
  return body.entries.map(entry=>{
    if(entry.kind!=='RELATED_ASSESSMENT'||![entry.id,entry.label,entry.text,entry.qualification].every(value=>typeof value==='string'&&value.trim()&&value.length<=4000)
      ||!Array.isArray(entry.references)||!entry.references.length||!Array.isArray(entry.source_units)||!entry.source_units.length)fail();
    const {source_passages,...proof}=prepareCheckedEvidence({entry,index,link,fail});
    return {id:entry.id,kind:entry.kind,label:entry.label,qualification:entry.qualification,origin:'AGENT_SOURCE_REVIEW',
      claim:{claim_id:contentId('checked-supplement-claim',{review_id,entry_id:entry.id}),text:entry.text,
        ...proof},source_passages};
  });
}
module.exports={prepareCheckedSupplements};
