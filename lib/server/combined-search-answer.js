'use strict';
const {isDeepStrictEqual}=require('node:util');
const {contentId}=require('../storylines/phase0-analysis');
const {buildCombinedSearchMeaningRequest,validateCombinedSearchMeaning,partitionCombinedSearchMeaning}=require('./combined-search-meaning');
const {prepareCombinedSearchCandidates}=require('./combined-search-candidates');
const {searchCombinedAccount}=require('./combined-search');
const {previewLink}=require('./combined-reading-search');
const POLICY={decision_anchor_policy:'OWNED_DECISION_OR_ASSESSMENT_V2'};
const clone=v=>structuredClone(v);
const fail=(code,changes)=>{const error=Error('COMBINED_SEARCH_ANSWER_'+code);if(changes)error.changed_dependencies=changes;throw error;};
const claims=f=>[f.decision,f.proposal,...f.reasons,...f.conditions,...f.related_communications.map(c=>c.claim)];
const pick=(v,keys)=>Object.fromEntries(keys.map(k=>[k,v?.[k]??null]));
function assertIndex(index){searchCombinedAccount({index,expected_index_id:index?.index_id,
  query:{text:null,concept_id:null,party:null,date_from:null,date_to:null,limit:1,cursor:null}});}

function checkMeaningAnswerDependencies({original_index,current_index,output,allow_cited_context_additions=false}) {
  if(typeof allow_cited_context_additions!=='boolean')fail('REUSE_OPTION_INVALID');
  assertIndex(original_index);assertIndex(current_index);
  const oldRecords=new Map(original_index.records.map(r=>[r.record_ref.record_id,r]));
  const newRecords=new Map(current_index.records.map(r=>[r.record_ref.record_id,r]));
  const oldEvents=new Map(original_index.events.map(e=>[e.event_id,e]));
  const newEvents=new Map(current_index.events.map(e=>[e.event_id,e]));
  const recordIds=new Set(output.findings.flatMap(f=>claims(f).flatMap(c=>c.record_ids)));
  const eventIds=new Set(output.findings.flatMap(f=>[f.event_id,...f.related_communications.map(c=>c.event_id)]));
  for(const id of recordIds){const owner=oldRecords.get(id)?.owner_event_id;if(owner)eventIds.add(owner);}
  const changed=[],contextAdditions=[];
  for(const id of eventIds){
    const before=oldEvents.get(id),after=newEvents.get(id);
    if(!before||!after){changed.push({kind:'EVENT_MISSING',event_id:id});continue;}
    const bound=r=>pick(r,['record_ref','value','source','held_fields','coded_search_eligible']);
    const owned=e=>({anchor:e.anchor,members:e.members.map(bound)});
    const additions=after.context.filter(record=>!before.context.some(old=>old.record_ref.record_id===record.record_ref.record_id));
    const priorContextUnchanged=before.context.every(record=>after.context.some(next=>isDeepStrictEqual(bound(record),bound(next))));
    const sameFindingCites=record=>output.findings.some(finding=>(finding.event_id===id||finding.related_communications.some(item=>item.event_id===id))
      &&claims(finding).some(claim=>claim.record_ids.includes(record.record_ref.record_id)));
    const permittedAdditions=allow_cited_context_additions&&additions.every(record=>sameFindingCites(record)
      &&isDeepStrictEqual(bound(record),bound(oldRecords.get(record.record_ref.record_id))))
      &&new Set(after.context.map(record=>record.record_ref.record_id)).size===after.context.length;
    if(!isDeepStrictEqual(owned(before),owned(after))||!isDeepStrictEqual(before.context.map(bound),after.context.map(bound))
      &&!(priorContextUnchanged&&permittedAdditions))changed.push({kind:'EVENT_MEMBERSHIP_CHANGED',event_id:id});
    else if(additions.length)contextAdditions.push(...additions.map(record=>({event_id:id,record_ref:clone(record.record_ref)})));
    for(const r of [...before.members,...before.context])recordIds.add(r.record_ref.record_id);
  }
  const fields=['record_ref','value','source','held_fields','coded_search_eligible','owner_event_id','withheld_group_id'];
  for(const id of recordIds){
    const before=oldRecords.get(id),after=newRecords.get(id);
    if(!before||!after){changed.push({kind:'RECORD_MISSING',record_id:id});continue;}
    if(!isDeepStrictEqual(pick(before,fields),pick(after,fields)))changed.push({kind:'SELECTED_RECORD_CHANGED',record_id:id,
      fields:fields.filter(k=>!isDeepStrictEqual(before[k]??null,after[k]??null))});
    if(!after.coded_search_eligible||after.held_fields?.length)changed.push({kind:'HELD_DEPENDENCY',record_id:id});
  }
  const sourceFields=['source_index','source_unit_id','document_id','start_byte','end_byte','text','text_sha256'];
  if(!isDeepStrictEqual(original_index.background_passages.map(p=>pick(p,sourceFields)),current_index.background_passages.map(p=>pick(p,sourceFields))))
    changed.push({kind:'BACKGROUND_SOURCE_CHANGED'});
  return {unchanged:changed.length===0,changed_dependencies:changed,event_ids:[...eventIds],record_ids:[...recordIds],
    source_units_checked:original_index.background_passages.length,
    ...(allow_cited_context_additions?{cited_context_additions:contextAdditions}:{})};
}

