const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const Module = require('node:module');
const path = require('node:path');

const cheerio = require('cheerio');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const swc = require('next/dist/build/swc');
const { encodePhase1CReviewTransport } = require('../lib/storylines/phase1c-review-transport');
const { PHASE2_PROCESS_PROFILE, validatePhase2ProcessValue }
  = require('../lib/storylines/phase2-process-profile');

function loadPage() {
  const filename = path.resolve(__dirname, '../../pages/storylines/admin/storyline-review.js');
  const { code } = swc.transformSync(fs.readFileSync(filename, 'utf8'), {
    filename, jsc: { parser: { syntax: 'ecmascript', jsx: true },
      transform: { react: { runtime: 'automatic' } }, target: 'es2020' },
    module: { type: 'commonjs' }
  });
  const prior = require.extensions['.css'];
  require.extensions['.css'] = module => { module.exports = new Proxy({}, {
    get: (_target, key) => String(key) }); };
  try {
    const loaded = new Module(filename, module);
    loaded.filename = filename;
    loaded.paths = Module._nodeModulePaths(path.dirname(filename));
    loaded._compile(code, filename);
    return loaded.exports;
  } finally {
    if (prior) require.extensions['.css'] = prior;
    else delete require.extensions['.css'];
  }
}

function item(candidateId, conceptId, value) {
  return { candidate_id: candidateId, occurrence_id: `occurrence:${candidateId}`,
    proposal: { concept_id: conceptId, value,
      evidence: { quotation: 'Exact source text.', verification_state: 'EXACT_UNIQUE_MATCH' } },
    current_review_state: 'PROPOSED', current_value: value, clarification_state: 'NONE',
    clarification_options: [], review_blockers: [], checked_references: [], related_context: [],
    evidence_span_ids: [`evidence:${candidateId}`], evidence_items: [{
      evidence_span_id: `evidence:${candidateId}`, quotation: 'Exact source text.',
      source_unit_id: `unit:${candidateId}`, exact_passage: 'Exact source text.' }] };
}

function workspace() {
  const calculation = item('calculation', 'process.consideration_calculation', {
    calculation_kind: 'PREMIUM', subject: 'premium to unaffected price', inputs: [
      { label: 'cash consideration', input_role: 'CONSIDERATION_COMPONENT', amount: '48.00',
        currency: 'USD', amount_basis: 'PER_SHARE', payment_timing: 'UPFRONT' },
      { label: 'unaffected price', input_role: 'COMPARISON_PRICE', amount: '32.00',
        currency: 'USD', amount_basis: 'PER_SHARE', payment_timing: null }
    ], formula: '((48 - 32) / 32) × 100', result_amount: '50', result_unit: 'PERCENT',
    result_currency: null, result_basis: null, conversion_inputs: [], conversion_formula: null,
    result_origin: 'SOURCE_REPORTED', related_event_references: []
  });
  const projection = item('projection', 'projection.version_count', { disclosure_date: null,
    preparer: 'Management', version_count: 3, count_basis: 'three versions were prepared',
    related_event_reference: null });
  return { analysis_snapshot_id: 'analysis:v2', workspace_key: 'metsera-phase1c-process',
    workspace_mode: 'process_draft', process_profile: {
      profile_id: PHASE2_PROCESS_PROFILE.profile_id, version: PHASE2_PROCESS_PROFILE.version,
      process_contract_version: PHASE2_PROCESS_PROFILE.process_contract_version,
      occurrence_identity_version: PHASE2_PROCESS_PROFILE.occurrence_identity_version
    }, store_version: 0, overlay_head_id: null, review_queue: [calculation],
    draft_items: [calculation, projection], unverified_draft_items: [], accepted_items: [],
    excluded_items: [], review_comments: [], reviewed_snapshots: [], releases: [], release_views: [],
    release_pointer: { active_release_id: null, former_release_id: null }, base_release_view: null,
    process_status: null, source_audit: null, publication_summary: { status: 'BLOCKED', blockers: [] } };
}

