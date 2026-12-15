'use strict';
const assert=require('node:assert/strict');
const path=require('node:path');
const {createHash}=require('node:crypto');
const PRE_HOOK_SHA='2305dae4acd6bc4fb3362eab8680cd8d6937427470976b23b6a2879fb49897ed';
const POST_HOOK_SHA='897e320199c58342f628515fd8bd20465801ee9ed3e7ff56d6a7c7be47912338';
function executionBytes(file,config,bytes){
  if(path.basename(file)!=='prepare-existing-deal-reading.cjs'||config?.retained_context_review_file
    ||config?.owned_proposal_card_policy==='CURRENT_CONTACT_OWNED_PROPOSAL_V1')return bytes;
  assert.equal(createHash('sha256').update(bytes).digest('hex'),POST_HOOK_SHA,'Context hook code changed');
  const text=bytes.toString('utf8'),seen=[];
  const projected=text.replace(/\/\* RETAINED_CONTEXT_HOOK_(\d+)_BEGIN \*\/[\s\S]*?\/\* RETAINED_CONTEXT_HOOK_\1_END \*\//g,(block,id)=>{seen.push(Number(id));return '';});
  assert.deepEqual(seen,[1,2,3,4,5,6],'Context hook markers changed');
  assert(!projected.includes('RETAINED_CONTEXT_HOOK_'),'Unexpected context hook marker');
  assert.equal(createHash('sha256').update(projected).digest('hex'),PRE_HOOK_SHA,'Default preparation code changed');
  return Buffer.from(projected);
}
module.exports={executionBytes,PRE_HOOK_SHA};
