'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {hostedQuestionDependencies}=require('../../lib/server/hosted-combined-question-runtime');
const {createHostedQuestionWorker,recoverSavedExecution}=require('../../lib/server/hosted-combined-question-service');
const {registeredCombinedReadingSearchRuntime}=require('../../lib/server/registered-combined-reading-search');
const {createQuestionCliGenerator}=require('../../lib/server/combined-question-cli');
const {saveExclusive}=require('./run-metsera-output-pilot.cjs');
async function run(env=process.env){
 assert(!env.VERCEL,'Question CLI worker must run locally');
 const directory=env.STORYLINES_QUESTION_JOURNAL_DIRECTORY;
 assert(directory&&path.isAbsolute(directory),'Absolute question journal directory required');
 fs.mkdirSync(directory,{recursive:true,mode:0o700});
 assert(!fs.lstatSync(directory).isSymbolicLink()&&(fs.statSync(directory).mode&0o077)===0,'Private journal directory required');
 const dependencies=hostedQuestionDependencies(env);
 const runtime=await registeredCombinedReadingSearchRuntime();
 const worker=createHostedQuestionWorker({...dependencies,workerId:dependencies.hostId,
  loadInput:request=>runtime.questionInput(request.selection),
  saveExecution:async(job,result)=>saveExclusive(path.join(directory,job.job_id.split(':')[1],'checked-execution.json'),{job_id:job.job_id,claim_token:job.claim.token,...result}),
  generator:job=>{
   const folder=path.join(directory,job.job_id.split(':')[1]);
   fs.mkdirSync(folder,{mode:0o700});
   return createQuestionCliGenerator({directory:folder,index_id:job.request.index_id,reading_revision:job.request.selection.reading_revision});
  }});
 return worker.runOne();
}
async function main(){
 if(process.argv[2]==='--recover-saved'){
  const job_id=process.argv[3];assert(process.argv.length===4&&/^hosted-combined-question-job:[a-f0-9]{64}$/.test(job_id));
  assert(!process.env.VERCEL,'Recovery must run locally');
  const directory=process.env.STORYLINES_QUESTION_JOURNAL_DIRECTORY;assert(directory&&path.isAbsolute(directory));
  const file=path.join(directory,job_id.split(':')[1],'checked-execution.json');
  const stat=fs.lstatSync(file);assert(stat.isFile()&&!stat.isSymbolicLink()&&stat.size<=1500000);
  const execution=JSON.parse(fs.readFileSync(file,'utf8'));
  const {store}=hostedQuestionDependencies();const runtime=await registeredCombinedReadingSearchRuntime();
  const result=await recoverSavedExecution({store,job_id,execution,loadInput:request=>runtime.questionInput(request.selection)});
  process.stdout.write(JSON.stringify({job_id,state:result?.state||'SAVE_UNCERTAIN'})+'\n');return;
 }
 const serve=process.argv.slice(2).join(' ')==='--serve';
 assert(serve||process.argv.length===2,'Only --serve is supported');
 let stopped=false;process.once('SIGTERM',()=>{stopped=true;});process.once('SIGINT',()=>{stopped=true;});
 do{const result=await run();if(result.state!=='IDLE')process.stdout.write(JSON.stringify(result)+'\n');
  if(!serve||stopped)break;
  await new Promise(resolve=>setTimeout(resolve,5000));
 }while(!stopped);
}
if(require.main===module)main().catch(()=>{
 process.stderr.write('Question worker stopped. Inspect saved job state before attempting recovery.\n');process.exitCode=1;
});
module.exports={run};
