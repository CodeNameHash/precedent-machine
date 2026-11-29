'use strict';
const React=require('react');
const h=React.createElement;
const QUESTION="Why did Metsera's Board reject or find proposals insufficient?";
const NOTICE='Saved answer to this question. The listed findings were checked against the Background; this is not an exhaustive search.';
function validateSavedAnswer(value,metadata){
  const expected=metadata.savedMeaningExample?.selection||metadata.requestContext,actual=value?.delivery?.selection;
  if(value?.schema!=='combined-search-answer/1'||value.question!==QUESTION
    ||value.lineage?.current_index_id!==metadata.indexId||value.lineage?.current_preview_revision!==metadata.readingRevision
    ||!actual||!expected||Object.keys(actual).length!==Object.keys(expected).length
    ||Object.keys(expected).some(key=>actual[key]!==expected[key])
    ||value.scope?.complete_source_examination!==false||value.fact_acceptance!==false
    ||!Array.isArray(value.findings)||!Array.isArray(value.withheld_findings))throw Error('This saved answer does not match the open reader.');
  if(value.supplemental_findings!==undefined&&(!Array.isArray(value.supplemental_findings)||!value.lineage.supplement_review_id
    ||value.supplemental_findings.some(row=>row.kind!=='RELATED_ASSESSMENT'||row.origin!=='AGENT_SOURCE_REVIEW'
      ||!row.claim?.text||!Array.isArray(row.claim.evidence)||!row.claim.evidence.length||!Array.isArray(row.claim.owning_events)
      ||!row.claim.owning_events.length||!Array.isArray(row.claim.record_refs)||!row.claim.record_refs.length
      ||!Array.isArray(row.source_passages)||!row.source_passages.length||!row.qualification)))throw Error('The related assessment could not be verified.');
  return value;
}
function validateCheckedAnswer(value,metadata,question){
  const expected=metadata.requestContext,actual=value?.delivery?.selection;
  const noMatch=value?.outcome==='NO_MATCH_IN_REVIEWED_BACKGROUND';
  if(value?.schema!=='checked-search-answer/1'||value.question_id!==question.id||value.question!==question.question
    ||value.lineage?.current_index_id!==metadata.indexId||value.lineage?.current_preview_revision!==metadata.readingRevision
    ||!expected||!actual||Object.keys(actual).length!==Object.keys(expected).length||Object.keys(expected).some(k=>actual[k]!==expected[k])
    ||!['EXPLICIT_NEGATIVE','REASON_NOT_DISCLOSED','NO_MATCH_IN_REVIEWED_BACKGROUND'].includes(value.outcome)||value.fact_acceptance!==false
    ||!value.claim?.text||!value.claim.evidence?.length||!value.claim.owning_events?.length||!value.source_passages?.length
    ||value.coverage?.scope!==(noMatch?'COMPLETE_BACKGROUND_SOURCE_REVIEW':'CITED_BACKGROUND_PASSAGES')||value.coverage.complete_source_examination!==noMatch
    ||noMatch&&(value.coverage.background_review?.method!=='INDEPENDENT_AGENT_COMPLETE_SOURCE_REVIEW'
      ||value.coverage.background_review.passage_count!==metadata.passageCount
      ||value.coverage.background_review.examined_source_units?.length!==metadata.passageCount
      ||value.coverage.evidence_role!=='RELATED_EVENT_NOT_ABSENCE_PROOF')
    ||!value.qualification)throw Error('This checked answer does not match the open reader.');
  return value;
}
function CheckedQuestionResult({answer,styles:s}){
  const noMatch=answer.outcome==='NO_MATCH_IN_REVIEWED_BACKGROUND';
  return h('section',{className:s.results,'aria-label':'Checked source answer'},h('h2',null,answer.question),
    h('p',{className:s.notice},noMatch?`No matching disclosure found in an independent source review of all ${answer.coverage.background_review.passage_count} Background passages.`
      :answer.outcome==='EXPLICIT_NEGATIVE'?'Expressly stated in the Background.':'Reason not disclosed for this decision.'),
    h(Claim,{claim:answer.claim,styles:s}),h('p',null,answer.qualification),
    h('details',{className:s.passage},h('summary',null,'Full cited Background passages'),
      answer.source_passages.map(row=>h('section',{key:row.source_index},h('h4',null,`Background passage ${row.source_index+1}`),h('blockquote',null,row.text)))),
    h('p',{className:s.notice},noMatch?'The source below the answer describes a related event, not proof of absence by itself. The conclusion is limited to the examined Background, not other sections or filings.'
      :'This answer is limited to the cited Background passages. It is not a review of the full contract.'));
}
function Claim({claim,styles:s}){
  return h('div',{className:s.record},h('p',null,claim.text),
    h('details',{className:s.inlineSource},h('summary',null,'Source'),
      claim.evidence.map((row,i)=>h('blockquote',{key:i},row.quotation)),
      claim.owning_events.map(row=>h('p',{key:row.event_id},h('a',{href:row.href},'Open source event'))),
      claim.context_events?.map(row=>h('p',{key:row.event_id},h('a',{href:row.href},'Open event using this context'))),
      h('details',null,h('summary',null,'Saved references'),h('code',null,claim.claim_id),
        claim.record_refs.map(row=>h('p',{key:row.record_id},h('code',null,row.record_id),h('br'),h('code',null,row.selected_revision_id))))));
}
function SavedMeaningAnswerResult({answer,styles:s}){
  return h('section',{className:s.results,'aria-label':'Saved source-checked answer'},h('h2',null,answer.question),
    h('p',{className:s.notice},NOTICE),
    answer.findings.map(f=>h('article',{key:f.id,className:s.result},h('h3',null,f.proposal.bidder),
      h(Claim,{claim:f.decision,styles:s}),h(Claim,{claim:f.proposal,styles:s}),
      h('h4',null,'Reasons'),f.reasons.length?f.reasons.map(c=>h(Claim,{key:c.claim_id,claim:c,styles:s})):
        h('p',null,f.reasons_state==='NOT_DISCLOSED'?'The cited source does not disclose a reason.':'No supported reason is available in this saved finding.'),
      f.conditions.length>0&&h('section',null,h('h4',null,'Conditions'),f.conditions.map(c=>h(Claim,{key:c.claim_id,claim:c,styles:s}))),
      f.qualifications.length>0&&h('section',null,h('h4',null,'Qualifications'),f.qualifications.map(c=>h(Claim,{key:c.claim_id,claim:c,styles:s}))),
      f.related_communications.length>0&&h('section',null,h('h4',null,'Later communications'),f.related_communications.map(row=>h(Claim,{key:row.claim.claim_id,claim:row.claim,styles:s}))),
      h('a',{href:f.owning_event.href},'Open Board event'),
      h('details',{className:s.passage},h('summary',null,'Full cited Background passages'),
        (f.source_passages||[]).map(row=>h('section',{key:row.source_index},h('h4',null,`Background passage ${row.source_index+1}`),h('blockquote',null,row.text)))))),
    answer.supplemental_findings?.length>0&&h('section',null,h('h3',null,'Related source-checked assessments'),
      answer.supplemental_findings.map(row=>h('article',{key:row.id,className:s.result},h('h4',null,row.label),
        h(Claim,{claim:row.claim,styles:s}),h('p',{className:s.notice},row.qualification),
        h('details',{className:s.passage},h('summary',null,'Full cited Background passages'),
          row.source_passages.map(p=>h('section',{key:p.source_index},h('h4',null,`Background passage ${p.source_index+1}`),h('blockquote',null,p.text))))))),
    answer.withheld_findings.length>0&&h('section',null,h('h3',null,'Not included as an answer'),
      answer.withheld_findings.map(row=>h('div',{key:row.id},h('p',null,
        row.reason_code==='OWNED_RECORD_OUTSIDE_SUPPORTED_DECISION_ASSESSMENT_SET'
          ?'This item is not a supported Board decision or assessment. An objection to a term does not by itself show rejection of the whole proposal.'
          :row.reason),h('small',null,`Background passages ${row.source_indices.map(i=>i+1).join(', ')}`),
        row.source_passages?.length>0&&h('details',{className:s.passage},h('summary',null,'Original source for the excluded item'),
          row.source_passages.map(p=>h('blockquote',{key:p.source_index},p.text)))))));
}
function SavedMeaningAnswer({metadata,styles:s}){
  const [answer,setAnswer]=React.useState(null),[error,setError]=React.useState(null),[loading,setLoading]=React.useState(false);
  const [example,setExample]=React.useState('board-proposal-reasons');
  const choices=[{id:'board-proposal-reasons',question:QUESTION},...(metadata.checkedQuestions||[])];
  const selected=choices.find(row=>row.id===example)||choices[0];
  const pending=React.useRef(null);
  const selectionKey=JSON.stringify(metadata.savedMeaningExample?.selection||metadata.requestContext);
  React.useEffect(()=>{setAnswer(null);setError(null);setLoading(false);setExample('board-proposal-reasons');return()=>pending.current?.abort();},[selectionKey,metadata.indexId]);
  async function open(){
    if(loading||answer)return;
    const controller=new AbortController();pending.current=controller;setLoading(true);setError(null);
    try{
      const config=metadata.savedMeaningExample;
      const response=await fetch((config?.endpoint||'/api/storylines/registered-combined-meaning-answer')+'?'+new URLSearchParams({
        ...(config?.query||metadata.requestContext),index:metadata.indexId,example:selected.id}),
      {signal:controller.signal,credentials:'same-origin',cache:'no-store',headers:config?.local?{'X-Storylines-Local-Search':'1'}:{}});
      const text=await response.text();if(text.length>250000)throw Error('The saved answer exceeds the display limit.');
      const value=JSON.parse(text);if(!response.ok)throw Error(value.error||'The saved answer is unavailable.');
      if(!controller.signal.aborted)setAnswer(selected.id==='board-proposal-reasons'?validateSavedAnswer(value,metadata):validateCheckedAnswer(value,metadata,selected));
    }catch(error){if(!controller.signal.aborted)setError(error.message);}finally{if(!controller.signal.aborted)setLoading(false);}
  }
  return h('section',{className:s.results},!answer&&h('h2',null,'Source-checked questions'),
    choices.length>1?h('label',{className:s.questionChoice},'Question ',h('select',{value:selected.id,onChange:e=>{pending.current?.abort();setExample(e.target.value);setAnswer(null);setError(null);setLoading(false);}},
      choices.map(row=>h('option',{key:row.id,value:row.id},row.question)))):!answer&&h('p',null,QUESTION),
    !answer&&h('p',{className:s.notice},selected.id==='board-proposal-reasons'?NOTICE:'Saved answer checked against the cited Background. No new search is run.'),
    !answer&&h('button',{type:'button',onClick:open,disabled:loading},loading?'Loading saved answer…':'Show saved answer'),
    error&&h('p',{role:'alert',className:s.error},error),answer&&h(answer.schema==='checked-search-answer/1'?CheckedQuestionResult:SavedMeaningAnswerResult,{answer,styles:s}));
}
module.exports={SavedMeaningAnswer,SavedMeaningAnswerResult,validateSavedAnswer,CheckedQuestionResult,validateCheckedAnswer};
