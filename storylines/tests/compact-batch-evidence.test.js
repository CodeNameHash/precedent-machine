'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {compactBatchEvidence,expandBatchEvidence}=require('../scripts/experiments/compact-batch-evidence.cjs');
function fixture(){const source={origin:'CURRENT_UNIT',citations:[{source_unit_id:'exact-unit',quotation:'Exact source words.'}]};
  return {group_outputs:[{structural_group_id:'exact-group',output:{candidates:[{candidate_ref:'one',
    source_unit_id:'exact-unit',concept_id:'negotiation.event',value:{subject:'Value',position_owner:'Target'},
    quotation:'Exact source words.',field_evidence:{subject:{support:[source]},position_owner:{support:[source]}}}],
    unresolved_references:[],member_coverage:[{source_unit_id:'exact-unit',state:'COMPLETE',concept_ids:['negotiation.event']}]}}]};}
test('shared evidence expands without changing facts, quotations, field support or coverage',()=>{
  const original=fixture(),before=structuredClone(original),compact=compactBatchEvidence(original);
  assert.deepEqual(original,before);assert.deepEqual(expandBatchEvidence(compact),original);
  assert.equal(Object.keys(compact.group_outputs[0].output.evidence_definitions).length,1);
  assert.deepEqual(compact.group_outputs[0].output.candidates[0].field_evidence,{subject:['q1'],position_owner:['q1']});
  const expanded=expandBatchEvidence(compact);expanded.group_outputs[0].output.candidates[0].field_evidence.subject.support[0].citations[0].quotation='Changed';
  assert.equal(compact.group_outputs[0].output.evidence_definitions.q1.citations[0].quotation,'Exact source words.');
  assert.equal(expanded.group_outputs[0].output.candidates[0].field_evidence.position_owner.support[0].citations[0].quotation,'Exact source words.');
});
test('unknown, duplicate, empty, unused or cross-group evidence references are refused',()=>{
  for(const refs of [['q2'],['q1','q1'],[],[{}]]){
    const compact=compactBatchEvidence(fixture());compact.group_outputs[0].output.candidates[0].field_evidence.subject=refs;
    assert.throws(()=>expandBatchEvidence(compact),/COMPACT_REFERENCE_INVALID/);
  }
  const unused=compactBatchEvidence(fixture());unused.group_outputs[0].output.evidence_definitions.q2={origin:'CURRENT_UNIT'};
  assert.throws(()=>expandBatchEvidence(unused),/COMPACT_UNUSED_EVIDENCE/);
  const cross=compactBatchEvidence(fixture());const other=structuredClone(cross.group_outputs[0]);
  other.structural_group_id='other-group';other.output.evidence_definitions={};cross.group_outputs.push(other);
  assert.throws(()=>expandBatchEvidence(cross),/COMPACT_REFERENCE_INVALID/);
});
test('the decoder is lossless, not a repair or replacement for source and concept validation',()=>{
  const input=fixture();input.group_outputs[0].output.candidates[0].value.position_owner='Unsupported actor';
  assert.deepEqual(expandBatchEvidence(compactBatchEvidence(input)),input);
  assert.throws(()=>expandBatchEvidence(input),/COMPACT_GROUP_INVALID/);
});

test('multiple definitions of one support origin retain every citation in one contract entry',()=>{
  const encoded=compactBatchEvidence(fixture());
  const group=encoded.group_outputs[0].output;
  group.evidence_definitions.q2={origin:'CURRENT_UNIT',citations:[{source_unit_id:'exact-unit',quotation:'Another exact quotation.'}]};
  group.candidates[0].field_evidence.subject=['q1','q2'];
  const output=expandBatchEvidence(encoded);
  assert.deepEqual(output.group_outputs[0].output.candidates[0].field_evidence.subject.support,[{
    origin:'CURRENT_UNIT',citations:[...group.evidence_definitions.q1.citations,...group.evidence_definitions.q2.citations]}]);
  assert.deepEqual(output.group_outputs[0].output.candidates[0].value,group.candidates[0].value);
});

test('same-origin merging removes only exact duplicate citations and leaves the raw response unchanged',()=>{
  const encoded=compactBatchEvidence(fixture()),group=encoded.group_outputs[0].output;
  const first=group.evidence_definitions.q1.citations[0];
  const distinct=[{...first,quotation:'Exact source words. '},
    {...first,quotation:'exact source words.'},{...first,source_unit_id:'another-unit'}];
  group.evidence_definitions.q2={origin:'CURRENT_UNIT',citations:[
    {quotation:first.quotation,source_unit_id:first.source_unit_id},...distinct,structuredClone(first)]};
  group.candidates[0].field_evidence.subject=['q1','q2'];
  const before=structuredClone(encoded),output=expandBatchEvidence(encoded);
  const candidate=output.group_outputs[0].output.candidates[0];
  assert.deepEqual(candidate.field_evidence.subject.support,[{origin:'CURRENT_UNIT',citations:[first,...distinct]}]);
  assert.deepEqual(encoded,before);
  assert.deepEqual(candidate.value,group.candidates[0].value);
  assert.equal(candidate.quotation,group.candidates[0].quotation);
  assert.deepEqual(candidate.field_evidence.position_owner.support,[group.evidence_definitions.q1]);
  assert.deepEqual(output.group_outputs[0].output.unresolved_references,group.unresolved_references);
  assert.deepEqual(output.group_outputs[0].output.member_coverage,group.member_coverage);
});

test('prior evidence IDs are deduplicated exactly within their origin without replacing distinct IDs',()=>{
  const encoded=compactBatchEvidence(fixture()),group=encoded.group_outputs[0].output;
  group.evidence_definitions.q2={origin:'PRIOR_CONTEXT',evidence_span_ids:['evidence:first','evidence:second']};
  group.evidence_definitions.q3={origin:'PRIOR_CONTEXT',evidence_span_ids:['evidence:first','evidence:third']};
  group.candidates[0].field_evidence.subject=['q1','q2','q3'];
  const before=structuredClone(encoded),output=expandBatchEvidence(encoded);
  assert.deepEqual(output.group_outputs[0].output.candidates[0].field_evidence.subject.support,[
    group.evidence_definitions.q1,
    {origin:'PRIOR_CONTEXT',evidence_span_ids:['evidence:first','evidence:second','evidence:third']}]);
  assert.deepEqual(encoded,before);
});
