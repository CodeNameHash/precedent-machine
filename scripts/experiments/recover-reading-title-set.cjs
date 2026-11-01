'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),{createHash}=require('node:crypto');
const {contentId}=require('../../lib/storylines/phase0-analysis');
const {validateCombinedReadingGeneration,readingOutputWords}=require('../../lib/server/combined-reading-generation');
const {saveExclusive}=require('./run-metsera-output-pilot.cjs');
const ROOT=path.resolve(__dirname,'../..'),sha=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
const REQUEST='combined-reading-generation-request:6d7d18ec73bbcb1ded4916b3f0a8163d5d69c7ab4798fbcdb77f7f7cfb11d49b';
const APPROVED=[
  ['occurrence:d2d158eeb238b9cc4be347ed4f3fc56d7d91379837af10ae21aa92bc2d50d52b','AACR discussions with Parties A and D','AACR discussions','Parties A and D'],
  ['occurrence:de6528a2438f699e3ba12b7b0ce480ffdcfc91bdb4a1b4ddf8a854845d91e49b','Ambrx announces preclinical data highlights','Preclinical data announced','ARX517 and ARX305'],
  ['occurrence:0fc25897e0209c4ce8d0b77d2188791349493149fb5017782f4a570bb2ca7fbe','ARX517 discussions with Parties B and C','ARX517 discussions with Parties B/C','Parties B and C']
];
function successor(raw,request){
  assert.equal(request.request_id,REQUEST);assert.equal(raw.request_id,REQUEST);
  assert.throws(()=>validateCombinedReadingGeneration(raw,request),e=>e.message==='COMBINED_READING_GENERATION_ACCOUNT_WORD_BUDGET_EXCEEDED');
  assert.deepEqual(readingOutputWords(raw,request),{card_words:134,title_words:49,summary_words:79,detail_words:340});
  const output=structuredClone(raw),changes=[];
  for(const [event_id,oldText,newText,summaryProof] of APPROVED){
    const event=output.proposed_claims.find(row=>row.event_id===event_id);assert(event);assert.equal(event.title.text,oldText);
    assert(event.summary.some(row=>row.text.includes(summaryProof)),'Named parties or data must remain in unchanged summary');
    const before=structuredClone(event.title);event.title.text=newText;changes.push({event_id,before,after:structuredClone(event.title),summary_proof:summaryProof});
  }
  assert.deepEqual(readingOutputWords(output,request),{card_words:125,title_words:40,summary_words:79,detail_words:331});
  validateCombinedReadingGeneration(output,request);return {output,changes};
}
function verifyTitleSet(raw,output,request,receipt){
  const {recovery_id,...body}=receipt;assert.equal(recovery_id,contentId('combined-reading-exact-title-set-recovery',body));
  assert.equal(receipt.schema,'combined-reading-exact-title-set-recovery/1');assert.equal(receipt.request_id,REQUEST);
  assert.equal(receipt.parent_output_sha256,sha(raw));assert.equal(receipt.successor_output_sha256,sha(output));
  assert.equal(receipt.human_review,'NOT_REVIEWED');assert.equal(receipt.fact_acceptance,false);assert.equal(receipt.provider_calls,0);
  assert.equal(receipt.source_semantics,'AGENT_SOURCE_REVIEWED');
  const expected=successor(raw,request);assert.deepEqual(expected.output,output,'Only approved title text may change');
  assert.deepEqual(expected.changes,receipt.changes);
  assert.deepEqual(receipt.word_counts,{before:readingOutputWords(raw,request),after:readingOutputWords(output,request),budget:request.reading_budget.batch});
}
function recover(directory){
  directory=path.resolve(ROOT,directory);assert(directory.startsWith(path.join(ROOT,'.extract-runs')+path.sep));assert.equal(fs.realpathSync(directory),directory);
  const read=name=>JSON.parse(fs.readFileSync(path.join(directory,name))),request=read('request.json'),raw=read('generation.decoded.json').output,failure=read('generation.failure.json');
  assert.equal(failure.error,'COMBINED_READING_GENERATION_ACCOUNT_WORD_BUDGET_EXCEEDED');
  const {output,changes}=successor(raw,request),body={schema:'combined-reading-exact-title-set-recovery/1',request_id:REQUEST,generation_id:failure.generation_id,
    parent_output_sha256:sha(raw),successor_output_sha256:sha(output),changes,
    word_counts:{before:readingOutputWords(raw,request),after:readingOutputWords(output,request),budget:request.reading_budget.batch},
    rationale:'The three explicitly approved shorter titles preserve all factual content in unchanged summaries and detail. Named parties remain explicit in the summaries. No event, source reference, selected fact or value changes.',
    source_semantics:'AGENT_SOURCE_REVIEWED',human_review:'NOT_REVIEWED',fact_acceptance:false,provider_calls:0};
  const receipt={...body,recovery_id:contentId('combined-reading-exact-title-set-recovery',body)};verifyTitleSet(raw,output,request,receipt);
  saveExclusive(path.join(directory,'generation.successor.json'),output);saveExclusive(path.join(directory,'generation.title-set-recovery.json'),receipt);
  return {recovery_id:receipt.recovery_id,word_counts:receipt.word_counts};
}
module.exports={recover,successor,verifyTitleSet};
if(require.main===module)console.log(JSON.stringify(recover(process.argv[2])));
