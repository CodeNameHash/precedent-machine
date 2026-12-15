'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {validateQuestionEvidenceCheck}=require('../lib/server/combined-question-evidence-check');
const request={questions:[{id:'q',record_ids:['r'],passage_ids:['p']}],records:[{record_ref:{record_id:'r'},evidence:[{source_unit_id:'u',quotation:'The proposal was conditional.'}]}],passages:[{passage_id:'p',source_unit_id:'u',text:'The proposal was conditional.'}]};
const answer=()=>({answers:[{question_id:'q',status:'QUALIFIED',claims:[{text:'The proposal was conditional.',citations:[{passage_id:'p',quotation:'The proposal was conditional.',record_ids:['r']}]}],limitations:[],rejected_matches:[]}]});
test('exact citations remain a format check, not meaning acceptance',()=>{const result=validateQuestionEvidenceCheck(answer(),request);assert.equal(result.format_and_citations,'PASS');assert.equal(result.meaning_acceptance,'NOT_ESTABLISHED');assert.equal(result.fact_acceptance,false);});
test('fabricated quotations, cross-question evidence and unrelated record citations fail',()=>{
 const a=answer();a.answers[0].claims[0].citations[0].quotation='It was unconditional.';assert.throws(()=>validateQuestionEvidenceCheck(a,request));
 const b=answer();b.answers[0].claims[0].citations[0].passage_id='other';assert.throws(()=>validateQuestionEvidenceCheck(b,request));
 const c=structuredClone(request);c.records[0].evidence[0].source_unit_id='other';assert.throws(()=>validateQuestionEvidenceCheck(answer(),c));
});
test('insufficient evidence requires a stated limitation and cannot invent an absence status',()=>{
 const a=answer();a.answers[0].status='INSUFFICIENT_EVIDENCE';a.answers[0].claims=[];assert.throws(()=>validateQuestionEvidenceCheck(a,request));
 a.answers[0].limitations=['Retrieved evidence does not establish absence.'];assert.equal(validateQuestionEvidenceCheck(a,request).format_and_citations,'PASS');
 a.answers[0].status='NOT_IN_BACKGROUND';assert.throws(()=>validateQuestionEvidenceCheck(a,request));
});
test('same passage does not allow a record from a different sentence',()=>{
 const r=structuredClone(request);r.passages[0].text+=' The Board met later.';
 const a=answer();a.answers[0].claims[0].citations[0].quotation='The Board met later.';
 assert.throws(()=>validateQuestionEvidenceCheck(a,r),/does not overlap/);
 a.answers[0].claims[0].citations[0].record_ids=[];
 assert.equal(validateQuestionEvidenceCheck(a,r).format_and_citations,'PASS');
});
test('quotation containment works in both directions but fabricated spans fail',()=>{
 const r=structuredClone(request),a=answer();
 a.answers[0].claims[0].citations[0].quotation='proposal was conditional';
 assert.equal(validateQuestionEvidenceCheck(a,r).format_and_citations,'PASS');
 r.passages[0].text+=' The Board met later.';
 a.answers[0].claims[0].citations[0].quotation=r.passages[0].text;
 assert.equal(validateQuestionEvidenceCheck(a,r).format_and_citations,'PASS');
 r.records[0].evidence[0].quotation='';
 assert.throws(()=>validateQuestionEvidenceCheck(a,r),/does not overlap/);
 r.records[0].evidence[0].quotation='Invented. '+r.passages[0].text;
 assert.throws(()=>validateQuestionEvidenceCheck(a,r),/does not overlap/);
});
test('every cited record must have overlapping evidence',()=>{
 const r=structuredClone(request),a=answer();
 r.passages[0].text+=' The Board met later.';
 r.questions[0].record_ids.push('r2');
 r.records.push({record_ref:{record_id:'r2'},evidence:[{source_unit_id:'u',quotation:'The Board met later.'}]});
 a.answers[0].claims[0].citations[0].record_ids.push('r2');
 assert.throws(()=>validateQuestionEvidenceCheck(a,r),/does not overlap/);
});
test('answer sources retain record context without inventing citations or neighbour links',()=>{
 const {questionAnswerSources}=require('../lib/server/combined-question-evidence-check');
 const r=structuredClone(request),a=answer(),original=JSON.stringify(a);
 r.passages[0].source_index=90;
 for(const n of [88,89,91,92])r.passages.push({passage_id:'p'+n,source_unit_id:'u'+n,source_index:n,text:'Context '+n});
 r.questions[0].passage_ids.push('p88','p89','p91');
 r.records[0].evidence.push({source_unit_id:'u89',quotation:'Context 89'},{source_unit_id:'u92',quotation:'Context 92'});
 const rows=questionAnswerSources({output:a,request:r,question_id:'q'});
 assert.deepEqual(rows.map(p=>[p.source_index,p.role]),[[89,'RECORD_CONTEXT'],[90,'QUOTED_SOURCE']]);
 assert.equal(rows[0].text,'Context 89');assert.equal(JSON.stringify(a),original);
 rows[0].text='Changed';assert.equal(r.passages.find(p=>p.passage_id==='p89').text,'Context 89');
});
