'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const {prepare,validate,evaluate}=require('../scripts/experiments/run-combined-cli-shortlist.cjs');
const indexFile='.extract-runs/combined-product-metsera-20260913/combined-search-versions/ad83d5678e45b3e4ad693ef863695bdfa9b46db8c9470b71754d94918fdbf396/search-index.json';
test('saved Metsera request excludes expected judgements and keeps all eligible source inputs',{skip:!fs.existsSync(indexFile)},()=>{
 const index=JSON.parse(fs.readFileSync(indexFile)),cases=require('./fixtures/combined-meaning-retrieval-cases.json');
 const request=prepare(index,cases);
 assert.equal(request.entries.length,441);assert.equal(request.questions.length,10);
 assert.deepEqual(request.questions,cases.cases.map(({id,question})=>({id,question})));
 for(const key of ['required_source_indices','expected_answer_state','must_not_support','absence_basis']) assert(!JSON.stringify(request).includes('"'+key+'"'));
 assert(Buffer.byteLength(JSON.stringify(request))<500000);
});
const request={questions:[{id:'q',question:'Why?'}],entries:[{id:'f',kind:'SAVED_FACT',source_indices:[2]},{id:'p',kind:'BACKGROUND_PASSAGE',source_indices:[1]}]};
const output=()=>({results:[{question_id:'q',fact_ids:['f'],passage_ids:['p']}]});
test('shortlist rejects invented, duplicate, wrong-kind and missing question results',()=>{
 assert.equal(validate(output(),request).results.length,1);
 for(const ids of [['missing'],['f'],['p','p']]){const o=output();o.results[0].passage_ids=ids;assert.throws(()=>validate(o,request));}
 assert.throws(()=>validate({results:[]},request));
 const o=output();o.results[0].question_id='other';assert.throws(()=>validate(o,request));
});
test('passage recall does not substitute fact hits or prove absence',()=>{
 const cases={cases:[{id:'q',required_source_indices:[1,2],required_related_source_indices:[]}]};
 const r=evaluate(output(),request,cases)[0].cases[0];
 assert.equal(r.required_evidence.passage_recall,.5);assert.deepEqual(r.required_evidence.fact_hits,[2]);
 assert.deepEqual(r.required_evidence.missing,[2]);assert.equal(r.related_evidence.passage_recall,null);
 assert.equal(r.answer_correctness,'NOT_EVALUATED');assert.equal(r.absence_established,false);
});
