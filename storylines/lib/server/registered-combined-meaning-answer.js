'use strict';
const {isDeepStrictEqual:equal}=require('node:util');
const {contentId}=require('../storylines/phase0-analysis');
const {prepareCombinedMeaningAnswer}=require('./combined-search-answer');
const {privateEnvironment}=require('./registered-combined-reading-page');
const {authenticateReviewer}=require('./phase1b-review-route');
const {splitQuery}=require('./registered-combined-reading-search-api');
const {normalEventLink,validatePrepared,DEFAULT_SEARCH_BINDINGS}=require('./registered-combined-reading-search');
const EXAMPLE='board-proposal-reasons';
const QUESTION="Why did Metsera's Board reject or find proposals insufficient?";
const {checkedQuestionsForIndex,checkedSupplementForIndex,knownCheckedQuestion}=require('./registered-checked-search-reviews');
const fail=code=>{throw Error('REGISTERED_MEANING_ANSWER_'+code);};
const exact=(value,keys)=>value&&typeof value==='object'&&!Array.isArray(value)
  &&equal(Object.keys(value).sort(),[...keys].sort());

function createRegisteredMeaningAnswerRuntime({
  loadSelection=async selection=>{
    const page=await require('./registered-combined-reading-runtime').registeredCombinedReadingRuntime().readPage(selection);
    const mapping=DEFAULT_SEARCH_BINDINGS.find(row=>row.registration_id===page.binding.registration_id
      &&row.reading_revision===selection.reading_revision);
    if(!mapping)fail('SELECTION_MISMATCH');
    const prepared=validatePrepared(require('./combined-reading-search').loadLocalCombinedSearch(mapping.preparation_id),page.binding,mapping);
    const preview=page.preview;
    return {binding:page.binding,prepared,preview};
  },
  loadInputs=()=>require('../../scripts/experiments/prepare-current-metsera-meaning-answer.cjs').loadCheckedInputs({directory:require('../root').storylinesRoot()}),
  loadSupplement=index=>checkedSupplementForIndex(index.index_id)
}={}){
  async function answer(selection,query){
    if(!exact(query,['example','index'])||query.example!==EXAMPLE&&!knownCheckedQuestion(query.example)
      ||typeof query.index!=='string')fail('QUERY_INVALID');
    if(!exact(selection,['selection_kind','registration_key','transaction_id','reading_revision'])
      ||selection.selection_kind!=='COMBINED_READING'||typeof selection.registration_key!=='string'
      ||!selection.registration_key||![selection.transaction_id,selection.reading_revision].every(v=>/^[a-f0-9]{64}$/.test(v||'')))fail('QUERY_INVALID');
    const {binding,prepared,preview}=await loadSelection(selection);
    if(Object.keys(selection).some(key=>selection[key]!==binding?.[key])
      ||preview?.revision!==selection.reading_revision||preview.previewId!==binding.preview_id)fail('SELECTION_MISMATCH');
    const index=prepared.index;
    if(query.index!==index.index_id)fail('INDEX_CHANGED');
    if(index.fact_account_id!==binding.fact_account_id||index.source_account_id!==binding.source_account_id
      ||index.event_account_id!==binding.event_account_id)fail('SELECTION_MISMATCH');
    if(query.example!==EXAMPLE){
      const checkedQuestions=checkedQuestionsForIndex(index.index_id);
      if(!checkedQuestions)fail('SELECTION_MISMATCH');
      const selected=checkedQuestions.questions.find(row=>row.id===query.example);
      const checkedAnswer=selected.checked_finding_id?await answer(selection,{...query,example:EXAMPLE}):null;
      return require('./checked-search-questions').prepareCheckedQuestion({catalogue:checkedQuestions,index,id:query.example,selection,checkedAnswer,
        link:event_id=>{if(!binding.event_ids.includes(event_id))fail('EVENT_UNAVAILABLE');return {event_id,href:normalEventLink(selection,event_id)};}});
    }
    const input=await loadInputs();
    if(input.meaning_request.question!==QUESTION)fail('QUESTION_CHANGED');
    const value=prepareCombinedMeaningAnswer({...input,current_index:index,preview,include_full_source_passages:true,
      allow_cited_context_additions:true,
      checked_supplements:await loadSupplement(index),
      reuse:{original_index_id:input.original_index.index_id,current_index_id:index.index_id,preview_revision:preview.revision}});
    const allowed=new Set(binding.event_ids);
    const link=row=>{
      if(!allowed.has(row.event_id))fail('EVENT_UNAVAILABLE');
      return {...row,href:normalEventLink(selection,row.event_id)};
    };
    const claim=row=>({...row,owning_events:row.owning_events.map(link),
      ...(row.context_events?{context_events:row.context_events.map(link)}:{})});
    const {answer_id:prepared_answer_id,...body}=value;
    body.findings=value.findings.map(f=>({...f,owning_event:link(f.owning_event),decision:claim(f.decision),proposal:claim(f.proposal),
      reasons:f.reasons.map(claim),conditions:f.conditions.map(claim),qualifications:f.qualifications.map(claim),
      related_communications:f.related_communications.map(row=>({...row,owning_event:link(row.owning_event),claim:claim(row.claim)}))}));
    if(value.supplemental_findings)body.supplemental_findings=value.supplemental_findings.map(row=>({...row,claim:claim(row.claim)}));
    body.withheld_findings=value.withheld_findings.map(row=>({...row,source_passages:row.source_indices.map(i=>{
      const source=index.background_passages.find(p=>p.source_index===i);if(!source)fail('SOURCE_UNAVAILABLE');
      return structuredClone(source);
    })}));
    body.delivery={prepared_answer_id,registration_id:binding.registration_id,binding_id:binding.binding_id,
      selection:structuredClone(selection),provider_calls:0};
    const result={...body,answer_id:contentId('combined-search-answer',body)};
    if(Buffer.byteLength(JSON.stringify(result))>250000)fail('RESPONSE_TOO_LARGE');
    return result;
  }
  return Object.freeze({answer});
}

