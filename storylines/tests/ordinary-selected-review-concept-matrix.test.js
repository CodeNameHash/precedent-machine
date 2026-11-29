'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const cheerio = require('cheerio');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const { DISCLOSURE_PROCESS_PROFILE }
  = require('../lib/storylines/phase2-disclosure-profile');
const { validateProcessValueForProfile }
  = require('../lib/storylines/process-profile-runtime');

const priorCssLoader = require.extensions['.css'];
require.extensions['.css'] = module => { module.exports = new Proxy({}, {
  get: (_target, key) => String(key)
}); };
const { CONCEPT_TITLES, ProcessValueEditor, fieldLabel }
  = require('../components/storylines/ReadScopeView');
if (priorCssLoader) require.extensions['.css'] = priorCssLoader;
else delete require.extensions['.css'];

function fieldValue(field) {
  if (field.type === 'string') return 'Disclosed value';
  if (field.type === 'string_array') return ['Disclosed value'];
  if (field.type === 'enum') return field.values[0];
  if (field.type === 'decimal_string') return '1.00';
  if (field.type === 'positive_integer') return 1;
  if (field.type === 'reference') return null;
  if (field.type === 'reference_array') return [];
  if (field.type === 'money_component_array') {
    return [{ label: 'Cash consideration', input_role: 'CONSIDERATION_COMPONENT', amount: '1.00',
      currency: 'USD', amount_basis: 'PER_SHARE', payment_timing: 'UPFRONT' }];
  }
  if (field.type === 'conversion_input_array') return [];
  throw new Error(`unsupported active field type: ${field.type}`);
}

function validValue(conceptId) {
  const schema = DISCLOSURE_PROCESS_PROFILE.concepts[conceptId].value_schema;
  const value = Object.fromEntries(Object.entries(schema).map(([name, field]) =>
    [name, fieldValue(field)]));
  if (conceptId === 'adviser.opinion') value.written_opinion_date = null;
  if (conceptId === 'process.consideration_calculation') {
    value.result_currency = 'USD';
    value.result_basis = 'PER_SHARE';
  }
  return value;
}

test('the ordinary selected-review editor renders every field in all 26 active concepts', () => {
  const concepts = Object.entries(DISCLOSURE_PROCESS_PROFILE.concepts);
  assert.equal(concepts.length, 26);
  for (const [conceptId, concept] of concepts) {
    assert.equal(typeof CONCEPT_TITLES[conceptId], 'string', `${conceptId} title`);
    const value = validValue(conceptId);
    const $ = cheerio.load(renderToStaticMarkup(React.createElement(ProcessValueEditor, {
      conceptId, value, profile: DISCLOSURE_PROCESS_PROFILE, onChange() {}
    })));
    const labels = $('span, legend').map((_index, element) => $(element).text()).get();
    for (const field of Object.keys(concept.value_schema)) {
      assert.ok(labels.includes(fieldLabel(field)), `${conceptId}.${field}`);
    }
    assert.equal($('input, textarea, select, button').length > 0, true, conceptId);
  }
});

test('the selected-decision value validator accepts every active concept and rejects added fields', () => {
  for (const conceptId of Object.keys(DISCLOSURE_PROCESS_PROFILE.concepts)) {
    const value = validValue(conceptId);
    assert.deepEqual(validateProcessValueForProfile(
      DISCLOSURE_PROCESS_PROFILE, conceptId, value), value, conceptId);
    assert.throws(() => validateProcessValueForProfile(DISCLOSURE_PROCESS_PROFILE, conceptId,
      { ...value, unsupported_field: 'invented' }), undefined, conceptId);
  }
});
