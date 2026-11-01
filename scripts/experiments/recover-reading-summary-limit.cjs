'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const {isDeepStrictEqual:equal}=require('node:util');
const {validateCombinedReadingGeneration,readingOutputWords}=require('../../lib/server/combined-reading-generation');
const {contentId}=require('../../lib/storylines/phase0-analysis');
const {saveExclusive}=require('./run-metsera-output-pilot.cjs');
const ROOT=path.resolve(__dirname,'../..'),BASE=path.join(ROOT,'.extract-runs');
const sha=value=>createHash('sha256').update(typeof value==='string'||Buffer.isBuffer(value)?value:JSON.stringify(value)).digest('hex');
const read=file=>JSON.parse(fs.readFileSync(file));
const CARD_REQUEST='combined-reading-generation-request:e94edee0fe9411c71a474b124465fc88fd3eedda9bc08c3f83f6f9bee879ec94';
const CARD_EVENT='occurrence:fae3a0e3a9e7aca246694fe4cb76e0fbdef15657750d892f879575e31414e719';
function assertExactCardRecovery(raw,successor,request){
  assert.equal(request.request_id,CARD_REQUEST,'Unapproved card-total recovery');
  assert.deepEqual(readingOutputWords(raw,request),{card_words:138,title_words:28,summary_words:66,detail_words:364});
  assert.deepEqual(request.reading_budget.batch,{card_words:136,title_words:28,summary_words:66,detail_words:1329});
  const expected=structuredClone(raw),event=expected.proposed_claims.find(row=>row.event_id===CARD_EVENT);assert(event);
  assert.equal(event.summary[0].text,'Cougar management joined the sessions.');
  if(successor){
    event.summary[0].text='Cougar management attended.';
    assert.deepEqual(successor,expected,'Only the approved two-word summary compression may change');
    assert.deepEqual(readingOutputWords(successor,request),{card_words:136,title_words:28,summary_words:64,detail_words:362});
  }
}
function assertRecoverableLimit(output,request,error){
  assert(['COMBINED_READING_GENERATION_SUMMARY_LIMIT','COMBINED_READING_GENERATION_ACCOUNT_WORD_BUDGET_EXCEEDED'].includes(error));
  assert.throws(()=>validateCombinedReadingGeneration(output,request),value=>value.message===error);
  if(error==='COMBINED_READING_GENERATION_ACCOUNT_WORD_BUDGET_EXCEEDED'){
    const words=readingOutputWords(output,request),budget=request.reading_budget.batch;
    if(words.summary_words<=budget.summary_words)assertExactCardRecovery(output,null,request);
    assert(words.title_words<=budget.title_words&&words.detail_words<=budget.detail_words,'Non-summary excess is not recoverable');
  }
}
function recover(config){
  const directory=path.resolve(ROOT,config.directory);
  assert(directory.startsWith(BASE+path.sep)&&fs.realpathSync(directory)===directory);
  const request=read(path.join(directory,'request.json')),decoded=read(path.join(directory,'generation.decoded.json'));
  const failure=read(path.join(directory,'generation.failure.json'));
  assertRecoverableLimit(decoded.output,request,failure.error);
  assert.deepEqual(Object.keys(config).sort(),['directory','event_id','new_text','old_text','rationale','summary_index'].sort());
  assert(typeof config.rationale==='string'&&config.rationale.trim()&&config.rationale.length<=500);
  const successor=structuredClone(decoded.output),event=successor.proposed_claims.find(row=>row.event_id===config.event_id);
  assert(event&&Number.isSafeInteger(config.summary_index)&&event.summary[config.summary_index]);
  const row=event.summary[config.summary_index];assert.equal(row.text,config.old_text);
  assert(typeof config.new_text==='string'&&config.new_text.trim()&&config.new_text!==config.old_text);
  const before=structuredClone(row);row.text=config.new_text;
  const validated=validateCombinedReadingGeneration(successor,request);
  require('./approved-summary-recoveries.cjs').verifyApprovedSummaryRecovery(decoded.output,successor,request);
  if(failure.error==='COMBINED_READING_GENERATION_ACCOUNT_WORD_BUDGET_EXCEEDED'
    &&readingOutputWords(decoded.output,request).summary_words<=request.reading_budget.batch.summary_words)
    assertExactCardRecovery(decoded.output,successor,request);
  const after=structuredClone(row),body={schema:'combined-reading-summary-limit-recovery/1',request_id:request.request_id,
    generation_id:failure.generation_id,event_id:config.event_id,summary_index:config.summary_index,
    parent_output_sha256:sha(decoded.output),successor_output_sha256:sha(successor),before,after,
    rationale:config.rationale,source_semantics:'AGENT_SOURCE_REVIEWED',human_review:'NOT_REVIEWED',fact_acceptance:false,provider_calls:0};
  if(failure.error==='COMBINED_READING_GENERATION_ACCOUNT_WORD_BUDGET_EXCEEDED'){
    body.validation_error=failure.error;
    body.word_counts={before:readingOutputWords(decoded.output,request),after:readingOutputWords(successor,request),budget:request.reading_budget.batch};
    assert(body.word_counts.after.summary_words<body.word_counts.before.summary_words);
  }
  const receipt={...body,recovery_id:contentId('combined-reading-summary-limit-recovery',body)};
  const copy=structuredClone(decoded.output);copy.proposed_claims.find(row=>row.event_id===config.event_id).summary[config.summary_index]=after;
  assert(equal(copy,successor));
  saveExclusive(path.join(directory,'generation.successor.json'),successor);
  saveExclusive(path.join(directory,'generation.summary-limit-recovery.json'),receipt);
  return {recovery_id:receipt.recovery_id,checks:validated.checks};
}
module.exports={recover,assertRecoverableLimit,assertExactCardRecovery};
if(require.main===module)console.log(JSON.stringify(recover(read(process.argv[2]))));
