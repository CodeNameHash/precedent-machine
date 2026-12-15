'use strict';
const {isDeepStrictEqual:equal}=require('node:util');
const {contentId}=require('../storylines/phase0-analysis');
const {createHash}=require('node:crypto');
const {prepareCheckedEvidence}=require('./checked-search-evidence');
const fail=()=>{throw Error('CHECKED_SEARCH_QUESTION_INVALID');};
function validateCheckedQuestions(catalogue,index){
  const {review_id,...body}=catalogue||{}, {index_id,...indexBody}=index||{};
  if(body.schema!=='checked-search-questions/1'||review_id!==contentId('checked-search-questions',body)
    ||body.current_index_id!==index_id||index_id!==contentId('combined-search-index',indexBody)
    ||!equal(body.review,{method:'AGENT_SOURCE_REVIEW',independent_review:true,human_review:false,fact_acceptance:false})
    ||!Array.isArray(body.questions)||!body.questions.length
    ||new Set(body.questions.map(row=>row.id)).size!==body.questions.length)fail();
  for(const row of body.questions){
    if(!/^[a-z0-9-]{1,80}$/.test(row.id)||![row.question,row.text,row.qualification].every(v=>typeof v==='string'&&v.trim()&&v.length<4000)
      ||!['EXPLICIT_NEGATIVE','REASON_NOT_DISCLOSED','NO_MATCH_IN_REVIEWED_BACKGROUND'].includes(row.outcome))fail();
  }
  return catalogue;
}
function prepareCheckedQuestion({catalogue,index,id,selection,link,checkedAnswer=null}){
  validateCheckedQuestions(catalogue,index);
  const question=catalogue.questions.find(row=>row.id===id);if(!question)fail();
  let backgroundReview=null;
  if(question.outcome==='NO_MATCH_IN_REVIEWED_BACKGROUND'){
    const units=index.background_passages.map((row,i)=>{
      if(row.source_index!==i||createHash('sha256').update(row.text).digest('hex')!==row.text_sha256)fail();
      return {source_index:row.source_index,source_unit_id:row.source_unit_id,text_sha256:row.text_sha256};
    });
    const expected={method:'INDEPENDENT_AGENT_COMPLETE_SOURCE_REVIEW',passage_count:units.length,
      source_units_sha256:createHash('sha256').update(JSON.stringify(units)).digest('hex')};
    if(!units.length||new Set(units.map(row=>row.source_unit_id)).size!==units.length||!equal(question.background_review,expected))fail();
    backgroundReview={...expected,examined_source_units:units};
  }
  if(question.outcome==='REASON_NOT_DISCLOSED'){
    const finding=checkedAnswer?.findings.find(row=>row.id===question.checked_finding_id);
    if(!finding||finding.reasons_state!=='NOT_DISCLOSED'||finding.reasons.length
      ||checkedAnswer.lineage.current_index_id!==index.index_id
      ||checkedAnswer.lineage.current_preview_revision!==selection.reading_revision
      ||finding.owning_event.event_id!==question.event_id
      ||question.references.some(ref=>![...finding.decision.record_refs,...finding.proposal.record_refs].some(r=>equal(r,ref.record_ref))))fail();
  }
  const {source_passages,...proof}=prepareCheckedEvidence({entry:question,index,link,fail});
  const body={schema:'checked-search-answer/1',question_id:id,question:question.question,
    outcome:question.outcome,qualification:question.qualification,
    claim:{claim_id:contentId('checked-question-claim',{review_id:catalogue.review_id,id}),text:question.text,...proof},
    source_passages,coverage:{scope:backgroundReview?'COMPLETE_BACKGROUND_SOURCE_REVIEW':'CITED_BACKGROUND_PASSAGES',source_indices:source_passages.map(row=>row.source_index),
      total_background_passages:index.background_passages.length,complete_source_examination:!!backgroundReview,
      ...(backgroundReview?{background_review:backgroundReview,evidence_role:'RELATED_EVENT_NOT_ABSENCE_PROOF'}:{})},
    lineage:{review_id:catalogue.review_id,current_index_id:index.index_id,current_preview_revision:selection.reading_revision,
      ...(question.checked_finding_id?{derived_from_answer_id:checkedAnswer.answer_id,derived_from_finding_id:question.checked_finding_id}:{})},
    delivery:{selection:structuredClone(selection),provider_calls:0},fact_acceptance:false,human_review:'NOT_REVIEWED'};
  return {...body,answer_id:contentId('checked-search-answer',body)};
}
module.exports={validateCheckedQuestions,prepareCheckedQuestion};
