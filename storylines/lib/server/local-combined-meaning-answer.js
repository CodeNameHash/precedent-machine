'use strict';
const {localSearchRequest}=require('./combined-reading-search');
const {EXAMPLE,createRegisteredMeaningAnswerRuntime}=require('./registered-combined-meaning-answer');
const {contentId}=require('../storylines/phase0-analysis');
const {isDeepStrictEqual:equal}=require('node:util');
const {normalEventLink}=require('./registered-combined-reading-search');
function toLocalMeaningAnswer({answer,selection,indexId}){
  const {answer_id,...original}=answer;
  if(answer.schema!=='combined-search-answer/1'||answer_id!==contentId('combined-search-answer',original)
    ||!equal(answer.delivery?.selection,selection)||answer.lineage?.current_index_id!==indexId
    ||answer.lineage?.current_preview_revision!==selection.reading_revision)throw Error('LOCAL_MEANING_ANSWER_BINDING_CHANGED');
  const body=structuredClone(original);
  const link=row=>{
    if(row.href!==normalEventLink(selection,row.event_id))throw Error('LOCAL_MEANING_ANSWER_LINK_CHANGED');
    return {...row,href:'/storylines/admin/prototype/lawyer-timeline?'+new URLSearchParams({source:'shared',revision:selection.reading_revision,
      view:'timeline',event:row.event_id})};
  };
  const claim=row=>({...row,owning_events:row.owning_events.map(link),...(row.context_events?{context_events:row.context_events.map(link)}:{})});
  body.findings=body.findings.map(f=>({...f,owning_event:link(f.owning_event),decision:claim(f.decision),proposal:claim(f.proposal),
    reasons:f.reasons.map(claim),conditions:f.conditions.map(claim),qualifications:f.qualifications.map(claim),
    related_communications:f.related_communications.map(row=>({...row,owning_event:link(row.owning_event),claim:claim(row.claim)}))}));
  body.local_delivery={normal_answer_id:answer_id,reading_revision:selection.reading_revision,index_id:indexId,
    access:'EXISTING_LOOPBACK_SEARCH_POLICY',provider_calls:0};
  return {...body,answer_id:contentId('combined-search-answer',body)};
}
function resolveLocalMeaningSelection(revision){
  if(!/^[a-f0-9]{64}$/.test(revision||''))return null;
  const mappings=require('./registered-combined-reading-search').DEFAULT_SEARCH_BINDINGS;
  const mapping=mappings.find(row=>row.reading_revision===revision);if(!mapping)return null;
  const runtime=require('./registered-combined-reading-runtime');
  const registration=runtime.registeredReadingForRevision(revision,mapping.registration_id);
  return registration?{selection:runtime.selectionOf(registration),indexId:mapping.index_id}:null;
}
function localMeaningMetadata(revision,indexId){
  const resolved=resolveLocalMeaningSelection(revision);
  return resolved?.indexId===indexId?{endpoint:'/api/storylines/local-combined-meaning-answer',
    query:{revision},selection:resolved.selection,local:true}:null;
}
function createLocalMeaningAnswerHandler({environment=()=>process.env.NODE_ENV,resolve=resolveLocalMeaningSelection,
  runtimeProvider=()=>createRegisteredMeaningAnswerRuntime()}={}){
  return async(req,res)=>{
    res.setHeader('Cache-Control','private, no-store, max-age=0');
    if(!localSearchRequest(req,environment()))return res.status(404).json({error:'Unavailable'});
    if(req.method!=='GET'){res.setHeader('Allow','GET');return res.status(405).json({error:'Method not allowed'});}
    const query=req.query;
    if(!query||Object.keys(query).sort().join('|')!=='example|index|revision'
      ||Object.values(query).some(v=>typeof v!=='string')||!/^[a-f0-9]{64}$/.test(query.revision)
      ||query.example!==EXAMPLE)return res.status(400).json({error:'Choose the fixed saved example for an explicit reader version.'});
    try{
      const resolved=await resolve(query.revision);
      if(!resolved)return res.status(404).json({error:'No saved example is bound to this reader version.'});
      if(resolved.indexId!==query.index)return res.status(409).json({error:'The saved search version changed. No substitute answer was loaded.'});
      const answer=await (await runtimeProvider()).answer(resolved.selection,{example:query.example,index:query.index});
      return res.status(200).json(toLocalMeaningAnswer({answer,selection:resolved.selection,indexId:query.index}));
    }catch(error){
      if(/DEPENDENCIES_CHANGED|INDEX_CHANGED/.test(error.message))return res.status(409).json({error:'The saved answer does not match this reader version. No substitute answer was loaded.'});
      return res.status(503).json({error:'The saved answer could not be verified. No new search was run.'});
    }
  };
}
module.exports={resolveLocalMeaningSelection,localMeaningMetadata,createLocalMeaningAnswerHandler,toLocalMeaningAnswer};
