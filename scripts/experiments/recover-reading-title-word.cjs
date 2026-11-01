'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const {contentId}=require('../../lib/storylines/phase0-analysis');
const {validateCombinedReadingGeneration,readingOutputWords}=require('../../lib/server/combined-reading-generation');
const {saveExclusive}=require('./run-metsera-output-pilot.cjs');
const ROOT=path.resolve(__dirname,'../..'),sha=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const APPROVED={request_id:'combined-reading-generation-request:9bfcdeff66f4769bd5060dfb66db44fa74064138d3a38429d3f035a84b6213c0',
  event_id:'occurrence:5f582e0e76090e840d0a68ac9372ea6d12233a0e3d90e8ab105b5c836370f4c8',
  before:'Second potential buyer indicates interest',after:'Second buyer indicates interest',
  parent:'ea9bd4166ecee305cff088ba2ee7ccc3a85a62c2c96fba8a050ac6c1ef6e200b',successor:'a39fc031c2303bab6ff0085a686e508f59839c00a4bf6c78cd546b4e3cb70372'};
function assertTitleOverrun(output,request,error){
  assert.equal(error,'COMBINED_READING_GENERATION_ACCOUNT_WORD_BUDGET_EXCEEDED');
  assert.throws(()=>validateCombinedReadingGeneration(output,request),value=>value.message===error);
  const words=readingOutputWords(output,request),budget=request.reading_budget.batch;
  assert.equal(words.title_words,budget.title_words+1,'Exactly one excess title word required');
  assert(words.summary_words<=budget.summary_words&&words.detail_words<=budget.detail_words,'Other excess is not recoverable');
}
function verifyTitleRepair(raw,output,request,receipt){
  assert.equal(request.request_id,APPROVED.request_id,'Unapproved title recovery request');
  assert.equal(receipt.event_id,APPROVED.event_id,'Unapproved title recovery event');
  assert.equal(receipt.before.text,APPROVED.before);assert.equal(receipt.after.text,APPROVED.after);
  assert.equal(sha(raw),APPROVED.parent);assert.equal(sha(output),APPROVED.successor);
  const {recovery_id,...body}=receipt;assert.equal(recovery_id,contentId('combined-reading-title-word-recovery',body));
  assert.equal(receipt.schema,'combined-reading-title-word-recovery/1');
  assertTitleOverrun(raw,request,receipt.validation_error);
  assert.equal(receipt.request_id,request.request_id);assert.equal(receipt.parent_output_sha256,sha(raw));
  assert.equal(receipt.successor_output_sha256,sha(output));assert.equal(receipt.source_semantics,'AGENT_SOURCE_REVIEWED');
  assert.equal(receipt.human_review,'NOT_REVIEWED');assert.equal(receipt.fact_acceptance,false);assert.equal(receipt.provider_calls,0);
  const expected=structuredClone(raw),event=expected.proposed_claims.find(row=>row.event_id===receipt.event_id);assert(event);
  assert.deepEqual(event.title,receipt.before);assert.deepEqual(receipt.after.references,receipt.before.references);
  assert.deepEqual(Object.keys(receipt.after).sort(),Object.keys(receipt.before).sort());
  event.title.text=receipt.after.text;assert.deepEqual(expected,output,'Only title text can change');
  const before=readingOutputWords(raw,request),after=readingOutputWords(output,request),budget=request.reading_budget.batch;
  assert.deepEqual(receipt.word_counts,{before,after,budget});
  assert.equal(after.title_words,before.title_words-1);assert.equal(after.title_words,budget.title_words);
  assert.equal(after.summary_words,before.summary_words);assert.equal(after.detail_words,before.detail_words-1);
  validateCombinedReadingGeneration(output,request);
}
function recover(config){
  assert.deepEqual(Object.keys(config).sort(),['directory','event_id','old_text','new_text','rationale'].sort());
  const directory=path.resolve(ROOT,config.directory);assert(directory.startsWith(path.join(ROOT,'.extract-runs')+path.sep));
  assert.equal(fs.realpathSync(directory),directory);const read=name=>JSON.parse(fs.readFileSync(path.join(directory,name)));
  const request=read('request.json'),raw=read('generation.decoded.json').output,failure=read('generation.failure.json');
  assertTitleOverrun(raw,request,failure.error);assert(typeof config.rationale==='string'&&config.rationale.trim());
  const output=structuredClone(raw),event=output.proposed_claims.find(row=>row.event_id===config.event_id);assert(event);
  assert.equal(event.title.text,config.old_text);assert(typeof config.new_text==='string'&&config.new_text.trim());
  const before=structuredClone(event.title);event.title.text=config.new_text;
  const body={schema:'combined-reading-title-word-recovery/1',request_id:request.request_id,generation_id:failure.generation_id,
    event_id:config.event_id,parent_output_sha256:sha(raw),successor_output_sha256:sha(output),before,after:event.title,
    validation_error:failure.error,word_counts:{before:readingOutputWords(raw,request),after:readingOutputWords(output,request),budget:request.reading_budget.batch},
    rationale:config.rationale,source_semantics:'AGENT_SOURCE_REVIEWED',human_review:'NOT_REVIEWED',fact_acceptance:false,provider_calls:0};
  const receipt={...body,recovery_id:contentId('combined-reading-title-word-recovery',body)};
  verifyTitleRepair(raw,output,request,receipt);
  saveExclusive(path.join(directory,'generation.successor.json'),output);
  saveExclusive(path.join(directory,'generation.title-word-recovery.json'),receipt);
  return {recovery_id:receipt.recovery_id,word_counts:receipt.word_counts};
}
module.exports={recover,verifyTitleRepair,assertTitleOverrun};
if(require.main===module)console.log(JSON.stringify(recover(JSON.parse(fs.readFileSync(process.argv[2])))));
