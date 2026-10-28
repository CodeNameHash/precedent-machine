'use strict';
const assert=require('node:assert/strict');
const {contentId}=require('../storylines/phase0-analysis');
const {prepareQuestionShortlist,validateQuestionShortlist}=require('./combined-question-shortlist');
const {prepareQuestionEvidenceCheck,validateQuestionEvidenceCheck,questionAnswerSources}=require('./combined-question-evidence-check');

async function answerSelectedEvidenceQuestion({index,expected_index_id,question,generate}) {
  assert(index.index_id===expected_index_id,'Search revision changed');
  assert(typeof generate==='function');
  const snapshot=structuredClone(index);
  const shortlistRequest=prepareQuestionShortlist({index:snapshot,questions:[{id:'question',question}]});
  const call=async(stage,request)=>{
    assert(Buffer.byteLength(JSON.stringify(request))<=500000,'Question evidence exceeds input limit');
    return generate({stage,request:structuredClone(request)});
  };
  const ranked=structuredClone(validateQuestionShortlist(await call('SHORTLIST',shortlistRequest),shortlistRequest));
  const matches=ranked.results[0];
  const checkRequest=prepareQuestionEvidenceCheck({index:snapshot,questions:[{id:'question',question,
    fact_ids:matches.fact_ids.slice(0,5),passage_ids:matches.passage_ids.slice(0,5)}]});
  const checked=validateQuestionEvidenceCheck(await call('ANSWER_CHECK',checkRequest),checkRequest);
  const answer=checked.output.answers[0];
  const records=new Map(snapshot.records.map(r=>[r.record_ref.record_id,r]));
  const eventIds=new Set(snapshot.events.map(e=>e.event_id));
  const claims=answer.claims.map(claim=>{
    const supporting_records=[...new Set(claim.citations.flatMap(c=>c.record_ids))].map(id=>records.get(id));
    const owner_event_ids=[...new Set(supporting_records.map(r=>r.owner_event_id).filter(Boolean))];
    assert(owner_event_ids.every(id=>eventIds.has(id)),'Cited owner event is unavailable');
    return {...claim,supporting_record_refs:supporting_records.map(r=>r.record_ref),owner_event_ids};
  });
  const body={schema:'combined-question-answer/1',index_id:snapshot.index_id,question,
    retrieval:{method:'MODEL_RANKED',fact_ids:matches.fact_ids,passage_ids:matches.passage_ids,
      evidence_limit_per_kind:5,evidence_package_id:checkRequest.questions[0].evidence_package_id},
    status:answer.status,claims,limitations:answer.limitations,rejected_matches:answer.rejected_matches,
    sources:questionAnswerSources({output:checked.output,request:checkRequest,question_id:'question'}),
    format_and_citations:checked.format_and_citations,meaning_acceptance:checked.meaning_acceptance,
    human_review:'NOT_REVIEWED',fact_acceptance:false,complete_source_examination:false};
  return structuredClone({...body,answer_id:contentId('combined-question-answer',body)});
}
async function answerCombinedQuestion({index,expected_index_id,question,generate}){
  assert.equal(index.index_id,expected_index_id,'Search revision changed');
  const snapshot=structuredClone(index);
  const {prepareQuestionScope,validateQuestionScope,prepareAnswerScope,validateAnswerScope}=require('./combined-question-scope');
  const request=prepareQuestionScope({index_id:snapshot.index_id,question});
  const scope=validateQuestionScope(await generate({stage:'QUESTION_SCOPE',request:structuredClone(request)}),request);
  if(scope.scope==='SELECTED_EVIDENCE'){
    const {answer_id,...selected}=await answerSelectedEvidenceQuestion({index:snapshot,expected_index_id,question,generate});
    const check=prepareAnswerScope({index_id:snapshot.index_id,question,claims:selected.claims,limitations:selected.limitations});
    const answer_scope_review=validateAnswerScope(await generate({stage:'ANSWER_SCOPE',request:structuredClone(check)}),check);
    const body={...selected,scope_review:scope,answer_scope_review,
      ...(!answer_scope_review.selected_scope_safe?{status:'INSUFFICIENT_EVIDENCE',claims:[],sources:[],
        limitations:['This question or proposed answer requires complete Background review. No partial answer is shown.',answer_scope_review.reason]}:{})};
    return {...body,answer_id:contentId('combined-question-answer',body)};
  }
  let complete;
  if(scope.scope==='COMPLETE_BACKGROUND')complete=await require('./combined-question-complete-scan').answerCompleteBackgroundQuestion({
    index:snapshot,question,unit_definition:scope.unit_definition,generate});
  const items=complete?.items||[];
  const candidates=complete?.withheld_items||[];
  const cited=new Set([...items,...candidates].flatMap(item=>item.citations.map(citation=>citation.passage_id)));
  const quoted=new Set(cited);
  const issues=complete?[...complete.scan.ambiguities,...complete.audit.ambiguities,...complete.audit.missing_items]:[];
  for(const row of snapshot.background_passages)if(issues.some(issue=>issue.includes(row.passage_id)))cited.add(row.passage_id);
  const readable=value=>snapshot.background_passages.reduce((text,row)=>text.split(row.passage_id).join('Background passage '+(row.source_index+1)),value);
  const body={schema:'combined-question-answer/1',index_id:snapshot.index_id,question,
    scope_review:scope,status:complete?.status==='CHECKED_INVENTORY'?'QUALIFIED':'INSUFFICIENT_EVIDENCE',
    claims:items.map(item=>({text:item.label,citations:item.citations.map(citation=>({...citation,record_ids:[]})),
      supporting_record_refs:[],owner_event_ids:[]})),
    limitations:complete?(complete.status==='CHECKED_INVENTORY'?['Limited to the supplied Background, not the entire filing or undisclosed events.']:
      ['A complete count could not be established.',...issues.map(readable),...(complete.audit.unsupported_item_keys.length?['Some proposed items lack support.']:[]),
        ...(complete.audit.duplicate_groups.length?['Some proposed items may describe the same event.']:[])]):[scope.rationale],
    rejected_matches:[],sources:snapshot.background_passages.filter(row=>cited.has(row.passage_id)).map(row=>({...row,role:quoted.has(row.passage_id)?'QUOTED_SOURCE':'RECORD_CONTEXT'})),
    candidate_items:candidates.map(item=>({...item,review_status:complete.audit.unsupported_item_keys.includes(item.key)?'SUPPORT_DISPUTED':'UNRESOLVED'})),
    enumeration:complete?{total:complete.total,unit_definition:complete.unit_definition,scope:complete.scope,
      examined_passage_count:complete.examined_passage_ids.length,review:complete}:null,
    format_and_citations:'PASS',meaning_acceptance:'NOT_ESTABLISHED',human_review:'NOT_REVIEWED',fact_acceptance:false,
    complete_source_examination:complete?.status==='CHECKED_INVENTORY'};
  return {...body,answer_id:contentId('combined-question-answer',body)};
}
module.exports={answerCombinedQuestion,answerSelectedEvidenceQuestion};
