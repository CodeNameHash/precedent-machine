'use strict';
const path=require('node:path');
const {localSearchRequest,loadLocalSearchSelection}=require('./combined-reading-search');
const {resolveLocalMeaningSelection}=require('./local-combined-meaning-answer');
const {assertSameOriginWrite}=require('./phase1b-review-route');
const {createQuestionJobs}=require('./combined-question-jobs');
let jobs;
function defaultJobs(){return jobs||(jobs=createQuestionJobs({directory:path.join(require('../root').storylinesRoot(),'.extract-runs/combined-question-jobs')}));}
function createLocalQuestionHandler({environment=()=>process.env.NODE_ENV,resolve=resolveLocalMeaningSelection,
  load=loadLocalSearchSelection,runtime=defaultJobs}={}){
  return async(req,res)=>{
    res.setHeader('Cache-Control','private, no-store, max-age=0');
    const reject=(status,error)=>res.status(status).json({error});
    if(!localSearchRequest(req,environment()))return reject(404,'Unavailable');
    if(!['GET','POST'].includes(req.method)){res.setHeader('Allow','GET, POST');return reject(405,'Method not allowed');}
    const write=req.method==='POST',input=write?req.body:req.query;
    if(write){
      try{assertSameOriginWrite(req);}catch{return reject(403,'Same-origin request required');}
      if(!/^application\/json(?:;|$)/i.test(req.headers['content-type']||''))return reject(415,'JSON required');
      if(Object.keys(req.query||{}).length)return reject(400,'Unexpected query');
    }
    const keys=write?'index|question|revision':'index|job_id|revision';
    if(!input||Array.isArray(input)||Object.keys(input).sort().join('|')!==keys||
      Object.values(input).some(v=>typeof v!=='string')||Buffer.byteLength(JSON.stringify(input))>4096||
      !/^[a-f0-9]{64}$/.test(input.revision)||!/^combined-search-index:[a-f0-9]{64}$/.test(input.index)||
      (write?(input.question.trim().length<3||input.question.length>512):!/^combined-question-job:[a-f0-9]{64}$/.test(input.job_id)))
      return reject(400,'Invalid question request');
    try{
      const selected=await resolve(input.revision);
      if(!selected)return reject(404,'Reading unavailable');
      if(selected.indexId!==input.index)return reject(409,'Search version changed');
      const {prepared}=await load(input.revision);
      if(prepared.index.index_id!==input.index)return reject(409,'Search version changed');
      const service=await runtime();
      const result=write?service.submit({index:prepared.index,reading_revision:input.revision,question:input.question}):
        service.read({job_id:input.job_id,index_id:input.index,reading_revision:input.revision});
      return res.status(result.state==='RUNNING'?202:200).json(result);
    }catch(error){
      if(error.code==='ENOENT')return reject(404,'Saved question unavailable');
      if(/changed|CHANGED/.test(error.message))return reject(409,'Saved version changed');
      return reject(503,'Question unavailable. No automatic retry was started.');
    }
  };
}
module.exports={createLocalQuestionHandler};
