'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {correctFormat}=require('../scripts/experiments/recover-extraction-format.cjs');
function fixture(){
  return {request:{groups:[{structural_group:{structural_group_id:'g'},extraction_role:'OWNED',source_units:[{source_unit_id:'u'}]}]},
    output:{group_outputs:[{structural_group_id:'g',output:{candidates:[{value:{text:'q1a is factual text'},quotation:'literal q1a',
      field_evidence:{text:['q1a']}}],unresolved_references:[],member_coverage:[{source_unit_id:'u',state:'COMPLETE',concept_ids:['a']}],
      evidence_definitions:{q1a:{origin:'CURRENT_UNIT',citations:[{source_unit_id:'u',quotation:'literal q1a'}]}}}}]},
    changes:[{kind:'COMPACT_EVIDENCE_LABEL',structural_group_id:'g',from:'q1a',to:'q2'}]};
}
test('compact evidence label replacement preserves values, quotations and exact evidence',()=>{
  const f=fixture(),next=correctFormat(f),g=next.group_outputs[0].output,prior=f.output.group_outputs[0].output;
  assert.deepEqual(g.candidates[0].value,prior.candidates[0].value);
  assert.equal(g.candidates[0].quotation,prior.candidates[0].quotation);
  assert.deepEqual(g.evidence_definitions.q2,prior.evidence_definitions.q1a);
  assert.deepEqual(g.candidates[0].field_evidence.text,['q2']);
  assert.deepEqual(prior.candidates[0].field_evidence.text,['q1a']);
});
test('label replacement refuses collisions, already valid labels, unused labels and extra fields',()=>{
  let f=fixture();f.output.group_outputs[0].output.evidence_definitions.q2={};assert.throws(()=>correctFormat(f),/COLLISION/);
  f=fixture();f.changes[0].from='q1';assert.throws(()=>correctFormat(f),/LABEL_SHAPE/);
  f=fixture();f.output.group_outputs[0].output.candidates[0].field_evidence.text=[];assert.throws(()=>correctFormat(f),/UNUSED/);
  f=fixture();f.changes[0].value='new';assert.throws(()=>correctFormat(f));
});
function context(){
  const f=fixture(),g=f.output.group_outputs[0].output;f.request.groups[0].extraction_role='CONTEXT_ONLY';
  g.candidates=[];g.evidence_definitions={};g.member_coverage[0].concept_ids=[];
  f.changes=[{kind:'EMPTY_CONTEXT_COVERAGE',structural_group_id:'g',source_unit_id:'u'}];return f;
}
test('empty context coverage changes only COMPLETE to PARTIAL',()=>{
  const f=context(),expected=structuredClone(f.output);expected.group_outputs[0].output.member_coverage[0].state='PARTIAL';
  assert.deepEqual(correctFormat(f),expected);assert.equal(f.output.group_outputs[0].output.member_coverage[0].state,'COMPLETE');
});
test('context correction refuses owned sources and any candidates, references or covered concepts',()=>{
  let f=context();f.request.groups[0].extraction_role='OWNED';assert.throws(()=>correctFormat(f),/OWNED_SOURCE/);
  f=context();f.output.group_outputs[0].output.candidates=[{}];assert.throws(()=>correctFormat(f),/FACTS_REFUSED/);
  f=context();f.output.group_outputs[0].output.unresolved_references=[{}];assert.throws(()=>correctFormat(f),/REFERENCES_REFUSED/);
  f=context();f.output.group_outputs[0].output.member_coverage[0].concept_ids=['a'];assert.throws(()=>correctFormat(f),/COVERED_CONCEPTS/);
});
