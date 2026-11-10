const test = require('node:test');
const assert = require('node:assert/strict');
const { extendQuotations } = require('../scripts/experiments/recover-extraction-quotation.cjs');

function fixture() {
  const text = 'At the 1 May meeting, management attended. At the 2 May meeting, management attended.';
  const output = { group_outputs: [{ structural_group_id: 'group', output: {
    candidates: [
      { candidate_ref: 'meeting', source_unit_id: 'unit', concept_id: 'meeting.occurrence', quotation: 'At the 1 May meeting', value: {} },
      { candidate_ref: 'attendance', source_unit_id: 'unit', concept_id: 'meeting.attendance', quotation: 'management attended',
        value: { attendee_name: 'management', meeting_reference: { kind: 'GROUP_CANDIDATE', candidate_ref: 'meeting' } },
        field_evidence: { meeting_reference: ['q1'] } }
    ],
    evidence_definitions: {
      q1: { citations: [{ source_unit_id: 'unit', quotation: 'At the 1 May meeting' },
        { source_unit_id: 'unit', quotation: 'management attended' }] },
      q2: { citations: [{ source_unit_id: 'unit', quotation: text }] }
    }
  } }] };
  const request = { groups: [{ structural_group: { structural_group_id: 'group' },
    source_units: [{ source_unit_id: 'unit', text }] }] };
  const changes = [{ structural_group_id: 'group', source_unit_id: 'unit', from: 'management attended',
    to: 'At the 1 May meeting, management attended.' }];
  return { output, request, changes };
}

test('extends an ambiguous attendance quote only with its already-linked meeting context', () => {
  const input = fixture();
  const result = extendQuotations(input);
  assert.equal(result.group_outputs[0].output.candidates[1].quotation, input.changes[0].to);
  assert.equal(input.output.group_outputs[0].output.candidates[1].quotation, 'management attended');
  assert.deepEqual(result.group_outputs[0].output.candidates[1].value,
    input.output.group_outputs[0].output.candidates[1].value);
});

test('refuses an exact quotation from the wrong meeting', () => {
  const input = fixture();
  input.changes[0].to = 'At the 2 May meeting, management attended.';
  assert.throws(() => extendQuotations(input), /WRONG_MEETING_CONTEXT/);
});

test('refuses to choose an occurrence without an existing precise meeting link', () => {
  const input = fixture();
  delete input.output.group_outputs[0].output.candidates[1].value.meeting_reference;
  assert.throws(() => extendQuotations(input), /EXISTING_MEETING_LINK_REQUIRED/);
});

test('refuses a replacement that still includes both repeated occurrences', () => {
  const input = fixture();
  input.changes[0].to = input.request.groups[0].source_units[0].text;
  assert.throws(() => extendQuotations(input), /EXTENSION_STILL_AMBIGUOUS/);
});