function prepareCombinedMeaningAnswer({original_index,meaning_request,checked_result,partition_output,source_check,
  current_index,preview,reuse=null,include_full_source_passages=false,allow_cited_context_additions=false,checked_supplements=null}) {
  if(typeof include_full_source_passages!=='boolean')fail('SOURCE_OPTION_INVALID');
  const selection=meaning_request?.retrieval?.selection;
  const candidate_selection=selection?prepareCombinedSearchCandidates({index:original_index,question:meaning_request.question,
    profile:selection.profile,party_filter:selection.party_filter,neighbour_radius:selection.rules.neighbour_radius}):null;
  const rebuilt=buildCombinedSearchMeaningRequest({index:original_index,question:meaning_request?.question,candidate_selection,
    include_raw_background_fallback:meaning_request?.retrieval?.source_context==='COMPLETE_BACKGROUND_FALLBACK'});
  if(!isDeepStrictEqual(rebuilt,meaning_request))fail('ORIGINAL_REQUEST_INDEX_MISMATCH');
  const checked=validateCombinedSearchMeaning(checked_result?.output,meaning_request,POLICY);
  if(!isDeepStrictEqual(checked,checked_result))fail('CHECKED_RESULT_MISMATCH');
  const partition=partitionCombinedSearchMeaning(partition_output,meaning_request,POLICY);
  const withheld_findings=partition.withheld_findings;
  if(!isDeepStrictEqual(partition.supported_result.output.findings.map(f=>f.id),checked.output.findings.map(f=>f.id)))fail('PARTITION_FINDINGS_MISMATCH');
  const output=checked.output,outputId=contentId('combined-search-meaning-output',output);
  if(source_check?.method!=='AGENT_SOURCE_CHECK'||source_check.request_id!==meaning_request.request_id
    ||source_check.output_id!==outputId||source_check.human_review!==false||source_check.fact_acceptance!==false
    ||!Array.isArray(source_check.audit_sha256)||!source_check.audit_sha256.length
    ||!source_check.audit_sha256.every(h=>/^[a-f0-9]{64}$/.test(h))
    ||!isDeepStrictEqual(source_check.finding_ids,output.findings.map(f=>f.id)))fail('SOURCE_CHECK_BINDING_INVALID');
  const deps=checkMeaningAnswerDependencies({original_index,current_index,output,allow_cited_context_additions});
  if(!deps.unchanged)fail('DEPENDENCIES_CHANGED',deps.changed_dependencies);
  if(preview?.sourceMode!=='shared'||!Array.isArray(preview.draft?.events)||!/^[a-f0-9]{64}$/.test(preview.revision||'')
    ||preview.factAccountId!==current_index.fact_account_id||preview.sourceAccountId!==current_index.source_account_id
    ||preview.eventAccountId!==current_index.event_account_id)fail('CURRENT_PREVIEW_BINDING_INVALID');
  const expectedReuse={original_index_id:original_index.index_id,current_index_id:current_index.index_id,preview_revision:preview?.revision};
  if((original_index.index_id!==current_index.index_id||allow_cited_context_additions)&&!isDeepStrictEqual(reuse,expectedReuse))fail('EXPLICIT_REUSE_REQUIRED');
  const records=new Map(current_index.records.map(r=>[r.record_ref.record_id,r]));
  const events=new Map(current_index.events.map(e=>[e.event_id,e]));
  const sources=new Map(current_index.background_passages.map(s=>[s.source_index,s]));
  const sourceIndices=new Map(current_index.background_passages.map(s=>[s.source_unit_id,s.source_index]));
  const link=id=>{const href=previewLink(current_index,events.get(id),preview);if(!href)fail('CURRENT_EVENT_LINK_UNAVAILABLE');return {event_id:id,href};};
  const claim=(c,findingId,field,position,contextEventId=output.findings.find(f=>f.id===findingId).event_id)=>{
    const unowned=c.record_ids.filter(id=>records.get(id).owner_event_id===null);
    if(unowned.some(id=>!events.get(contextEventId)?.context.some(r=>r.record_ref.record_id===id)))fail('UNOWNED_CONTEXT_UNBOUND');
    return {claim_id:contentId('combined-meaning-answer-claim',{output_id:outputId,finding_id:findingId,field,position}),
    text:c.text??c.label,record_refs:c.record_ids.map(id=>clone(records.get(id).record_ref)),
    evidence:c.record_ids.flatMap(id=>records.get(id).source.filter(s=>c.source_indices.includes(sourceIndices.get(s.source_unit_id)))
      .map(s=>({...clone(s),record_id:id,source_index:sourceIndices.get(s.source_unit_id)}))),
    source_indices:clone(c.source_indices),owning_events:[...new Set(c.record_ids.map(id=>records.get(id).owner_event_id).filter(id=>id!==null))].map(link),
    ...(unowned.length?{context_events:[link(contextEventId)]}:{})};
  };
  const findings=output.findings.map(f=>({id:f.id,kind:f.kind,owning_event:link(f.event_id),
    decision:claim(f.decision,f.id,'decision',0),proposal:{...claim(f.proposal,f.id,'proposal',0),bidder:f.proposal.bidder},
    reasons_state:f.reasons_state,reasons:f.reasons.map((c,i)=>claim(c,f.id,'reasons',i)),
    conditions:f.conditions.map((c,i)=>claim(c,f.id,'conditions',i)),
    qualifications:f.uncertainty.map((text,i)=>claim({text,record_ids:[...new Set(claims(f).flatMap(c=>c.record_ids))],
      source_indices:f.source_indices},f.id,'qualification',i)),
    related_communications:f.related_communications.map((c,i)=>({owning_event:link(c.event_id),claim:claim(c.claim,f.id,'communication',i,c.event_id)})),
    ...(include_full_source_passages?{source_passages:f.source_indices.map(i=>clone(sources.get(i)))}:{}),
    cited_passages:f.source_quotes.map(q=>({source_index:q.source_index,source_unit_id:sources.get(q.source_index).source_unit_id,
      document_id:sources.get(q.source_index).document_id,quotation:q.quotation}))}));
  if(!Array.isArray(withheld_findings)||withheld_findings.some(w=>!w.finding?.id||!w.reason_code||!w.reason))fail('WITHHELD_INVALID');
  const body={schema:'combined-search-answer/1',question:meaning_request.question,status:output.status,
    label:'Saved source-checked example. Not a new or exhaustive search.',
    scope:{original_retrieval:clone(meaning_request.retrieval),complete_source_examination:false,
      not_found_meaning:'No supported finding in the original retrieved scope. This does not establish that no such event occurred.',
      source_only:{status:'NOT_PROMOTED_TO_ANSWER',findings:[],structured_source_only_findings_supplied:false},
      historical_model_limitations:{status:'ORIGINAL_MODEL_REPORTED_SCOPE_NOT_CURRENT_FACTUAL_ANSWER',notes:clone(output.limitations)}},
    findings,withheld_findings:withheld_findings.map(w=>({id:w.finding.id,reason_code:w.reason_code,reason:w.reason,
      source_indices:clone(w.finding.source_indices),status:'WITHHELD_NOT_AN_ANSWER',historical_event_id:w.finding.event_id,
      historical_record_refs:[...new Set(claims(w.finding).flatMap(c=>c.record_ids))].map(id=>clone(meaning_request.records.find(r=>r.record_ref.record_id===id).record_ref))})),
    lineage:{original_request_id:meaning_request.request_id,original_output_id:outputId,original_bindings:clone(meaning_request.bindings),
      source_check:clone(source_check),current_index_id:current_index.index_id,current_preview_revision:preview.revision,
      reuse:original_index.index_id===current_index.index_id?'SAME_INDEX':'EXPLICIT_DEPENDENCY_CHECKED_REUSE',dependencies:deps},
    source_examination:'AGENT_SOURCE_CHECK_OF_LISTED_FINDINGS_ONLY',human_review:'NOT_REVIEWED',fact_acceptance:false};
  if(checked_supplements){
    body.supplemental_findings=require('./checked-search-supplements').prepareCheckedSupplements({review:checked_supplements,index:current_index,question:body.question,outputId,link});
    body.lineage.supplement_review_id=checked_supplements.review_id;
  }
  return {...body,answer_id:contentId('combined-search-answer',body)};
}
module.exports={checkMeaningAnswerDependencies,prepareCombinedMeaningAnswer};
