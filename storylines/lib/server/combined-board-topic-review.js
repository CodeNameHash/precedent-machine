'use strict';
const {isDeepStrictEqual:equal}=require('node:util');
const {contentId}=require('../storylines/phase0-analysis');
const clone=value=>structuredClone(value);
const exact=(value,keys)=>value&&typeof value==='object'&&!Array.isArray(value)&&equal(Object.keys(value).sort(),[...keys].sort());
const fail=code=>{throw Error('COMBINED_BOARD_TOPIC_REVIEW_'+code);};

function validateReviewedBoardTopics({basis,review}){
  const {TOPICS,boardTopicMaterial,checkBoardTopicOutput}=require('./combined-board-topics');
  const {review_id,...body}=review||{},binding=body.binding;
  if(!exact(body,['schema','binding','request_id','output','output_id','topics','decisions','human_review','fact_acceptance','reviewer_kind'])
    ||body.schema!=='combined-board-topic-review/1'||review_id!==contentId('combined-board-topic-review',body)
    ||body.reviewer_kind!=='AGENT_SOURCE_REVIEW'||body.human_review!=='NOT_REVIEWED'||body.fact_acceptance!==false
    ||!equal(body.topics,TOPICS)||!Array.isArray(body.decisions)
    ||!exact(binding,['reading_revision','layout_id','fact_account_id','event_account_id','source_index_id','source_binding','semantic_review_id'])
    ||binding.fact_account_id!==basis.fact_account.account_id||binding.event_account_id!==basis.event_account.event_account_id
    ||binding.source_index_id!==basis.source_index.source_index_id||!equal(binding.source_binding,basis.fact_account.source_binding)
    ||binding.semantic_review_id!==(basis.semantic_review?.review_id||null)
    ||body.output_id!==contentId('combined-board-topic-output',body.output))fail('BINDING_INVALID');
  const checked=checkBoardTopicOutput(body.output,{request_id:body.request_id,topics:TOPICS,...boardTopicMaterial(basis)});
  if(body.decisions.length!==checked.assignments.length)fail('COVERAGE_INVALID');
  const seen=new Set(),supported=[],unresolved=[...checked.unresolved];
  for(const decision of body.decisions){
    const assignment=checked.assignments.find(row=>row.assignment_id===decision?.assignment_id);
    if(!exact(decision,['assignment_id','state','evidence_span_ids','rationale'])||!assignment||seen.has(decision.assignment_id)
      ||!['SUPPORTED','UNRESOLVED'].includes(decision.state)||typeof decision.rationale!=='string'||!decision.rationale.trim()
      ||decision.rationale.length>4000||!Array.isArray(decision.evidence_span_ids))fail('DECISION_INVALID');
    const evidence=[...new Set(assignment.references.flatMap(ref=>ref.evidence_span_ids))].sort();
    if(!equal([...decision.evidence_span_ids].sort(),evidence))fail('EVIDENCE_INVALID');
    seen.add(decision.assignment_id);
    if(decision.state==='SUPPORTED')supported.push({...clone(assignment),review_id});
    else unresolved.push({event_id:assignment.event_id,topic_id:assignment.topic_id,reason:decision.rationale});
  }
  return {supported,unresolved};
}

function createReviewedBoardTopics({input,request,output,decisions}){
  require('./combined-board-topics').validateBoardTopicOutput(output,request,input);
  const body={schema:'combined-board-topic-review/1',binding:clone(request.binding),request_id:request.request_id,
    output:clone(output),output_id:contentId('combined-board-topic-output',output),topics:clone(request.topics),decisions:clone(decisions),
    reviewer_kind:'AGENT_SOURCE_REVIEW',human_review:'NOT_REVIEWED',fact_acceptance:false};
  const review={...body,review_id:contentId('combined-board-topic-review',body)};
  validateReviewedBoardTopics({basis:input.basis,review});return review;
}

function selectReviewedBoardTopics({basis,reviews}){
  if(!Array.isArray(reviews)||new Set(reviews.map(row=>row.review_id)).size!==reviews.length)fail('REVIEWS_INVALID');
  const checked=new Map(reviews.map(review=>[review.review_id,validateReviewedBoardTopics({basis,review})]));
  const seen=new Set();
  return basis.layout.views.board_topics.map(selection=>{
    if(!exact(selection,['assignment_id','review_id']))fail('SELECTION_INVALID');
    const row=checked.get(selection.review_id)?.supported.find(row=>row.assignment_id===selection.assignment_id);
    if(!row||seen.has(row.event_id+'\0'+row.topic_id))fail('SELECTION_INVALID');seen.add(row.event_id+'\0'+row.topic_id);
    const evidence=new Set(row.references.flatMap(ref=>ref.evidence_span_ids));
    const sources=[...new Set(basis.source_index.evidence.filter(span=>evidence.has(span.evidence_span_id)).map(span=>span.index))].sort((a,b)=>a-b);
    if(!sources.length)fail('SOURCE_MISSING');
    const {TOPICS}=require('./combined-board-topics');
    return {event_id:row.event_id,topic_id:row.topic_id,label:TOPICS.find(topic=>topic.topic_id===row.topic_id).label,
      assignment_id:row.assignment_id,review_id:row.review_id,claim_ids:clone(row.claim_ids),source_units:sources};
  });
}

function applyReviewedBoardTopics({basis,reading,review}){
  const {createCombinedLawyerReadingDraft:create}=require('./combined-lawyer-reading-draft');
  const original=create(basis);
  if(Object.keys(original).some(key=>!equal(original[key],reading[key]))||review.binding.layout_id!==basis.layout.layout_id
    ||review.binding.reading_revision!==original.revision)fail('READING_CHANGED');
  const {supported}=validateReviewedBoardTopics({basis,review});
  if(basis.board_topic_reviews?.some(row=>row.review_id===review.review_id))fail('ALREADY_APPLIED');
  const layout=clone(basis.layout);
  layout.views.board_topics=supported.map(row=>({assignment_id:row.assignment_id,review_id:review.review_id}));
  delete layout.layout_id;layout.layout_id=contentId('combined-lawyer-reading-layout',layout);
  const body={schema:'combined-board-topic-application/1',review_id:review.review_id,parent_layout_id:basis.layout.layout_id,
    layout_id:layout.layout_id,changed_fact_records:0,changed_event_claims:0,changed_event_memberships:0,human_review:'NOT_REVIEWED',fact_acceptance:false};
  const receipt={...body,application_id:contentId('combined-board-topic-application',body)};
  const nextBasis={...basis,layout,board_topic_reviews:[...(basis.board_topic_reviews||[]),clone(review)],
    board_topic_applications:[...(basis.board_topic_applications||[]),receipt]};
  const nextReading={...reading,...create(nextBasis),event_account:basis.event_account,source_index:basis.source_index,layout};
  if(!equal(nextReading.draft,reading.draft))fail('EXISTING_READING_CHANGED');
  if(reading.presentation_hints){nextReading.presentation_hints={...clone(reading.presentation_hints),draft_revision:nextReading.revision};nextBasis.presentation_hints=clone(nextReading.presentation_hints);}
  return {basis:nextBasis,reading:nextReading,receipt};
}
module.exports={createReviewedBoardTopics,validateReviewedBoardTopics,selectReviewedBoardTopics,applyReviewedBoardTopics};
