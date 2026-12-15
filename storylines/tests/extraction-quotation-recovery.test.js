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
test('a unique attendance clause inside the already-linked full meeting quotation preserves context', () => {
  const input=fixture();
  const sentence='At the 1 May meeting, management attended.';
  input.output.group_outputs[0].output.candidates[0].quotation=sentence;
  input.output.group_outputs[0].output.evidence_definitions.q1.citations[0].quotation=sentence;
  input.changes[0].to='1 May meeting, management attended';
  assert.equal(extendQuotations(input).group_outputs[0].output.candidates[1].quotation,input.changes[0].to);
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

test('refuses to rebind a quotation also used by an untargeted candidate', () => {
  const input = fixture();
  input.output.group_outputs[0].output.candidates.push({ candidate_ref: 'other', source_unit_id: 'unit',
    concept_id: 'meeting.subject', quotation: 'At the 2 May meeting', value: {}, field_evidence: { subject: ['q1'] } });
  assert.throws(() => extendQuotations(input), /SHARED_SUPPORT_OUTSIDE_TARGET/);
});

test('recovers a shared-subject attendance clause only from an existing full meeting citation', () => {
  const input = fixture();
  const text = 'At the 1 May meeting, representatives of Goldman Sachs and Simpson Thacher in attendance.';
  input.request.groups[0].source_units[0].text = text;
  input.output.group_outputs[0].output.evidence_definitions.q2.citations[0].quotation = text;
  const attendance = input.output.group_outputs[0].output.candidates[1];
  attendance.quotation = attendance.value.attendee_name = 'representatives of Simpson Thacher';
  input.output.group_outputs[0].output.evidence_definitions.q1.citations[1].quotation = attendance.quotation;
  input.changes[0].from = attendance.quotation;
  input.changes[0].to = text;
  assert.equal(extendQuotations(input).group_outputs[0].output.candidates[1].quotation, text);
  attendance.value.attendee_name = 'Another adviser';
  assert.throws(() => extendQuotations(input), /ATTENDANCE_NAME_MISMATCH/);
});

test('ambiguous unresolved references retain all occurrences and remain unresolved',()=>{
  const input=fixture(),group=input.output.group_outputs[0].output,text=input.request.groups[0].source_units[0].text;
  group.unresolved_references=[{source_unit_id:'unit',candidate_ref:'attendance',reference_text:'management',quotation:'management attended'}];
  input.changes=[{kind:'UNRESOLVED_REFERENCE_CONTEXT',structural_group_id:'group',source_unit_id:'unit',candidate_ref:'attendance',
    reference_text:'management',from:'management attended',to:text}];
  const result=extendQuotations(input).group_outputs[0].output;
  assert.deepEqual(result.candidates,group.candidates);
  assert.deepEqual(result.unresolved_references,[{...group.unresolved_references[0],quotation:text}]);
  input.changes[0].to='At the 2 May meeting, management attended.';
  assert.throws(()=>extendQuotations(input),/FULL_UNRESOLVED_CONTEXT_REQUIRED/);
});

test('shared adviser subject must remain in the exact already-cited attendance sentence',()=>{
  const input=fixture(),group=input.output.group_outputs[0].output;
  const text='At the 1 May meeting, also attended by management and representatives of Centerview and Skadden.';
  input.request.groups[0].source_units[0].text=text;
  group.evidence_definitions.q2.citations[0].quotation=text;
  const attendance=group.candidates[1];
  attendance.quotation=attendance.value.attendee_name='representatives of Skadden';
  group.evidence_definitions.q1.citations[1].quotation=attendance.quotation;
  input.changes[0].from=attendance.quotation;input.changes[0].to=text;
  assert.equal(extendQuotations(input).group_outputs[0].output.candidates[1].quotation,text);
  input.changes[0].to=text.replace('attended by','advised by');
  assert.throws(()=>extendQuotations(input),/EXTENSION_REQUIRED/);
});
