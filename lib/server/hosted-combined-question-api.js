'use strict';
const {authenticateReviewer,assertSameOriginWrite}=require('./phase1b-review-route');
const {privateEnvironment,selectionFromQuery}=require('./registered-combined-reading-page');
const fields=['selection_kind','registration_key','transaction_id','reading_revision'];
function createHostedQuestionHandler({environment=()=>process.env,authenticate=authenticateReviewer,runtimeProvider,clock=()=>Date.now()}){
 return async(req,res)=>{
  res.setHeader('Cache-Control','private, no-store, max-age=0');
  res.setHeader('Vary','Authorization');
  const reject=(code,error)=>res.status(code).json({error});
  const env=environment();
  if(!privateEnvironment(env)||env.STORYLINES_HOSTED_QUESTIONS_ENABLED!=='1')return reject(404,'Unavailable');
  let reviewer;
  try{reviewer=authenticate(req,env);}catch{return reject(401,'Sign in with an authorised reviewer credential.');}
  if(!['GET','POST'].includes(req.method)){res.setHeader('Allow','GET, POST');return reject(405,'Method not allowed');}
  const write=req.method==='POST',input=write?req.body:req.query;
  if(write){
   try{assertSameOriginWrite(req);}catch{return reject(403,'Same-origin request required');}
   if(!/^application\/json(?:;|$)/i.test(req.headers['content-type']||''))return reject(415,'JSON required');
   if(Object.keys(req.query||{}).length)return reject(400,'Unexpected query');
  }
  const keys=[...fields,'index',write?'question':'job_id'].sort().join('|');
  if(!input||Array.isArray(input)||Object.keys(input).sort().join('|')!==keys||
   Object.values(input).some(v=>typeof v!=='string')||Buffer.byteLength(JSON.stringify(input))>4096||
   !/^[a-f0-9]{64}$/.test(input.reading_revision)||!/^[a-f0-9]{64}$/.test(input.transaction_id)||
   input.selection_kind!=='COMBINED_READING'||!/^[a-zA-Z0-9][a-zA-Z0-9._:@/-]{0,127}$/.test(input.registration_key)||
   !/^combined-search-index:[a-f0-9]{64}$/.test(input.index)||
   (write?(input.question.trim().length<3||input.question.length>512):!/^hosted-combined-question-job:[a-f0-9]{64}$/.test(input.job_id)))return reject(400,'Invalid question request');
  let selection;
  try{selection=selectionFromQuery(input,input.transaction_id);}catch{return reject(400,'Invalid reading selection');}
  try{
   const service=await runtimeProvider();
   const common={selection,index_id:input.index,reviewer_id:reviewer.reviewer_id};
   const job=write?await service.submit({...common,question:input.question}):await service.read({...common,job_id:input.job_id});
   const state=job.state==='RUNNING'&&clock()-Date.parse(job.claim.started_at)>45*60*1000?'PENDING':job.state;
   return res.status(['QUEUED','RUNNING'].includes(state)?202:200).json({job_id:job.job_id,state,
    reading_revision:selection.reading_revision,index_id:input.index,
    question:job.request.question,answer:job.answer,failure_code:job.failure_code});
  }catch(error){
   if(/changed|CHANGED/.test(error.message))return reject(409,'Saved version changed. Reload this page.');
   if(error.message==='Unknown question')return reject(404,'Saved question unavailable');
   return reject(503,'Question unavailable. No automatic retry was started.');
  }
 };
}
module.exports={createHostedQuestionHandler};
