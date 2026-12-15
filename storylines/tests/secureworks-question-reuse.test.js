'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const {prepare,validate,evaluate}=require('../scripts/experiments/run-combined-cli-shortlist.cjs');
const {validateQuestionEvidenceCheck,questionAnswerSources}=require('../lib/server/combined-question-evidence-check');
const read=file=>JSON.parse(fs.readFileSync(file));
const directory='.extract-runs/secureworks-question-check-20261018';
const available=fs.existsSync(directory+'/result.json');
test('unchanged retrieval method finds frozen SecureWorks evidence without expected answers in the prompt',{skip:!available},()=>{
 const index=read('.extract-runs/secureworks-prior-bid-reading-20261018/search/f5f8fcd31b7582763a2c7d2278f828210777da140f1386b99aa485b5bd5445db/search-index.json');
 const cases=read('tests/fixtures/secureworks-meaning-retrieval-cases.json');
 const request=read('.extract-runs/secureworks-question-shortlist-20261018/request.json');
 assert.deepEqual(prepare(index,cases),request);assert.equal(request.entries.length,417);
 assert(!JSON.stringify(request).includes('expected_claims'));assert(!JSON.stringify(request).includes('required_source_indices'));
 const output=read('.extract-runs/secureworks-question-shortlist-20261018/parsed.json').output;
 validate(output,request);
 for(const row of evaluate(output,request,cases).find(row=>row.limit===5).cases)assert.deepEqual(row.required_evidence.missing,[]);
});
test('native SecureWorks answers retain exact evidence, source context and separate near-match exclusions',{skip:!available},()=>{
 const request=read(directory+'/request.json'),output=read(directory+'/parsed.json').output;
 const result=validateQuestionEvidenceCheck(output,request);assert.equal(result.fact_acceptance,false);
 assert.equal(output.answers.length,3);
 for(const answer of output.answers){
  assert.equal(answer.status,'SUPPORTED');assert(answer.rejected_matches.length>0);
  const sources=questionAnswerSources({output,request,question_id:answer.question_id});
  for(const claim of answer.claims)for(const citation of claim.citations)assert(sources.some(source=>source.passage_id===citation.passage_id&&source.text.includes(citation.quotation)));
 }
 const text=id=>output.answers.find(answer=>answer.question_id===id).claims.map(claim=>claim.text).join(' ');
 for(const price of ['$7.50','$9.00','$8.25','$8.35','$8.50'])assert(text('SW01').includes(price));
 assert(text('SW01').includes('October 21'));assert(text('SW01').includes('management'));
 assert(text('SW02').includes('superior proposal'));assert(text('SW02').includes('breadth and scope'));
 assert(text('SW03').includes('seven financial sponsors'));assert(text('SW03').includes('33 potential counterparties'));
 assert(output.answers.find(answer=>answer.question_id==='SW03').limitations.some(value=>value.includes('express statements')));
});
