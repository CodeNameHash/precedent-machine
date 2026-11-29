'use strict';
const fs=require('node:fs'),Module=require('node:module'),path=require('node:path');
let state=null;
const filename=path.resolve(__dirname,'../../scripts/experiments/assemble-inphi-reviewed-connected-reading.cjs'),originalLoad=Module._load;
const accountSummary={SCOPED_OUTPUT_SCHEMA:'combined-reading-account-summary-scope-output/1',
 buildCombinedReadingAccountSummaryRequest(input){return {instruction_version:input.instruction_version,
  request_id:input.instruction_version==='ACCOUNT_CLARITY_V1'?'clarity':'concision',events:(state.request_events||state.stage.current.reading.draft.events).map(event=>({event_id:event.id,card:structuredClone(event.card)})),
  ...(input.concision_plan?{concision_plan:input.concision_plan}:{})};},
 createCombinedReadingAccountSummaryScope(request,event_ids){return {request_id:request.request_id,event_ids:[...event_ids],scope_id:'scope:'+event_ids.length};},
 validateCombinedReadingAccountSummaryScopeOutput(){return true;}};
const planApi={createMeasuredConcisionPlan({request,partitions,excluded_keep_event_ids}){return {schema:'combined-summary-concision-plan/1',plan_id:'plan:fixed',
 original_request_id:request.request_id,current_card_words:3373,staged_proposal_card_words:3373,target_card_words:2400,required_reduction:973,
 allocation_basis:'CURRENT_RENDERED_SUBSTANCE_WEIGHT_NOT_EQUAL_PER_CARD',allocation_status:'FLEXIBLE_RECOMMENDATIONS_GLOBAL_LIMIT_ONLY',excluded_keep_event_ids:[...excluded_keep_event_ids],
 prior_proposals:[],prior_proposals_trust:'UNAPPLIED_SUGGESTIONS_NOT_ACCEPTED_FACTS',scopes:[{event_ids:[...partitions[0]],current_words:3373,recommended_words:2400}]};},
 createSealedHiddenConcisionKeep({request,reading,event_ids}){return {schema:'combined-summary-concision-hidden-keep/1',request_id:request.request_id,
  reading_revision:reading.revision,event_ids:[...event_ids],cards:event_ids.map(id=>structuredClone(reading.draft.events.find(event=>event.id===id).card)),
  output:{events:event_ids.map(event_id=>({event_id,outcome:'KEEP'}))},keep_id:'keep:fixed'};}};
const runner={packCombinedAccountSummaryRequest(request,scope){const prompt='PROMPT',large=state.oversize?2000001:prompt.length,
 sizes={raw_request_bytes:1,packed_request_bytes:1,prompt_bytes:large,local_dictionary_bytes:1,model_input_bytes:1,prompt_characters:large,
 native_character_limit:1048576,byte_limit:1000000,token_count:null,token_count_basis:'NO_EXISTING_LOCAL_TOKENIZER',model_context_fit:'NOT_ESTABLISHED_BY_BYTE_CHECK'};
 return {request,scope,model_input:{scope},encoded:{model_request:{request_id:request.request_id},reference_binding:{dictionary:[]}},prompt,sizes,
  within_byte_limit:!state.oversize,within_native_character_limit:!state.oversize};}};
Module._load=function(request,parent,isMain){if(parent?.filename===filename){
 if(request==='../../storylines/lib/server/combined-reading-account-summary')return accountSummary;
 if(request==='../../storylines/lib/server/combined-summary-concision-plan')return planApi;
 if(request==='./run-combined-account-summary.cjs')return runner;
}return originalLoad(request,parent,isMain);};
const source=fs.readFileSync(filename,'utf8')+'\nmodule.exports.__concisionTest={loadFixedSourceOutline,concisionFiles,setState(value){readCommittedFinalInput=()=>value.committed;finalInput=()=>({});prepareAppliedReading=async()=>value.stage;loadFixedSourceOutline=()=>value.outline;}};\n',
 compiled=new Module(filename,module);compiled.filename=filename;compiled.paths=Module._nodeModulePaths(path.dirname(filename));
try{compiled._compile(source,filename);}finally{Module._load=originalLoad;}
module.exports={...compiled.exports.__concisionTest,prepare:compiled.exports.prepareAndSaveFixedInphiAccountConcision,
 setState(value){state=value;compiled.exports.__concisionTest.setState(value);}};
