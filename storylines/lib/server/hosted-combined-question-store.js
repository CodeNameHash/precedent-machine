'use strict';
const assert=require('node:assert/strict');
const {validateJob,validateTransition}=require('./hosted-combined-question-job');
const TABLE='storyline_combined_question_jobs';
function createHostedQuestionStore({client}){
  assert(client&&typeof client.from==='function');
  const checked=value=>structuredClone(validateJob(value));
  const result=response=>{if(!response||response.error)throw Error('HOSTED_QUESTION_STORE_FAILED');return response.data;};
  function row(job){return {job_id:job.job_id,host_id:job.request.host_id,reviewer_id:job.request.reviewer_id,
    reading_revision:job.request.selection.reading_revision,index_id:job.request.index_id,status:job.state,version:job.version,state:job};}
  async function get(jobId){
    assert(/^hosted-combined-question-job:[a-f0-9]{64}$/.test(jobId));
    const data=result(await client.from(TABLE).select('state').eq('job_id',jobId).maybeSingle());
    if(data===null)return null;
    const job=checked(data.state);assert.equal(job.job_id,jobId);return job;
  }
  return {
    get,
    async create(job){
      job=checked(job);assert.equal(job.state,'QUEUED');
      const response=await client.from(TABLE).insert(row(job)).select('state').single();
      if(response?.error?.code==='23505'){
        const prior=await get(job.job_id);assert(prior);assert.deepEqual(prior.request,job.request);return prior;
      }
      const saved=checked(result(response)?.state);assert.deepEqual(saved,job);return saved;
    },
    async compareAndSwap(previous,next){
      validateTransition(previous,next);
      const data=result(await client.from(TABLE).update(row(checked(next))).eq('job_id',previous.job_id)
        .eq('version',previous.version).select('state').maybeSingle());
      if(data===null)return null;const saved=checked(data.state);assert.deepEqual(saved,next);return saved;
    },
    async listQueued({hostId,limit=10}){
      assert(typeof hostId==='string'&&/^[a-zA-Z0-9][a-zA-Z0-9._:@/-]{0,127}$/.test(hostId));
      assert(Number.isInteger(limit)&&limit>=1&&limit<=25);
      const data=result(await client.from(TABLE).select('state').eq('host_id',hostId).eq('status','QUEUED')
        .order('created_at',{ascending:true}).limit(limit));
      assert(Array.isArray(data)&&data.length<=limit);
      return data.map(item=>{const job=checked(item.state);assert(job.state==='QUEUED'&&job.request.host_id===hostId);return job;});
    }
  };
}
module.exports={createHostedQuestionStore};
