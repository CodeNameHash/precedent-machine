'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {verifyTitleRepair}=require('../scripts/experiments/recover-reading-title-word.cjs');
const {recoveredGeneration}=require('../scripts/experiments/assemble-existing-deal-reading-with-summary-recovery.cjs');
const {readingOutputWords}=require('../lib/server/combined-reading-generation');
test('Karuna exact one-word title correction replays without changed source or actors',t=>{
  const directory=path.resolve(__dirname,'../.extract-runs/bms-karuna-reading-sol-20261110/batch-04');
  if(!fs.existsSync(path.join(directory,'generation.title-word-recovery.json')))return t.skip('Private recovery unavailable');
  const read=name=>JSON.parse(fs.readFileSync(path.join(directory,name)));
  const request=read('request.json'),raw=read('generation.decoded.json').output,output=read('generation.successor.json'),receipt=read('generation.title-word-recovery.json');
  verifyTitleRepair(raw,output,request,receipt);
  assert.equal(readingOutputWords(raw,request).title_words,60);assert.equal(readingOutputWords(output,request).title_words,59);
  assert.equal(receipt.before.text,'Meury and Coughlin update Karuna Board');
  assert.equal(receipt.after.text,'Meury and Coughlin update Board');
  assert(request.source_units.find(unit=>unit.index===40).text.includes('Messrs. Meury and Coughlin updated the members of the Karuna Board'));
  const {batch_index,batch_request_id,...binding}=read('reviewed-grouping-binding.json'),requests=[];requests[batch_index]=request;
  assert.deepEqual(recoveredGeneration(directory,{binding,requests}).output,output);
  for(const mutate of [
    value=>{value.proposed_claims.find(event=>event.event_id===receipt.event_id).title.text='Meury and Boerner update Board';},
    value=>{value.proposed_claims.find(event=>event.event_id===receipt.event_id).title.references=[];},
    value=>{value.proposed_claims[0].summary[0].text+=' changed';}
  ]){const changed=structuredClone(output);mutate(changed);assert.throws(()=>verifyTitleRepair(raw,changed,request,receipt));}
});
test('Karuna four exact title compressions retain timing, actors and confirmatory diligence',t=>{
  const directory=path.resolve(__dirname,'../.extract-runs/bms-karuna-reading-batch06-retry-sol-20261110');
  if(!fs.existsSync(path.join(directory,'generation.title-set-recovery.json')))return t.skip('Private recovery unavailable');
  const read=name=>JSON.parse(fs.readFileSync(path.join(directory,name)));
  const request=read('request.json'),raw=read('generation.decoded.json').output,output=read('generation.successor.json'),receipt=read('generation.title-set-recovery.json');
  const {verifyTitleSet}=require('../scripts/experiments/recover-reading-title-set.cjs');
  verifyTitleSet(raw,output,request,receipt);assert.equal(receipt.changes.length,4);
  assert.equal(readingOutputWords(raw,request).title_words,64);assert.equal(readingOutputWords(output,request).title_words,60);
  const restored=structuredClone(output);for(const change of receipt.changes)restored.proposed_claims.find(event=>event.event_id===change.event_id).title=change.before;
  assert.deepEqual(restored,raw);
  const {batch_index,batch_request_id,...binding}=read('reviewed-grouping-binding.json'),requests=[];requests[batch_index]=request;
  assert.deepEqual(recoveredGeneration(directory,{binding,requests}).output,output);
  const changed=structuredClone(output);changed.proposed_claims[4].summary[0].text=changed.proposed_claims[4].summary[0].text.replace('next-day','same-day');
  assert.throws(()=>verifyTitleSet(raw,changed,request,receipt));
});
