const test = require('node:test');
const assert = require('node:assert/strict');
const { PHASE2_PROCESS_PROFILE, validatePhase2ProcessValue }
  = require('../lib/storylines/phase2-process-profile');
const { DISCLOSURE_PROCESS_PROFILE, validateDisclosureProcessValue,
  isDisclosureProcessValueComplete } = require('../lib/storylines/phase2-disclosure-profile');

function blank(conceptId) {
  return Object.fromEntries(Object.entries(DISCLOSURE_PROCESS_PROFILE.concepts[conceptId].value_schema)
    .map(([field, definition]) => [field, definition.type.endsWith('_array') ? [] : null]));
}

function advice(substance, state = 'SUBSTANCE_STATED') {
  return { ...blank('adviser.advice'), advice_date: '2025-01-23', adviser: 'Adviser',
    recipient: 'Board', subject: 'Proposal', disclosed_substance: substance,
    substance_disclosure: state };
}

test('new disclosure profile is deeply frozen and does not change the old schema', () => {
  assert.equal(DISCLOSURE_PROCESS_PROFILE.version, '2.1.0');
  assert.equal(PHASE2_PROCESS_PROFILE.version, '2.0.0');
  assert.equal(Object.hasOwn(PHASE2_PROCESS_PROFILE.concepts['bid.proposal'].value_schema,
    'source_binding_characterisation'), false);
  assert.equal(Object.isFrozen(DISCLOSURE_PROCESS_PROFILE.concepts['adviser.advice'].value_schema), true);
  assert.equal(DISCLOSURE_PROCESS_PROFILE.occurrence_identity_version,
    PHASE2_PROCESS_PROFILE.occurrence_identity_version);
});

test('proposal binding language retains express scope and exceptions without a binary conclusion', () => {
  for (const wording of ['non-binding',
    'non-binding proposal, except that confidentiality and exclusivity are binding', null]) {
    const value = { ...blank('bid.proposal'), source_binding_characterisation: wording };
    assert.deepEqual(validateDisclosureProcessValue('bid.proposal', value), value);
    assert.throws(() => validatePhase2ProcessValue('bid.proposal', value));
  }
  for (const invalid of ['', '   ', false, [], {}]) {
    assert.throws(() => validateDisclosureProcessValue('bid.proposal', {
      ...blank('bid.proposal'), source_binding_characterisation: invalid }));
  }
});

test('reported advice with no disclosed substance remains explicitly incomplete', () => {
  for (const state of ['ADVICE_REPORTED_ONLY', null]) {
    const value = advice(null, state);
    assert.deepEqual(validateDisclosureProcessValue('adviser.advice', value), value);
    assert.equal(isDisclosureProcessValueComplete('adviser.advice', value), false);
    assert.throws(() => validateDisclosureProcessValue('adviser.advice', {
      ...value, disclosed_substance: 'provided advice and analyses on the proposals' }));
  }
});

test('a disclosed negative recommendation or missing supporting analysis does not erase substance', () => {
  for (const substance of ['Advised the Board not to accept the proposal',
    'Recommended accepting the proposal; supporting analyses were not disclosed']) {
    const value = advice(substance);
    assert.deepEqual(validateDisclosureProcessValue('adviser.advice', value), value);
    assert.equal(isDisclosureProcessValueComplete('adviser.advice', value), true);
  }
  for (const substance of [null, '', '   ']) {
    assert.throws(() => validateDisclosureProcessValue('adviser.advice', advice(substance)));
  }
});

test('new fields are mandatory and unknown fields and states remain refused', () => {
  const value = advice('Recommended acceptance');
  const missing = structuredClone(value);
  delete missing.substance_disclosure;
  for (const invalid of [missing, { ...value, substance_disclosure: 'UNKNOWN' },
    { ...value, extra: true }]) {
    assert.throws(() => validateDisclosureProcessValue('adviser.advice', invalid));
  }
  assert.throws(() => validatePhase2ProcessValue('adviser.advice', value));
});

test('unmodified fact schemas and validators retain their previous results', () => {
  for (const [conceptId, definition] of Object.entries(PHASE2_PROCESS_PROFILE.concepts)) {
    if (['bid.proposal', 'adviser.advice'].includes(conceptId)) continue;
    assert.deepEqual(DISCLOSURE_PROCESS_PROFILE.concepts[conceptId], definition);
    const value = blank(conceptId);
    assert.deepEqual(validateDisclosureProcessValue(conceptId, value),
      validatePhase2ProcessValue(conceptId, value));
  }
});

test('structural validity alone does not prove that a claimed substance is actually disclosed', () => {
  const value = advice('provided advice and analyses on the proposals');
  assert.equal(isDisclosureProcessValueComplete('adviser.advice', value), true);
  assert.match(DISCLOSURE_PROCESS_PROFILE.concepts['adviser.advice'].semantics,
    /not the fact that advice was given or its topic/);
});