test('Phase 2 renders typed calculations and integer counts without object stringification', () => {
  const { default: StorylineReview, selectedProcessProfile } = loadPage();
  const input = workspace();
  assert.strictEqual(selectedProcessProfile(input.process_profile), PHASE2_PROCESS_PROFILE);
  const $ = cheerio.load(renderToStaticMarkup(React.createElement(StorylineReview,
    { workspace: encodePhase1CReviewTransport(input), unavailable: null })));
  const text = $.root().text();
  assert.match(text, /Phase 2Process draft, not published/);
  assert.match(text, /Source-reported calculation/);
  assert.match(text, /cash consideration/);
  assert.match(text, /Comparison price/i);
  assert.match(text, /48\.00/);
  assert.match(text, /Disclosed projection versions/);
  assert.match(text, /version count3/);
  assert.match(text, /has not been machine-verified/);
  assert.doesNotMatch(text, /\[object Object\]/);
  assert.doesNotMatch(text, /\{"label"/);
  assert.equal($('input[type="number"][step="1"]').length, 0);
  assert.ok($('button').filter((_index, button) => /Add inputs item/.test($(button).text())).length > 0);
  assert.ok($('button').filter((_index, button) => /Remove inputs item/.test($(button).text())).length > 0);
  assert.ok($('button').filter((_index, button) =>
    /Add conversion inputs item/.test($(button).text())).length > 0);
});

test('legacy metadata absence selects the unchanged Phase 1C schema', () => {
  const { selectedProcessProfile } = loadPage();
  const selected = selectedProcessProfile(null);
  assert.equal(selected.process_contract_version, 'storylines-process-extraction/1.0.0');
  assert.equal(Object.hasOwn(selected.concepts, 'process.consideration_calculation'), false);
});

test('calibration preserves the selected-range warning through review transport', () => {
  const { default: StorylineReview } = loadPage();
  const input = workspace();
  input.selected_source_scope = { state: 'PARTIAL', basis: 'SELECTED_STRUCTURAL_RANGES',
    whole_filing_complete: false,
    selected_ranges: [{ range_id: 'range:background', range_key: 'BACKGROUND' }],
    excluded_ranges: [{ exclusion_id: 'exclusion:opinion', opening_heading: 'Opinion analysis' }] };
  const $ = cheerio.load(renderToStaticMarkup(React.createElement(StorylineReview,
    { workspace: encodePhase1CReviewTransport(input), unavailable: null })));
  const warning = $('[aria-label="Selected source ranges"]');
  assert.equal(warning.length, 1);
  assert.match(warning.text(), /Full-filing coverage is not confirmed/);
  assert.match(warning.text(), /Opinion analysis/);
});

test('editor conversion preserves integer, decimal-string and null types', () => {
  const { parseProcessFieldValue, addStructuredArrayItem, removeStructuredArrayItem,
    updateStructuredArrayItem } = loadPage();
  assert.equal(parseProcessFieldValue({ type: 'positive_integer', nullable: true }, '3'), 3);
  assert.equal(parseProcessFieldValue({ type: 'decimal_string', nullable: true }, '48.00'), '48.00');
  assert.equal(parseProcessFieldValue({ type: 'decimal_string', nullable: true }, ''), null);
  const itemSchema = PHASE2_PROCESS_PROFILE.concepts['process.consideration_calculation']
    .value_schema.inputs.item_schema;
  const initial = { inputs: [] };
  const added = addStructuredArrayItem(initial, 'inputs', itemSchema);
  assert.deepEqual(Object.keys(added.inputs[0]), Object.keys(itemSchema));
  assert.equal(added.inputs[0].amount, null);
  assert.equal(added.inputs[0].label, '');
  assert.equal(added.inputs[0].input_role, '');
  const amount = updateStructuredArrayItem(added, 'inputs', 0, 'amount', '48.00', itemSchema);
  assert.equal(amount.inputs[0].amount, '48.00');
  const role = updateStructuredArrayItem(amount, 'inputs', 0, 'input_role',
    'CONSIDERATION_COMPONENT', itemSchema);
  assert.equal(role.inputs[0].input_role, 'CONSIDERATION_COMPONENT');
  assert.deepEqual(removeStructuredArrayItem(role, 'inputs', 0), { inputs: [] });

  const conversionSchema = PHASE2_PROCESS_PROFILE.concepts['process.consideration_calculation']
    .value_schema.conversion_inputs.item_schema;
  const conversionAdded = addStructuredArrayItem({ conversion_inputs: [] },
    'conversion_inputs', conversionSchema);
  const conversionUpdated = updateStructuredArrayItem(conversionAdded, 'conversion_inputs', 0,
    'factor', '1.2500', conversionSchema);
  assert.equal(conversionUpdated.conversion_inputs[0].factor, '1.2500');
  assert.deepEqual(removeStructuredArrayItem(conversionUpdated, 'conversion_inputs', 0),
    { conversion_inputs: [] });

  const calculation = workspace().draft_items[0].current_value;
  assert.throws(() => validatePhase2ProcessValue('process.consideration_calculation', {
    ...calculation, inputs: added.inputs
  }), /PHASE2_PROCESS_VALUE_INVALID/);
});

test('required nested enums show an explicit disabled placeholder while unset', () => {
  const { default: StorylineReview, createStructuredArrayItem } = loadPage();
  const input = workspace();
  const itemSchema = PHASE2_PROCESS_PROFILE.concepts['process.consideration_calculation']
    .value_schema.inputs.item_schema;
  input.review_queue[0].current_value = { ...input.review_queue[0].current_value,
    inputs: [createStructuredArrayItem(itemSchema)] };
  const $ = cheerio.load(renderToStaticMarkup(React.createElement(StorylineReview,
    { workspace: encodePhase1CReviewTransport(input), unavailable: null })));
  const roleSelect = $('select').filter((_index, select) =>
    $(select).prev('span').text() === 'input role').first();
  const placeholder = roleSelect.find('option[value=""]').first();
  assert.equal(placeholder.text(), 'Select…');
  assert.equal(placeholder.attr('disabled'), 'disabled');
  const timingSelect = $('select').filter((_index, select) =>
    $(select).prev('span').text() === 'payment timing').first();
  assert.equal(timingSelect.find('option[value=""]').first().text(), 'Not stated');
});

test('present unsupported profile metadata blocks decisions but preserves parent released facts', () => {
  const { default: StorylineReview, selectedProcessProfile } = loadPage();
  const input = workspace();
  input.process_profile.occurrence_identity_version = '3.0.0';
  input.base_release_view = { accepted_facts: [{ candidate_id: 'parent-bid', concept_id: 'bid.proposal',
    value: { bidder: 'Pfizer', target: 'Metsera', proposal_date: '2025-09-21',
      consideration: '$47.50', proposal_label: null } }] };
  assert.throws(() => selectedProcessProfile(input.process_profile), /PROCESS_PROFILE_UNSUPPORTED/);
  const $ = cheerio.load(renderToStaticMarkup(React.createElement(StorylineReview,
    { workspace: encodePhase1CReviewTransport(input), unavailable: null })));
  assert.match($('[role="alert"]').text(), /unsupported or malformed process profile/i);
  assert.match($.root().text(), /Published parent facts, read-only/);
  assert.match($.root().text(), /Pfizer/);
  assert.match($.root().text(), /\$47\.50/);
  assert.equal($('button').length, 0);
  assert.doesNotMatch($.root().text(), /Accept calibration|Save calibrated edit/);
});
