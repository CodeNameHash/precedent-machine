'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {contentId}=require('../storylines/phase0-analysis');
const {answerCombinedQuestion}=require('./combined-question-answer');
const {createQuestionCliGenerator}=require('./combined-question-cli');
const {saveExclusive}=require('../../scripts/experiments/run-metsera-output-pilot.cjs');

function createQuestionJobs({directory,generator=createQuestionCliGenerator}={}) {
  assert(path.isAbsolute(directory));
  fs.mkdirSync(directory,{recursive:true,mode:0o700});
  assert(fs.lstatSync(directory).isDirectory()&&!fs.lstatSync(directory).isSymbolicLink());
  assert((fs.statSync(directory).mode&0o077)===0);
  const running=new Map();
  const failures=new Set();
  function location(job_id){
    assert(/^combined-question-job:[a-f0-9]{64}$/.test(job_id),'Invalid question job');
    return path.join(directory,job_id.split(':')[1]);
  }
  function read({job_id,index_id,reading_revision}) {
    const folder=location(job_id),binding=JSON.parse(fs.readFileSync(path.join(folder,'request.json'),'utf8'));
    assert.equal(contentId('combined-question-job',binding),job_id,'Question binding changed');
    assert.equal(binding.index_id,index_id,'Search revision changed');
    assert.equal(binding.reading_revision,reading_revision,'Reading revision changed');
    const resultFile=path.join(folder,'result.json'),failureFile=path.join(folder,'failure.json');
    if(failures.has(job_id)||fs.existsSync(failureFile))return {job_id,...binding,state:'FAILED'};
    if(fs.existsSync(resultFile)){
      const answer=JSON.parse(fs.readFileSync(resultFile,'utf8'));
      const {answer_id,...body}=answer;
      assert.equal(contentId('combined-question-answer',body),answer_id,'Question answer changed');
      assert.equal(answer.index_id,index_id);assert.equal(answer.question,binding.question);
      return {job_id,...binding,state:'COMPLETE',answer};
    }
    return {job_id,...binding,state:running.has(job_id)?'RUNNING':'PENDING'};
  }
  function submit({index,reading_revision,question}) {
    assert(/^[a-f0-9]{64}$/.test(reading_revision));
    assert(typeof question==='string'&&question.trim().length>=3&&question.length<=512);
    const binding={schema:'combined-question-job/1',index_id:index.index_id,reading_revision,question,
      pipeline:'combined-question-answer/2',provider:'codex-cli',model:'gpt-6-astra',reasoning_effort:'medium'};
    const job_id=contentId('combined-question-job',binding),folder=location(job_id);
    try{fs.mkdirSync(folder,{mode:0o700});}catch(error){
      if(error.code!=='EEXIST')throw error;
      return read({job_id,index_id:index.index_id,reading_revision});
    }
    saveExclusive(path.join(folder,'request.json'),binding);
    const snapshot=structuredClone(index);
    const task=Promise.resolve().then(async()=>{
      try{
        const generate=generator({directory:folder,index_id:binding.index_id,reading_revision});
        const answer=await answerCombinedQuestion({index:snapshot,expected_index_id:binding.index_id,question,generate});
        const pendingFile=path.join(folder,'result.pending.json');
        saveExclusive(pendingFile,answer);
        fs.renameSync(pendingFile,path.join(folder,'result.json'));
      }catch(error){
        failures.add(job_id);
        try{saveExclusive(path.join(folder,'failure.json'),{code:'QUESTION_FAILED',message:String(error.message).slice(0,500)});}
        catch{ /* A storage failure must not become an unhandled background rejection. */ }
      }
      finally{running.delete(job_id);}
    });
    running.set(job_id,task);
    return read({job_id,index_id:index.index_id,reading_revision});
  }
  function list({index_id,reading_revision,limit=20}) {
    assert(Number.isInteger(limit)&&limit>=1&&limit<=50);
    const folders=fs.readdirSync(directory,{withFileTypes:true})
      .filter(entry=>entry.isDirectory()&&/^[a-f0-9]{64}$/.test(entry.name))
      .map(entry=>({name:entry.name,time:fs.statSync(path.join(directory,entry.name)).mtimeMs}))
      .sort((a,b)=>b.time-a.time||a.name.localeCompare(b.name)).slice(0,1000);
    const results=[];
    for(const folder of folders){
      try{
        const job=read({job_id:'combined-question-job:'+folder.name,index_id,reading_revision});
        results.push({job_id:job.job_id,question:job.question,state:job.state});
        if(results.length===limit)break;
      }catch{ /* Do not expose another version or an unverifiable saved answer. */ }
    }
    return results;
  }
  return {submit,read,list,wait:job_id=>running.get(job_id)||Promise.resolve()};
}
module.exports={createQuestionJobs};
