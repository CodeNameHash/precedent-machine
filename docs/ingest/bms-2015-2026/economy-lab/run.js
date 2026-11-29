'use strict';

// No credentials or hosted writes. Run from the repo root, passing the local
// directory of prepared SEC packages used by measure-prompt-bytes.js.
const fs=require('node:fs');
const path=require('node:path');
const assert=require('node:assert/strict');
const crypto=require('node:crypto');
const {measure}=require('../measure-prompt-bytes');
const {methods,bytes}=require('./encoding');
const {retrievalTrials}=require('./retrieval');
const {workloadTrials}=require('./workload');
const {profileTrials}=require('./profiles');
const hash=v=>crypto.createHash('sha256').update(v).digest('hex');

async function capture(dir) {
  const cases=new Map();
  await measure(dir,true,(m,message,system)=>{
    if (!cases.has(m.deal)) {
      const source=fs.readFileSync(path.join(dir,m.deal,'canonical.txt'),'utf8');
      const expected=require('../evidence-index.json').deals.find(d=>d.deal===m.deal);
      assert.equal(hash(source),expected.canonical_text_sha256);
      assert.equal(m.raw_sha256,expected.raw_sha256);
      cases.set(m.deal,{deal:m.deal,section:m.section,cohort:m.cohort,family:m.family,raw_sha256:m.raw_sha256,canonical_sha256:hash(source),source,messages:{}});
    }
    cases.get(m.deal).messages[message.call_kind]={message,system};
  });
  for(const record of cases.values()) assert.ok(record.messages.EXTRACTION && record.messages.ROUTING && record.messages.RESIDUAL,record.deal);
  assert.equal(cases.size,7);
  return [...cases.values()];
}
function encodeTrials(records) {
  return methods.map(([id,hypothesis,encode,expand,decision,reason])=>{
    const cases=records.map(({deal,section,messages})=>{
      const {message,system}=messages.EXTRACTION;
      const result=encode(message);
      const restored=expand(structuredClone(result));
      assert.deepEqual(restored,message,id+' failed complete request reconstruction on '+deal);
      return {deal,section,baseline_bytes:Buffer.byteLength(system)+bytes(message),
        candidate_bytes:Buffer.byteLength(system)+(typeof result==='string'?Buffer.byteLength(result):bytes(result)),exact_round_trip:true};
    });
    return {id,hypothesis,domain:'request representation',test:'Encode, independently decode, and deep-compare every request field. Includes original system prompt; experimental encodings except exact and nested omit model-facing decoder instructions.',decision,reason,cases};
  });
}

async function main(dir) {
  const records=await capture(dir);
  const workloads=await workloadTrials(records);
  const selection= retrievalTrials(records);
  const sensitivity=new Map([['authored-paragraphs','owned-only'],['paragraph-fingerprint','exact-text']]);
  const controls=[...workloads.controls,...selection.filter(m=>sensitivity.has(m.id)).map(m=>({...m,parent:sensitivity.get(m.id)}))];
  const methods=[...encodeTrials(records),...selection.filter(m=>!sensitivity.has(m.id)),...await profileTrials(dir),...workloads.methods];
  assert.equal(new Set(methods.map(m=>m.id)).size,methods.length);
  const existing=new Set(['exact-text','nested-ranges','route-by-rule','merge-residual','derived-statement','fact-guidance','fact-lines','output-offsets','all-family-extraction','selective-part-retry','prune-target-domains','quota-circuit']);
  for(const row of methods) row.lineage=existing.has(row.id)?'previously proposed; exercised in this run':'experiment or integration comparison in this suite';
  console.log(JSON.stringify({version:1,scope:'Seven signed SEC exhibits, one selected section per agreement. No external provider calls. Do not add savings across methods.',
    sources:records.map(({source,messages,...r})=>({...r,stage_bytes:Object.fromEntries(Object.entries(messages).map(([k,v])=>[k,Buffer.byteLength(v.system)+bytes(v.message)]))})),
    method_count:methods.length,methods,controls},null,2));
}
module.exports={capture,encodeTrials};
if (require.main===module) main(process.argv[2]).catch(e=>{console.error(e);process.exitCode=1;});
