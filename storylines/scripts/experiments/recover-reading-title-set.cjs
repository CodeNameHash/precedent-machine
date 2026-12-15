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
const KARUNA_REQUEST='combined-reading-generation-request:677f4c56b2ce91fd3fe984d14877001771106062d2d433abf43a6a428c2ca691';
const KARUNA_TITLES=[
  ['occurrence:20156bd041823b8880afe73db0bdfb79f2046230c124c3b6a3a343dfa90b9db7','Karuna and Bristol-Myers Squibb hold diligence discussions','Karuna and Bristol-Myers Squibb discuss diligence','diligence discussions'],
  ['occurrence:e1d537866ba2b01e0dfe490dda7bd43f86042482c00ae7cb387f01c0f28f6b05','Meury seeks next-day Party A call','Meury seeks Party A call','next-day'],
  ['occurrence:034a694f3ac9a920b1b2a41b1790813aa95d441e2430f6fa6b7b0d1a8403343b','Party A conducts confirmatory diligence site visits','Party A conducts diligence site visits','confirmatory'],
  ['occurrence:7868287d496da97ed113126f1c5b36cb1b837371750fc944328d14afb88f1148','Goldman Sachs relays diligence update','Goldman relays diligence update','Goldman Sachs']
];
function karunaSuccessor(raw,request){
  assert.equal(request.request_id,KARUNA_REQUEST);assert.equal(raw.request_id,KARUNA_REQUEST);
  assert.equal(sha(raw),'49a300374167e2c7355720a803f588c5c8b26235dbe7728d69135395633321db');
  assert.throws(()=>validateCombinedReadingGeneration(raw,request),error=>error.message==='COMBINED_READING_GENERATION_ACCOUNT_WORD_BUDGET_EXCEEDED');
  assert.deepEqual(readingOutputWords(raw,request),{card_words:220,title_words:64,summary_words:132,detail_words:635});
  const output=structuredClone(raw),changes=[];
  for(const[event_id,oldText,newText,summaryProof]of KARUNA_TITLES){
    const event=output.proposed_claims.find(row=>row.event_id===event_id);assert(event);assert.equal(event.title.text,oldText);
    assert(event.summary.some(row=>row.text.includes(summaryProof)),'Original meaning must remain in unchanged summary');
    const before=structuredClone(event.title);event.title.text=newText;
    changes.push({event_id,before,after:structuredClone(event.title),summary_proof:summaryProof});
  }
  assert.equal(sha(output),'d57e2b77670f4de3415a1b2e02ece10aaa20b6e4f5536029dc44261f177f15d4');
  assert.deepEqual(readingOutputWords(output,request),{card_words:216,title_words:60,summary_words:132,detail_words:631});
  validateCombinedReadingGeneration(output,request);return {output,changes};
}
function successor(raw,request){
  if(request.request_id===KARUNA_REQUEST)return karunaSuccessor(raw,request);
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
  assert.equal(receipt.schema,'combined-reading-exact-title-set-recovery/1');assert.equal(receipt.request_id,request.request_id);
  if(request.request_id===KARUNA_REQUEST)assert.equal(receipt.generation_id,'6bc9418a-5d88-41e7-9f5f-e18a53bc1b9a');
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
  const {output,changes}=successor(raw,request),body={schema:'combined-reading-exact-title-set-recovery/1',request_id:request.request_id,generation_id:failure.generation_id,
    parent_output_sha256:sha(raw),successor_output_sha256:sha(output),changes,
    word_counts:{before:readingOutputWords(raw,request),after:readingOutputWords(output,request),budget:request.reading_budget.batch},
    rationale:request.request_id===KARUNA_REQUEST?'Four exact shorter titles preserve the same persons, actions and diligence. Next-day timing, confirmatory diligence and Goldman Sachs full name remain in unchanged summaries. Astra and root independently checked sources 51, 54, 58 and 59. No event, source reference, selected fact or value changes.'
      :'The three explicitly approved shorter titles preserve all factual content in unchanged summaries and detail. Named parties remain explicit in the summaries. No event, source reference, selected fact or value changes.',
    source_semantics:'AGENT_SOURCE_REVIEWED',human_review:'NOT_REVIEWED',fact_acceptance:false,provider_calls:0};
  const receipt={...body,recovery_id:contentId('combined-reading-exact-title-set-recovery',body)};verifyTitleSet(raw,output,request,receipt);
  saveExclusive(path.join(directory,'generation.successor.json'),output);saveExclusive(path.join(directory,'generation.title-set-recovery.json'),receipt);
  return {recovery_id:receipt.recovery_id,word_counts:receipt.word_counts};
}
module.exports={recover,successor,verifyTitleSet};
if(require.main===module)console.log(JSON.stringify(recover(process.argv[2])));