function createRegisteredMeaningAnswerHandler({environment=()=>process.env,authenticate=authenticateReviewer,
  runtimeProvider=()=>createRegisteredMeaningAnswerRuntime()}={}){
  return async(req,res)=>{
    res.setHeader('Cache-Control','private, no-store, max-age=0');res.setHeader('Pragma','no-cache');res.setHeader('Vary','Authorization');
    const env=environment();if(!privateEnvironment(env))return res.status(404).json({error:'Unavailable'});
    try{authenticate(req,env);}catch{res.setHeader('WWW-Authenticate','Basic realm="Deal Storylines review", charset="UTF-8"');
      return res.status(401).json({error:'Sign in with an authorised reviewer credential.'});}
    if(req.method!=='GET'){res.setHeader('Allow','GET');return res.status(405).json({error:'Method not allowed'});}
    try{const {selection,search}=splitQuery(req.query);return res.status(200).json(await (await runtimeProvider()).answer(selection,search));}
    catch(error){
      if(error.message.includes('QUERY_INVALID'))return res.status(400).json({error:'This saved example answers only its displayed question.'});
      if(error.message.includes('SELECTION_MISMATCH'))return res.status(404).json({error:'This saved example is unavailable for this reader version.'});
      if(/DEPENDENCIES_CHANGED|INDEX_CHANGED/.test(error.message))return res.status(409).json({error:'The saved answer does not match this reader version. No substitute answer was loaded.'});
      return res.status(503).json({error:'The saved answer could not be verified. No new search was run.'});
    }
  };
}
module.exports={EXAMPLE,QUESTION,createRegisteredMeaningAnswerRuntime,createRegisteredMeaningAnswerHandler};
