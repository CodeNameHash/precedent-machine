const test = require('node:test');
const assert = require('node:assert/strict');
const { deferReferences } = require('../scripts/experiments/recover-extraction-unresolved-links.cjs');
function fixture() {
  return { output: { group_outputs: [{ structural_group_id: 'g', output: { candidates: [
    { candidate_ref: 'calc', concept_id: 'calculation', source_unit_id: 'unit', quotation: 'The price is $5.',
      value: { amount: '5', related: [{ kind: 'GROUP_CANDIDATE', candidate_ref: 'request', concept_id: 'exclusivity.request' }] } },
    { candidate_ref: 'request', concept_id: 'exclusivity.request', source_unit_id: 'unit', quotation: 'A requested exclusivity period.', value: {} }
  ], unresolved_references: [] } }] },
  definitions: { calculation: { value_schema: { related: { type: 'reference_array', reference_concepts: ['exclusivity.entered'] } } } },
  changes: [{ structural_group_id: 'g', candidate_ref: 'calc', field: 'related', target_candidate_ref: 'request' }] };
}
test('preserves disallowed links as unresolved without changing prices or source quotations', () => {
  const input = fixture(), result = deferReferences(input).group_outputs[0].output;
  assert.deepEqual(result.candidates[0].value, { amount: '5', related: [] });
  assert.equal(result.candidates[0].quotation, 'The price is $5.');
  assert.equal(result.candidates[1].concept_id, 'exclusivity.request');
  assert.deepEqual(result.unresolved_references, [{ source_unit_id: 'unit', reference_text:
    'Unresolved related link to exclusivity.request: A requested exclusivity period.', quotation: 'A requested exclusivity period.', candidate_ref: 'calc' }]);
  assert.equal(input.output.group_outputs[0].output.candidates[0].value.related.length, 1);
});
test('refuses removing a valid relation', () => {
  const input = fixture(); input.definitions.calculation.value_schema.related.reference_concepts.push('exclusivity.request');
  assert.throws(() => deferReferences(input), /VALID_REFERENCE_REFUSED/);
});
test('refuses a target with another concept', () => {
  const input = fixture(); input.output.group_outputs[0].output.candidates[1].concept_id = 'exclusivity.entered';
  assert.throws(() => deferReferences(input), /CONCEPT_MISMATCH/);
});
test('refuses unsupported cross-source rebinding', () => {
  const input = fixture(); input.output.group_outputs[0].output.candidates[1].source_unit_id = 'other';
  assert.throws(() => deferReferences(input), /DIFFERENT_SOURCE_REFUSED/);
});
test('nullable scalar links are retained as unresolved without changing other fields', () => {
  const input=fixture();input.definitions.calculation.value_schema.related={type:'reference',nullable:true,reference_concepts:['exclusivity.entered']};
  input.output.group_outputs[0].output.candidates[0].value.related=input.output.group_outputs[0].output.candidates[0].value.related[0];
  const result=deferReferences(input).group_outputs[0].output;
  assert.deepEqual(result.candidates[0].value,{amount:'5',related:null});
  assert.equal(result.unresolved_references.length,1);
  input.definitions.calculation.value_schema.related.nullable=false;
  assert.throws(()=>deferReferences(input),/OPTIONAL_REFERENCE_REQUIRED/);
});
