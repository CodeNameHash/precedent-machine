'use strict';
const assert=require('node:assert/strict');
const {createClient}=require('@supabase/supabase-js');
const {loadOrdinaryAnalysisJobStoreConfig}=require('./ordinary-analysis-job-store');
const {createHostedQuestionStore}=require('./hosted-combined-question-store');
const {createHostedQuestionService}=require('./hosted-combined-question-service');
const {registeredCombinedReadingSearchRuntime}=require('./registered-combined-reading-search');
function hostedQuestionDependencies(env=process.env){
 assert(env.STORYLINES_HOSTED_QUESTIONS_ENABLED==='1','Hosted questions disabled');
 const hostId=env.STORYLINES_QUESTION_WORKER_HOST;
 assert(typeof hostId==='string'&&/^[a-zA-Z0-9][a-zA-Z0-9._:@/-]{0,127}$/.test(hostId),'Question worker host required');
 const {url,serviceKey}=loadOrdinaryAnalysisJobStoreConfig(env);
 const client=createClient(url,serviceKey,{auth:{persistSession:false,autoRefreshToken:false}});
 return {store:createHostedQuestionStore({client}),hostId};
}
async function hostedQuestionRuntime(){
 return createHostedQuestionService({...hostedQuestionDependencies(),searchRuntime:await registeredCombinedReadingSearchRuntime()});
}
module.exports={hostedQuestionDependencies,hostedQuestionRuntime};
