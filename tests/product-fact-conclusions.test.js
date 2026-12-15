'use strict';

// Tests for FACT_CONCLUSIONS/V1 (contracts/product/fact-conclusions.v1.json),
// the coded per-table readout decided 2026-09-12/13 (Ben) as an additional
// layer on top of FACT_COMPONENTS/V2. lib/product/fact-conclusions.js is
// pure: no database or model access, validated against the real
// table-shapes.v3.json data.
//
// The two hand-written facts below reuse the real span/document identifiers
// from the recorded PRODUCT_ALL_FAMILY_EXTRACTOR/V8 call in
// tests/fixtures/product/ncs-v8-extraction-call.v1.json (also used by
// tests/product-v8-replay.test.js) so this fixture is built on genuine
// run/document/span identity rather than arbitrary strings; the recorded
// call's own single proposal (MERGER_STRUCTURE_CLOSING, a family with no
// table-shapes table) has no conclusions to reuse, so the two
// conclusions-bearing proposals here -- one CONSIDERATION/EQUITY_AWARD
// ("RSUs"), one EMPLOYEE_MATTERS/EMPLOYEE_COMPENSATION ("Base salary") --
// are hand-authored against that same source_document_id/structure_node_id.

const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const {
  validateFactConclusions, renderConclusionCells, tableForFact, tablesForFamily, familyHasTableShape, normaliseConclusionValues, formatValue,
} = require('../lib/product/fact-conclusions');

const tableShapes = require('../contracts/product/table-shapes.v3.json');

const record = JSON.parse(fs.readFileSync(
  path.join(__dirname, 'fixtures/product/ncs-v8-extraction-call.v1.json'), 'utf8',
));
const SPAN_ID = JSON.parse(record.request.messages[0].content).source_closure.full_section.span_id;

function equityAwardFact() {
  const components = [
    {
      component_id: 'rsu-term', kind: 'TERM', label: 'Equity type', text: 'RSUs', origin: 'OWN',
      source_span_id: SPAN_ID, start_byte: 0, end_byte: 4, gap_before: false, children: [],
    },
    {
      component_id: 'rsu-consideration', kind: 'STANDARD', label: 'consideration',
      text: 'converted into the right to receive one share of Parent common stock for each restricted stock unit',
      origin: 'OWN', source_span_id: SPAN_ID, start_byte: 5, end_byte: 106, gap_before: true, children: [],
    },
    {
      component_id: 'rsu-vesting', kind: 'STANDARD', label: 'vesting treatment',
      text: 'continues vesting on its existing schedule, subject to double-trigger acceleration',
      origin: 'OWN', source_span_id: SPAN_ID, start_byte: 107, end_byte: 191, gap_before: true, children: [],
    },
    {
      component_id: 'rsu-cvr', kind: 'STANDARD', label: 'CVR entitlement',
      text: 'is not entitled to any Contingent Value Right',
      origin: 'OWN', source_span_id: SPAN_ID, start_byte: 192, end_byte: 238, gap_before: true, children: [],
    },
  ];
  return {
    family_key: 'CONSIDERATION',
    subtype_key: 'EQUITY_AWARD',
    headline: { label: 'Equity award', distinguishing_component_ids: ['rsu-term'] },
    components,
    conclusions: {
      table_key: 'equity-awards-table',
      row_label: 'RSUs',
      cells: [
        { column_id: 'consideration', code: 'PARENT_STOCK_ROLLOVER', component_ids: ['rsu-consideration'] },
        { column_id: 'vestingTreatment', code: 'CONTINUES_VESTING_DOUBLE_TRIGGER_PROTECTION', component_ids: ['rsu-vesting'] },
        { column_id: 'cvrEntitlement', code: 'NOT_ENTITLED', component_ids: ['rsu-cvr'] },
      ],
    },
  };
}

function baseSalaryFact() {
  const components = [
    {
      component_id: 'salary-term', kind: 'TERM', label: 'Benefit', text: 'Base salary', origin: 'OWN',
      source_span_id: SPAN_ID, start_byte: 0, end_byte: 11, gap_before: false, children: [],
    },
    {
      component_id: 'salary-comparison', kind: 'OBJECT', label: 'reference group',
      text: 'similarly situated employees of Parent', origin: 'OWN',
      source_span_id: SPAN_ID, start_byte: 12, end_byte: 51, gap_before: true, children: [],
    },
    {
      component_id: 'salary-standard', kind: 'STANDARD', label: 'standard',
      text: 'no less favorable than the base salary in effect immediately prior to the Closing',
      origin: 'OWN', source_span_id: SPAN_ID, start_byte: 52, end_byte: 135, gap_before: true, children: [],
    },
    {
      component_id: 'salary-period', kind: 'PERIOD', label: 'period',
      text: 'for twelve (12) months following the Closing Date',
      origin: 'OWN', source_span_id: SPAN_ID, start_byte: 136, end_byte: 187, gap_before: true, children: [],
    },
  ];
  return {
    family_key: 'EMPLOYEE_MATTERS',
    subtype_key: 'EMPLOYEE_COMPENSATION',
    headline: { label: 'Employee compensation', distinguishing_component_ids: ['salary-period'] },
    components,
    conclusions: {
      table_key: 'employee-benefits-table',
      row_label: 'Base salary',
      cells: [
        { column_id: 'comparison', code: 'SIMILARLY_SITUATED_BUYER_EMPLOYEES', component_ids: ['salary-comparison'] },
        { column_id: 'standard', code: 'NO_LESS_FAVORABLE_THAN_CURRENT', component_ids: ['salary-standard'] },
        { column_id: 'period', value: { canonical: 12, unit: 'MONTH' }, component_ids: ['salary-period'] },
      ],
    },
  };
}

test('familyHasTableShape / tablesForFamily reflect table-shapes.v3.json', () => {
  assert.ok(familyHasTableShape('CONSIDERATION', tableShapes));
  assert.ok(familyHasTableShape('EMPLOYEE_MATTERS', tableShapes));
  assert.equal(familyHasTableShape('NOT_A_REAL_FAMILY', tableShapes), false);
  assert.ok(tablesForFamily('CONSIDERATION', tableShapes).length >= 1);
});

test('tableForFact resolves by explicit table_key checked against the fact family', () => {
  const resolved = tableForFact(equityAwardFact(), tableShapes);
  assert.equal(resolved.table.table_key, 'equity-awards-table');
  const mismatched = tableForFact({ family_key: 'TERMINATION', conclusions: { table_key: 'equity-awards-table' } }, tableShapes);
  assert.equal(mismatched, null, 'a table_key belonging to a different family must not resolve');
  const unknown = tableForFact({ family_key: 'CONSIDERATION', conclusions: { table_key: 'not-a-table' } }, tableShapes);
  assert.equal(unknown, null);
});

test('a valid conclusions readout has no problems, for both a vocabulary-only and a value-bearing table', () => {
  assert.deepEqual(validateFactConclusions(equityAwardFact(), { tableShapes }), []);
  assert.deepEqual(validateFactConclusions(baseSalaryFact(), { tableShapes }), []);
});

test('a fact with no conclusions is not a problem: conclusions is an optional layer', () => {
  const fact = equityAwardFact();
  delete fact.conclusions;
  assert.deepEqual(validateFactConclusions(fact, { tableShapes }), []);
});

test('an unknown vocabulary code is a problem', () => {
  const fact = equityAwardFact();
  fact.conclusions.cells[0].code = 'NOT_A_REAL_CODE';
  const problems = validateFactConclusions(fact, { tableShapes });
  assert.ok(problems.some((p) => /unknown code "NOT_A_REAL_CODE"/.test(p)), problems.join('; '));
});

test('a value cell whose value does not match the cited component\'s parsed value is a problem', () => {
  const fact = baseSalaryFact();
  fact.conclusions.cells[2].value = { canonical: 99, unit: 'MONTH' };
  const problems = validateFactConclusions(fact, { tableShapes });
  assert.ok(problems.some((p) => /value does not match parseComponentValue/.test(p)), problems.join('; '));
});

test('a cell citing a component from another fact is a problem (not found on this fact)', () => {
  const fact = baseSalaryFact();
  fact.conclusions.cells[0].component_ids = ['rsu-consideration']; // belongs to equityAwardFact(), not this fact
  const problems = validateFactConclusions(fact, { tableShapes });
  assert.ok(problems.some((p) => /rsu-consideration is not part of this fact/.test(p)), problems.join('; '));
});

test('C6: a cited component of a kind outside the column\'s fill_from is accepted (fill_from is advisory)', () => {
  const fact = baseSalaryFact();
  // 'standard' column's fill_from is STANDARD/MATERIALITY_QUALIFIER; salary-comparison is kind OBJECT.
  fact.conclusions.cells[1].component_ids = ['salary-comparison'];
  const problems = validateFactConclusions(fact, { tableShapes });
  assert.deepEqual(problems, []);
});

test('C6: a component_id that is not part of this fact is still a problem', () => {
  const fact = baseSalaryFact();
  fact.conclusions.cells[1].component_ids = ['someone-elses-component'];
  const problems = validateFactConclusions(fact, { tableShapes });
  assert.ok(problems.some((p) => /someone-elses-component is not part of this fact/.test(p)), problems.join('; '));
});

function closingTimingFact(text) {
  return {
    fact_id: 'f-closing', family_key: 'MERGER_STRUCTURE_CLOSING', subtype_key: 'CLOSING',
    headline: { label: 'Closing', distinguishing_component_ids: ['closing-when'] },
    components: [{
      component_id: 'closing-when', kind: 'TRIGGER', label: 'timing',
      text: 'on the third Business Day after the satisfaction or waiver of the conditions set forth in Article VII',
      origin: 'OWN', source_span_id: 's-1', start_byte: 0, end_byte: 100, gap_before: false, children: [],
    }],
    conclusions: {
      table_key: 'structure-mechanics-table', row_label: 'Closing',
      cells: [{ column_id: 'closingTiming', text, component_ids: ['closing-when'] }],
    },
  };
}

// The term column (survivingEntityStep1) is verbatim-checked; closingTiming
// is an as-drafted column since decision 34, so only the citation matters there.
function survivorFact(text) {
  const fact = closingTimingFact(text);
  fact.conclusions.cells = [{ column_id: 'survivingEntityStep1', text, component_ids: ['closing-when'] }];
  return fact;
}

test('C4: a verbatim cell may carry a run of words cut from the cited component, never added words', () => {
  assert.deepEqual(validateFactConclusions(survivorFact('on the third Business Day after the satisfaction or waiver of the conditions set forth in Article VII'), { tableShapes }), []);
  assert.deepEqual(validateFactConclusions(survivorFact('third Business Day after the satisfaction or waiver of the conditions'), { tableShapes }), []);
  const cut = validateFactConclusions(survivorFact('hird Business Day'), { tableShapes });
  assert.ok(cut.some((p) => /run of words/.test(p)), cut.join('; '));
  const added = validateFactConclusions(survivorFact('on the third Business Day after closing'), { tableShapes });
  assert.ok(added.some((p) => /run of words/.test(p)), added.join('; '));
  assert.deepEqual(validateFactConclusions(closingTimingFact('on the third Business Day after closing'), { tableShapes }), [], 'an as-drafted cell is not verbatim-checked');
});

test('row_label must be one of the resolved fixed-list table\'s row labels, unless the table is open to new rows', () => {
  const fact = baseSalaryFact();
  fact.conclusions.row_label = 'Not A Real Row';
  // employee-benefits-table is open_rows (decision 22): a new label is accepted.
  assert.deepEqual(validateFactConclusions(fact, { tableShapes }), []);
  // The same table closed: the label is a problem.
  const closed = JSON.parse(JSON.stringify(tableShapes));
  for (const section of closed.sections) for (const table of section.tables || []) if (table.table_key === 'employee-benefits-table') delete table.open_rows;
  const problems = validateFactConclusions(fact, { tableShapes: closed });
  assert.ok(problems.some((p) => /is not one of employee-benefits-table's fixed row labels/.test(p)), problems.join('; '));
});

test('renderConclusionCells renders a pill label per vocabulary cell, a formatted value, and a dash for an absent column', () => {
  const rendered = renderConclusionCells(equityAwardFact(), tableShapes);
  assert.equal(rendered.length, 3);
  const consideration = rendered.find((cell) => cell.column_id === 'consideration');
  assert.equal(consideration.pill_label, 'Parent stock / rollover');
  const cvr = rendered.find((cell) => cell.column_id === 'cvrEntitlement');
  assert.equal(cvr.pill_label, 'Not entitled');

  const salaryRendered = renderConclusionCells(baseSalaryFact(), tableShapes);
  const period = salaryRendered.find((cell) => cell.column_id === 'period');
  assert.equal(period.value_text, '12 months');

  const missingCell = baseSalaryFact();
  missingCell.conclusions.cells = missingCell.conclusions.cells.filter((cell) => cell.column_id !== 'period');
  const withDash = renderConclusionCells(missingCell, tableShapes);
  const dash = withDash.find((cell) => cell.column_id === 'period');
  assert.equal(dash.text, '—');
});

test('C3: a period cited from a TRIGGER component parses as the column\'s value kind', () => {
  const fact = baseSalaryFact();
  fact.components.push({ component_id: 'salary-when', kind: 'TRIGGER', label: 'timing', text: 'For a period of one year following the Effective Time', origin: 'OWN', source_span_id: 's', start_byte: 200, end_byte: 250, gap_before: true, children: [] });
  fact.conclusions.cells[2] = { column_id: 'period', value: { canonical: 1, unit: 'YEAR' }, component_ids: ['salary-when'] };
  assert.deepEqual(validateFactConclusions(fact, { tableShapes }), []);
});

test('C4: a verbatim run may span adjacent cited components read in order', () => {
  const fact = closingTimingFact('third Business Day after the satisfaction or waiver of the conditions set forth in Article VII');
  fact.components[0].text = 'on the third Business Day after';
  fact.components.push({ component_id: 'closing-cond', kind: 'CONDITION', label: 'condition', text: 'the satisfaction or waiver of the conditions set forth in Article VII', origin: 'OWN', source_span_id: 's-1', start_byte: 101, end_byte: 200, gap_before: false, children: [] });
  fact.conclusions.cells[0].component_ids = ['closing-when', 'closing-cond'];
  assert.deepEqual(validateFactConclusions(fact, { tableShapes }), []);
});

// Metsera generation 5 (3.13): a category clause quoted with its nested
// exception, "... Intellectual Property, except for Standard Contracts",
// is a run of the cited components in source order; the comma between
// them is not an added word. Words that are not in the components still are.
test('C4: a run over several cited components tolerates the punctuation between them, never added words', () => {
  const clause = 'each Contract under which the Company grants any material license under or with respect to Intellectual Property, except for Standard Contracts';
  const fact = survivorFact(clause);
  fact.components = [
    { component_id: 'closing-when', kind: 'OBJECT', label: 'category', text: 'each Contract under which the Company grants any material license under or with respect to Intellectual Property', origin: 'OWN', source_span_id: 's-1', start_byte: 0, end_byte: 114, gap_before: false, children: [
      { component_id: 'mat', kind: 'MATERIALITY_QUALIFIER', label: 'material', text: 'material', origin: 'OWN', source_span_id: 's-1', start_byte: 48, end_byte: 56, gap_before: false, children: [] },
    ] },
    { component_id: 'exc', kind: 'EXCEPTION', label: 'exception', text: 'except for Standard Contracts', origin: 'OWN', source_span_id: 's-1', start_byte: 116, end_byte: 145, gap_before: false, children: [] },
  ];
  fact.conclusions.cells[0].component_ids = ['exc', 'mat', 'closing-when'];
  assert.deepEqual(validateFactConclusions(fact, { tableShapes }), []);
  fact.conclusions.cells[0].text = clause.replace('except for', 'other than');
  assert.match(validateFactConclusions(fact, { tableShapes })[0], /not the verbatim text/);
});

// C10 (decision 29, Ben 2026-09-13): a merger form cites the merging party,
// the operation, the party merged into and the survivor together.
const structureFact = () => ({
  fact_id: 'st-1', proposal_id: 'st-1', family_key: 'MERGER_STRUCTURE_CLOSING', subtype_key: 'MERGER_MECHANICS', section_reference: '1.01',
  headline: { label: 'The Merger', distinguishing_component_ids: ['st-op'] },
  components: [
    { component_id: 'st-actor', kind: 'ACTOR', label: 'merging party', text: 'Merger Sub', origin: 'OWN', source_span_id: 's', start_byte: 0, end_byte: 10, gap_before: false, children: [] },
    { component_id: 'st-op', kind: 'OPERATION', label: 'merger', text: 'shall be merged with and into', origin: 'OWN', source_span_id: 's', start_byte: 11, end_byte: 40, gap_before: false, children: [] },
    { component_id: 'st-obj', kind: 'OBJECT', label: 'merged into', text: 'the Company', origin: 'OWN', source_span_id: 's', start_byte: 41, end_byte: 52, gap_before: false, children: [] },
    { component_id: 'st-term', kind: 'TERM', label: 'survivor', text: 'the Company shall continue as the surviving corporation', origin: 'OWN', source_span_id: 's', start_byte: 60, end_byte: 110, gap_before: true, children: [] },
  ],
  conclusions: { table_key: 'structure-mechanics-table', row_label: 'The deal', cells: [
    { column_id: 'mergerFormStep1', code: 'REVERSE_TRIANGULAR_MERGER', component_ids: ['st-actor', 'st-op', 'st-obj', 'st-term'] },
  ] },
});

test('C10: a merger form cited on every basis component is valid; cited on the merging party alone it is a problem', () => {
  assert.deepEqual(validateFactConclusions(structureFact(), { tableShapes }), []);
  const partial = structureFact();
  partial.conclusions.cells[0].component_ids = ['st-actor'];
  const problems = validateFactConclusions(partial, { tableShapes });
  assert.ok(problems.some((p) => /basis incomplete, no cited OPERATION \/ OBJECT \/ TERM component/.test(p)), problems.join('; '));
});

test('a value cell takes the code-parsed value of its cited words: a lookback cited as a date becomes that date and validates', () => {
  const fact = {
    fact_id: 'rep-1', proposal_id: 'rep-1', family_key: 'REPRESENTATIONS', subtype_key: 'COMPLIANCE_REPRESENTATION', section_reference: '3.25',
    headline: { label: 'Compliance', distinguishing_component_ids: ['rep-1-d'] },
    components: [{ component_id: 'rep-1-d', kind: 'DATE', label: 'lookback', text: 'since January 1, 2023', origin: 'OWN', source_span_id: 's', start_byte: 0, end_byte: 21, gap_before: false, children: [] }],
    conclusions: { table_key: 'representations-qualifiers-table', row_label: 'Compliance with Laws; Permits; Licenses', cells: [{ column_id: 'lookback', value: { canonical: 2023, unit: 'year' }, component_ids: ['rep-1-d'] }] },
  };
  assert.ok(validateFactConclusions(fact, { tableShapes }).some((p) => /parseComponentValue/.test(p)), 'the model\'s own number does not validate');
  const normalised = { ...fact, conclusions: normaliseConclusionValues(fact, tableShapes) };
  assert.deepEqual(normalised.conclusions.cells[0].value, { canonical: '2023-01-01', unit: 'ISO_DATE' });
  assert.deepEqual(validateFactConclusions(normalised, { tableShapes }), []);
  assert.equal(formatValue(normalised.conclusions.cells[0].value, 'PERIOD'), 'January 1, 2023');
});

test('a counted instrument keeps its parsed COUNT whatever unit the model wrote', () => {
  const fact = {
    fact_id: 'cvr-1', proposal_id: 'cvr-1', family_key: 'CONSIDERATION', subtype_key: 'PER_SHARE_CONSIDERATION', section_reference: '2.01',
    headline: { label: 'CVR', distinguishing_component_ids: ['cvr-1-a'] },
    components: [{ component_id: 'cvr-1-a', kind: 'AMOUNT', label: 'count', text: 'one (1)', origin: 'OWN', source_span_id: 's', start_byte: 0, end_byte: 7, gap_before: false, children: [] }],
    conclusions: { table_key: 'consideration-components', row_label: 'CVR', cells: [{ column_id: 'amount', value: { canonical: 1, unit: 'CVR' }, component_ids: ['cvr-1-a'] }] },
  };
  const normalised = normaliseConclusionValues(fact, tableShapes);
  assert.deepEqual(normalised.cells[0].value, { canonical: 1, unit: 'COUNT' });
  assert.equal(formatValue(normalised.cells[0].value, 'AMOUNT'), '1');
  assert.equal(formatValue({ canonical: 47.5, unit: 'USD' }, 'AMOUNT'), '$47.50');
  assert.equal(formatValue({ canonical: 190000000, unit: 'USD' }, 'AMOUNT'), '$190,000,000');
  // Work package 13 (c) (NCS generation 5, 2.1): an exchange ratio keeps
  // every digit the words state; 0.5537 was shown as 0.554.
  assert.equal(formatValue({ canonical: 0.5537, unit: 'COUNT' }, 'AMOUNT'), '0.5537');
  assert.equal(formatValue({ canonical: 0.1371, unit: 'COUNT' }, 'AMOUNT'), '0.1371');
  assert.equal(formatValue({ canonical: 1000000, unit: 'COUNT' }, 'COUNT'), '1,000,000');
});

test('C11 / C14: an exchange-mechanics fact gets no per-share row, and appraisal rights are derived from the appraisal provision, never coded', () => {
  const mechanics = {
    fact_id: 'xm-1', proposal_id: 'xm-1', family_key: 'CONSIDERATION', subtype_key: 'EXCHANGE_MECHANICS', section_reference: '2.02',
    headline: { label: 'Exchange fund', distinguishing_component_ids: ['xm-1-c'] },
    components: [{ component_id: 'xm-1-c', kind: 'OBJECT', label: 'deposit', text: 'an amount of cash', origin: 'OWN', source_span_id: 's', start_byte: 0, end_byte: 17, gap_before: false, children: [] }],
    conclusions: { table_key: 'consideration-components', row_label: 'Cash', cells: [{ column_id: 'form', code: 'CASH', component_ids: ['xm-1-c'] }] },
  };
  assert.ok(validateFactConclusions(mechanics, { tableShapes }).some((p) => /does not belong in consideration-components/.test(p)));
  const exclusion = {
    fact_id: 'ex-1', proposal_id: 'ex-1', family_key: 'CONSIDERATION', subtype_key: 'EXCLUSION', section_reference: '2.01(b)',
    headline: { label: 'Cancelled shares', distinguishing_component_ids: ['ex-1-c'] },
    components: [{ component_id: 'ex-1-c', kind: 'OPERATION', label: 'no consideration', text: 'no consideration shall be delivered or deliverable in exchange therefor', origin: 'OWN', source_span_id: 's', start_byte: 0, end_byte: 70, gap_before: false, children: [] }],
    conclusions: { table_key: 'consideration-structure', row_label: 'The deal', cells: [{ column_id: 'appraisalRights', text: 'no consideration shall be delivered or deliverable in exchange therefor', component_ids: ['ex-1-c'] }] },
  };
  assert.ok(validateFactConclusions(exclusion, { tableShapes }).some((p) => /derived by the page from CONSIDERATION facts/.test(p)));
});

test('a vocabulary column accepts two distinct codes on one fact (knowledge and materiality qualifiers), not the same code twice', () => {
  const fact = {
    fact_id: 'rep-2', proposal_id: 'rep-2', family_key: 'REPRESENTATIONS', subtype_key: 'COMPLIANCE_REPRESENTATION', section_reference: '3.25',
    headline: { label: 'Compliance', distinguishing_component_ids: ['k'] },
    components: [
      { component_id: 'k', kind: 'QUALIFIER', label: 'knowledge', text: 'to the knowledge of the Company', origin: 'OWN', source_span_id: 's', start_byte: 0, end_byte: 31, gap_before: false, children: [] },
      { component_id: 'm', kind: 'MATERIALITY_QUALIFIER', label: 'materiality', text: 'except as would not reasonably be expected to be material', origin: 'OWN', source_span_id: 's', start_byte: 40, end_byte: 98, gap_before: false, children: [] },
    ],
    conclusions: { table_key: 'representations-qualifiers-table', row_label: 'Compliance with Laws; Permits; Licenses', cells: [
      { column_id: 'materiality', code: 'KNOWLEDGE_QUALIFIED_PARTIAL', component_ids: ['k'] },
      { column_id: 'materiality', code: 'MATERIAL_TO_THE_REP_PARTIAL', component_ids: ['m'] },
    ] },
  };
  assert.deepEqual(validateFactConclusions(fact, { tableShapes }), []);
  const twice = { ...fact, conclusions: { ...fact.conclusions, cells: [fact.conclusions.cells[0], { ...fact.conclusions.cells[0] }] } };
  assert.ok(validateFactConclusions(twice, { tableShapes }).some((p) => /duplicate column materiality/.test(p)));
});

test('C13: a vocabulary_by_row column rejects a code from another row\'s list and accepts one from its own', () => {
  const fact = (rowLabel, codeValue) => ({
    fact_id: 'ar-1', proposal_id: 'ar-1', family_key: 'ANTITRUST_REGULATORY', subtype_key: 'EFFORTS', section_reference: '6.03',
    headline: { label: 'Efforts', distinguishing_component_ids: ['ar-1-c'] },
    components: [{ component_id: 'ar-1-c', kind: 'EFFORTS_STANDARD', label: 'efforts', text: 'reasonable best efforts', origin: 'OWN', source_span_id: 's', start_byte: 0, end_byte: 23, gap_before: false, children: [] }],
    conclusions: { table_key: 'antitrust-regulatory-table', row_label: rowLabel, cells: [{ column_id: 'provision', code: codeValue, component_ids: ['ar-1-c'] }] },
  });
  assert.deepEqual(validateFactConclusions(fact('Efforts standard', 'REASONABLE_BEST_EFFORTS'), { tableShapes }), []);
  const problems = validateFactConclusions(fact('Efforts standard', 'PARENT_CONTROLS'), { tableShapes });
  assert.ok(problems.some((p) => /is not one of the provision codes for row "Efforts standard"/.test(p)), problems.join('; '));
});

test('an as-drafted (fact_text) cell needs cited components, not verbatim text: the page shows the fact\'s own words', () => {
  const fact = closingTimingFact('third Business Day after the satisfaction or waiver of the conditions set forth in Article VII');
  fact.conclusions.cells = [{ column_id: 'closingTiming', text: 'the third business day after the conditions are met', component_ids: fact.conclusions.cells[0].component_ids }];
  assert.deepEqual(validateFactConclusions(fact, { tableShapes }), []);
});

// Ben, 2026-09-14: "do you have an agent looking at all of our tweaks and
// seeing if they should be made systematically/throughout the code base
// back to extraction? I don't want to make surface level/one deal level
// fixes". The two page-side rules of 2026-09-14 (the fully-vested remap
// and the Lookback cell filled from the fact's DATE) now hold at
// extraction on every deal: C15 drops a readout whose code the fact's own
// words contradict; normaliseConclusionValues completes a value column
// the readout omitted from the fact's one parsable fill_from component.
function optionFact(conditionText, code = 'FULLY_VESTED_ACCELERATED') {
  return {
    fact_id: 'opt-1', proposal_id: 'opt-1', family_key: 'CONSIDERATION', subtype_key: 'EQUITY_AWARD', section_reference: '2.03',
    headline: { label: 'Equity award', distinguishing_component_ids: ['opt-1-o'] },
    components: [
      ...(conditionText ? [{ component_id: 'opt-1-c', kind: 'CONDITION', label: 'Continued service', text: conditionText, origin: 'OWN', source_span_id: SPAN_ID, start_byte: 0, end_byte: conditionText.length, gap_before: false, children: [] }] : []),
      { component_id: 'opt-1-o', kind: 'OPERATION', label: 'Vesting', text: 'shall become vested', origin: 'OWN', source_span_id: SPAN_ID, start_byte: 200, end_byte: 219, gap_before: false, children: [] },
    ],
    conclusions: { table_key: 'equity-awards-table', row_label: 'Company Stock Option', row_detail: 'Unvested, not vesting by its terms', cells: [{ column_id: 'vestingTreatment', code, component_ids: ['opt-1-o'] }] },
  };
}

test('C15: "Fully vested (accelerated)" on a fact whose own words say "continued service" is a problem; the conditional code, or no such words, is not', () => {
  const problems = validateFactConclusions(optionFact('subject to the holder’s continued service with Parent through the first anniversary of the Closing'), { tableShapes });
  assert.ok(problems.some((problem) => /contradicted by the fact's own words "continued service"/.test(problem)), JSON.stringify(problems));
  assert.deepEqual(validateFactConclusions(optionFact('subject to the holder’s Continued Employment through the first anniversary'), { tableShapes }).filter((problem) => /contradicted/.test(problem)).length, 1);
  assert.deepEqual(validateFactConclusions(optionFact(null), { tableShapes }), []);
  assert.deepEqual(validateFactConclusions(optionFact('subject to the holder’s continued service through the first anniversary', 'FULLY_VESTED_CONDITIONAL_UPON_SERVICE'), { tableShapes }), []);
  // Whole words only: "discontinued service" is not the phrase.
  assert.deepEqual(validateFactConclusions(optionFact('after any discontinued service arrangement'), { tableShapes }), []);
});

function absenceFact(dates, extraCells = []) {
  return {
    fact_id: 'r-3-08', proposal_id: 'r-3-08', family_key: 'REPRESENTATIONS', subtype_key: 'NEGATIVE_REPRESENTATION', section_reference: '3.08',
    headline: { label: 'Negative representation', distinguishing_component_ids: [] },
    components: [
      ...dates.map((text, index) => ({ component_id: `r-3-08-d${index}`, kind: 'DATE', label: 'Look-back start date', text, origin: 'OWN', source_span_id: SPAN_ID, start_byte: index * 30, end_byte: index * 30 + text.length, gap_before: false, children: [] })),
      { component_id: 'r-3-08-o', kind: 'OPERATION', label: 'Absence statement', text: 'there has not been', origin: 'OWN', source_span_id: SPAN_ID, start_byte: 100, end_byte: 118, gap_before: false, children: [] },
      { component_id: 'r-3-08-m', kind: 'DEFINED_TERM', label: 'Company Material Adverse Effect', text: 'any Company Material Adverse Effect', origin: 'OWN', source_span_id: SPAN_ID, start_byte: 120, end_byte: 155, gap_before: false, children: [] },
    ],
    conclusions: { table_key: 'representations-qualifiers-table', row_label: 'Absence of Certain Changes or Events', cells: [{ column_id: 'materiality', code: 'MAE_AGGREGATE', component_ids: ['r-3-08-m'] }, ...extraCells] },
  };
}

test('a value column the readout omitted is completed at extraction from the fact\'s one parsable fill_from component, and validates', () => {
  const fact = absenceFact(['Since January 1, 2025']);
  const normalised = { ...fact, conclusions: normaliseConclusionValues(fact, tableShapes) };
  const lookback = normalised.conclusions.cells.find((cell) => cell.column_id === 'lookback');
  assert.ok(lookback, JSON.stringify(normalised.conclusions.cells));
  assert.deepEqual(lookback.value, { canonical: '2025-01-01', unit: 'ISO_DATE' });
  assert.deepEqual(lookback.component_ids, ['r-3-08-d0']);
  assert.deepEqual(validateFactConclusions(normalised, { tableShapes }), []);
  assert.equal(formatValue(lookback.value, 'PERIOD'), 'January 1, 2025');
});

test('an omitted value column is not completed when two components could fill it, nor when the readout already fills it', () => {
  const two = absenceFact(['Since January 1, 2025', 'since December 31, 2023']);
  assert.equal(normaliseConclusionValues(two, tableShapes).cells.some((cell) => cell.column_id === 'lookback'), false);
  const filled = absenceFact(['Since January 1, 2025'], [{ column_id: 'lookback', value: { canonical: 2025, unit: 'year' }, component_ids: ['r-3-08-d0'] }]);
  const cells = normaliseConclusionValues(filled, tableShapes).cells.filter((cell) => cell.column_id === 'lookback');
  assert.equal(cells.length, 1);
  assert.deepEqual(cells[0].value, { canonical: '2025-01-01', unit: 'ISO_DATE' });
  // A readout on a fact with no parsable words is left as it was.
  const none = absenceFact([]);
  assert.deepEqual(normaliseConclusionValues(none, tableShapes).cells, none.conclusions.cells);
  // A date already read into one DATE column is not read into another
  // (Metsera generation 6, 8.01: the outside date became its own extension).
  const outside = {
    family_key: 'TERMINATION', subtype_key: 'OUTSIDE_DATE', fact_type: 'TERMINATION_RIGHT',
    components: [{ component_id: 'od-date', kind: 'DATE', label: 'date', text: 'March 21, 2026', origin: 'OWN', source_span_id: 's', start_byte: 0, end_byte: 14, gap_before: false, children: [] }],
    conclusions: { table_key: 'termination-rights-mutual', row_label: 'Outside / End Date', cells: [{ column_id: 'outsideDate', value: { canonical: '2026-03-21', unit: 'ISO_DATE' }, component_ids: ['od-date'] }] },
  };
  assert.deepEqual(normaliseConclusionValues(outside, tableShapes).cells.map((cell) => cell.column_id), ['outsideDate']);
});

// Ben, 2026-09-14: "sure add a table". A capitalization count is parsed
// from the cited words as a COUNT (the par value in the same words is not
// the count), never taken from the model.
test('a COUNT value cell on the capitalization table takes the code-parsed count of its cited words', () => {
  const component = (id, kind, text, start) => ({ component_id: id, kind, label: id, text, origin: 'OWN', source_span_id: 's', start_byte: start, end_byte: start + text.length, gap_before: false, children: [] });
  const fact = {
    fact_id: 'cap-1', proposal_id: 'cap-1', family_key: 'CAPITALISATION', subtype_key: 'AUTHORISED_CAPITAL', section_reference: '3.02',
    headline: { label: 'Authorised capital', distinguishing_component_ids: ['cap-1-pref'] },
    components: [component('cap-1-pref', 'AMOUNT', '10,000,000 shares of preferred stock, par value $0.00001 per share', 0)],
    conclusions: { table_key: 'capitalization-table', row_label: 'Preferred Stock', cells: [{ column_id: 'authorised', value: { canonical: 10, unit: 'million' }, component_ids: ['cap-1-pref'] }] },
  };
  assert.ok(validateFactConclusions(fact, { tableShapes }).some((p) => /parseComponentValue/.test(p)), 'the model\'s own number does not validate');
  const normalised = { ...fact, conclusions: normaliseConclusionValues(fact, tableShapes) };
  assert.deepEqual(normalised.conclusions.cells[0].value, { canonical: 10000000, unit: 'COUNT' });
  assert.deepEqual(validateFactConclusions(normalised, { tableShapes }), []);
  assert.equal(formatValue(normalised.conclusions.cells[0].value, 'COUNT'), '10,000,000');
  // The issued count never fills the authorised column (C12), and an
  // absence fact is the footer, never a row with cells.
  const issued = { ...fact, subtype_key: 'ISSUED_AND_OUTSTANDING', conclusions: { ...normalised.conclusions, row_label: 'Common Stock' } };
  assert.ok(validateFactConclusions(issued, { tableShapes }).some((p) => /filled only by AUTHORISED_CAPITAL facts/.test(p)));
  const absence = { ...fact, subtype_key: 'CAPITALISATION_ABSENCE', conclusions: { table_key: 'capitalization-table', row_label: 'No other securities', cells: [] } };
  assert.deepEqual(validateFactConclusions(absence, { tableShapes }), []);
});

// Ben, 2026-09-14: "you need to move it over to what we had in the old
// vesrion". The article introduction's readout goes to the representations
// table's General Exceptions row with the row's own codes.
test('a REPRESENTATION_QUALIFICATION readout on the General Exceptions row validates with a code from that row\'s list, not with a representation qualifier', () => {
  const component = (id, kind, text, start) => ({ component_id: id, kind, label: id, text, origin: 'OWN', source_span_id: 's', start_byte: start, end_byte: start + text.length, gap_before: false, children: [] });
  const fact = {
    fact_id: 'intro-1', proposal_id: 'intro-1', family_key: 'REPRESENTATIONS', subtype_key: 'REPRESENTATION_QUALIFICATION', section_reference: 'III-INTRO',
    headline: { label: 'SEC filings exception', distinguishing_component_ids: ['intro-1-period'] },
    components: [
      component('intro-1-risk', 'LIST_ELEMENT', '“Risk Factors,”', 0),
      component('intro-1-period', 'PERIOD', 'at least one (1) business day prior to the date of this Agreement', 20),
    ],
    conclusions: { table_key: 'representations-qualifiers-table', row_label: 'General Exceptions', row_detail: 'SEC Filings', cells: [
      { column_id: 'materiality', code: 'EXCLUDES_RISK_FACTORS', component_ids: ['intro-1-risk'] },
      { column_id: 'lookback', value: { canonical: 1, unit: 'BUSINESS_DAY' }, component_ids: ['intro-1-period'] },
    ] },
  };
  assert.deepEqual(validateFactConclusions(fact, { tableShapes }), []);
  const wrongRow = { ...fact, conclusions: { ...fact.conclusions, cells: [{ column_id: 'materiality', code: 'MAE_AGGREGATE', component_ids: ['intro-1-risk'] }] } };
  assert.ok(validateFactConclusions(wrongRow, { tableShapes }).some((p) => /not one of the materiality codes for row "General Exceptions"/.test(p)));
  const knowledge = {
    ...fact, fact_id: 'kn-1', family_key: 'KEY_DEFINED_TERMS', subtype_key: 'KNOWLEDGE',
    conclusions: { table_key: 'representations-qualifiers-table', row_label: 'Knowledge', row_detail: 'Standard', cells: [{ column_id: 'materiality', code: 'KNOWLEDGE_AFTER_REASONABLE_INQUIRY', component_ids: ['intro-1-risk'] }] },
  };
  assert.deepEqual(validateFactConclusions(knowledge, { tableShapes }), [], 'the knowledge definition belongs on the Knowledge row');
  // Work package 6: the material contracts representation's limbs belong on
  // the Material Contracts row as sub-items.
  const limb = {
    ...fact, fact_id: 'mc-1', family_key: 'MATERIAL_CONTRACTS', subtype_key: 'MATERIAL_CONTRACT_BREACH_TERMINATION_RIGHT',
    conclusions: { table_key: 'representations-qualifiers-table', row_label: 'Material Contracts', row_detail: 'No default', cells: [{ column_id: 'materiality', code: 'MAE_AGGREGATE', component_ids: ['intro-1-risk'] }] },
  };
  assert.deepEqual(validateFactConclusions(limb, { tableShapes }), [], 'the no-default limb belongs on the Material Contracts row');
  const category = { ...limb, subtype_key: 'MATERIAL_CONTRACT_CATEGORY_CRITERION' };
  assert.ok(validateFactConclusions(category, { tableShapes }).some((p) => /does not belong in representations-qualifiers-table/.test(p)), 'a category is never a representation row');
  assert.equal(tableForFact({ family_key: 'REPRESENTATIONS', conclusions: { table_key: 'representations-general-qualifications' } }, tableShapes), null, 'the separate table is gone');
});


// Generation 6: the benefit-plan look-back read "6 year". A period's unit
// is a word, plural past one.
test('formatValue writes a period unit as a word, plural past one', () => {
  const { formatValue } = require('../lib/product/fact-conclusions');
  assert.equal(formatValue({ canonical: 6, unit: 'YEAR' }, 'PERIOD'), '6 years');
  assert.equal(formatValue({ canonical: 1, unit: 'BUSINESS_DAY' }, 'PERIOD'), '1 business day');
  assert.equal(formatValue({ canonical: 2, unit: 'BUSINESS_DAY' }, 'PERIOD'), '2 business days');
});

// Generation 6, 5.02: "no later than forty-eight (48) hours" read as
// "8 hours". The parenthetical digits win; compound number words add up.
test('a period written in words with parenthetical digits parses to the digits', () => {
  const { parseComponentValue } = require('../lib/product/fact-conclusions');
  assert.deepEqual(parseComponentValue('PERIOD', 'no later than forty-eight (48) hours after'), { canonical: 48, unit: 'HOUR' });
  assert.deepEqual(parseComponentValue('PERIOD', 'within twenty-four hours'), { canonical: 24, unit: 'HOUR' });
  assert.deepEqual(parseComponentValue('PERIOD', 'within five (5) Business Days'), { canonical: 5, unit: 'BUSINESS_DAY' });
  // Generation 6, 5.02: "twenty percent (20)% or more" was held.
  assert.deepEqual(parseComponentValue('PERCENTAGE', 'twenty percent (20)% or more'), { canonical: 20, unit: 'PERCENT' });
  // Work package 14 (plan finding (81), NCS generation 5, 3.2 and 4.2): a
  // count whose words are "no", "none" or "zero" of the counted thing is 0;
  // a negation that is not the count ("no later than") is untouched.
  assert.deepEqual(parseComponentValue('AMOUNT', 'no shares of Company Preferred Stock'), { canonical: 0, unit: 'COUNT' });
  assert.deepEqual(parseComponentValue('COUNT', '(ii) no Parent Ordinary Shares'), { canonical: 0, unit: 'COUNT' });
  assert.deepEqual(parseComponentValue('COUNT', 'none of the shares of Company Common Stock'), { canonical: 0, unit: 'COUNT' });
  assert.deepEqual(parseComponentValue('AMOUNT', 'zero shares'), { canonical: 0, unit: 'COUNT' });
  assert.deepEqual(parseComponentValue('AMOUNT', 'not more than 10 shares'), { canonical: 10, unit: 'COUNT' });
  assert.equal(parseComponentValue('AMOUNT', 'a fee'), null);
  assert.equal(parseComponentValue('AMOUNT', '“Cash Consideration” means cash in an amount equal to the product of (x) the Cash Exchange Ratio, multiplied by (y) the Parent Closing Price.'), null, 'a formula states no number');
  assert.equal(formatValue({ canonical: 0, unit: 'COUNT' }, 'COUNT'), '0');
  assert.deepEqual(parseComponentValue('PERCENTAGE', 'fifty percent (50%)'), { canonical: 50, unit: 'PERCENT' });
  assert.deepEqual(parseComponentValue('PERCENTAGE', 'seventy-five percent'), { canonical: 75, unit: 'PERCENT' });
  assert.deepEqual(parseComponentValue('PERIOD', 'at least two (2) Business Days prior'), { canonical: 2, unit: 'BUSINESS_DAY' });
});

// Work package 7 (manager, 2026-10-18; generation 8, 5.02(e)): the
// subsequent match period read 4 business days from "the references to
// four (4) business days will be deemed two (2) business days". A deeming
// form takes the deemed value; any other two-value text parses to nothing.
test('a value deemed another reads the deemed one; two values with no deeming form read nothing', () => {
  const { parseComponentValue, ambiguousValueComponents } = require('../lib/product/fact-conclusions');
  const { componentValueAmbiguous } = require('../lib/product/fact-components');
  assert.deepEqual(parseComponentValue('PERIOD', 'except that the references to four (4) business days will be deemed two (2) business days'), { canonical: 2, unit: 'BUSINESS_DAY' });
  assert.deepEqual(parseComponentValue('PERIOD', 'the four (4) business day period shall be two (2) business days'), { canonical: 2, unit: 'BUSINESS_DAY' });
  assert.deepEqual(parseComponentValue('PERIOD', 'the references to four (4) business days will be three (3) business days'), { canonical: 3, unit: 'BUSINESS_DAY' });
  assert.deepEqual(parseComponentValue('PERIOD', 'the references to five business days shall be deemed to be references to three business days'), { canonical: 3, unit: 'BUSINESS_DAY' });
  assert.equal(parseComponentValue('PERIOD', 'within ten (10) business days, or 48 hours for an amendment'), null, 'two periods and no deeming: nothing');
  assert.equal(componentValueAmbiguous('PERIOD', 'within ten (10) business days, or 48 hours for an amendment'), true);
  assert.equal(componentValueAmbiguous('PERIOD', 'the references to four (4) business days will be deemed two (2) business days'), false);
  assert.equal(componentValueAmbiguous('PERIOD', 'within five (5) Business Days'), false);
  // A repeated value is one value.
  assert.deepEqual(parseComponentValue('PERIOD', 'four (4) business days (the "Match Period"), such four (4) business days'), { canonical: 4, unit: 'BUSINESS_DAY' });
  // AMOUNT, PERCENTAGE and DATE follow the same rule.
  assert.deepEqual(parseComponentValue('AMOUNT', 'a fee of $50,000,000, which shall be $25,000,000 if terminated during the go-shop period'), { canonical: 25000000, unit: 'USD' });
  assert.equal(parseComponentValue('AMOUNT', 'an amount between $40,000,000 and $50,000,000'), null);
  assert.deepEqual(parseComponentValue('PERCENTAGE', 'twenty percent (20%) or more, which threshold shall be fifty percent (50%) after the Closing'), { canonical: 50, unit: 'PERCENT' });
  assert.equal(parseComponentValue('PERCENTAGE', 'more than 15% but less than 50%'), null);
  assert.deepEqual(parseComponentValue('DATE', 'March 21, 2026, which date shall be deemed June 21, 2026 upon an extension'), { canonical: '2026-06-21', unit: 'ISO_DATE' });
  assert.equal(parseComponentValue('DATE', 'the earlier of March 21, 2026 and June 21, 2026'), null);
  // The extractor notes the empty cell.
  const matching = tableShapes.sections.find((section) => section.section_key === 'nosol-superior').tables.find((table) => table.table_key === 'nosol-superior-matching-rights');
  const components = [{ component_id: 'p1', kind: 'PERIOD', text: 'within ten (10) business days, or 48 hours for an amendment', origin: 'OWN' }];
  assert.deepEqual(ambiguousValueComponents({ table: matching, rowLabel: 'Subsequent match period', subtypeKey: 'SUBSEQUENT_MATCH_PERIOD', cells: [], components }).map((entry) => [entry.column_id, entry.component_id, entry.value_kind]), [['period', 'p1', 'PERIOD']]);
  assert.deepEqual(ambiguousValueComponents({ table: matching, rowLabel: 'Subsequent match period', subtypeKey: 'SUBSEQUENT_MATCH_PERIOD', cells: [{ column_id: 'period' }], components }), [], 'a filled cell is not noted');
});

// Work package 7 (b): the Defined Terms section is a reference appendix
// (decision 15, excluded_from_fact_tables). Its table is never offered to
// the extractor and a readout naming it is treated as none.
test('the defined-terms reference appendix is not a fact table: not offered, and a readout naming its table does not validate', () => {
  const { tablesForFamily, findTableByKey, tableForFact } = require('../lib/product/fact-conclusions');
  assert.equal(tablesForFamily('KEY_DEFINED_TERMS', tableShapes).some(({ table }) => table.table_key === 'defined-terms-table'), false);
  assert.ok(tablesForFamily('KEY_DEFINED_TERMS', tableShapes).length > 0, 'the family keeps its fact tables (the Knowledge row, the no-shop definitions)');
  assert.equal(findTableByKey(tableShapes, 'defined-terms-table'), null);
  const fact = {
    fact_id: 'dt-1', family_key: 'KEY_DEFINED_TERMS', subtype_key: 'OTHER_DEFINED_TERM',
    components: [{ component_id: 'dt-1-t', kind: 'DEFINED_TERM', label: 'Tax', text: '“Tax” means any tax', origin: 'OWN', source_span_id: 's', start_byte: 0, end_byte: 20, children: [] }],
    conclusions: { table_key: 'defined-terms-table', row_label: 'Tax', cells: [{ column_id: 'definition', text: 'any tax', component_ids: ['dt-1-t'] }] },
  };
  assert.equal(tableForFact(fact, tableShapes), null);
  assert.ok(validateFactConclusions(fact, { tableShapes }).length > 0, 'the readout is dropped at extraction with a note, the fact stays');
});

// Metsera generation 6, 7.02 (2026-09-14): the extractor returned the second
// bring-down tier and the buyer's officer certificate without conclusions.
// A closing condition's row follows from its fact type, and the party's
// table from the statement's words.
test('defaultConclusions gives a fact with no readout the row its fact type names, on the table its statement words choose', () => {
  const { defaultConclusions } = require('../lib/product/fact-conclusions');
  const buyer = defaultConclusions({ family_key: 'CLOSING_CONDITIONS', subtype_key: 'OFFICER_CERTIFICATE', fact_type: 'OFFICER_CERTIFICATE_REQUIRED', statement: 'The respective obligation of Parent and Merger Sub to effect the Merger is subject to a certificate.' }, tableShapes);
  assert.deepEqual(buyer, { table_key: 'conditions-b-table', row_label: "Officer's Certificate", cells: [] });
  const seller = defaultConclusions({ family_key: 'CLOSING_CONDITIONS', subtype_key: 'BRINGDOWN', fact_type: 'GENERAL_CLOSING_CONDITION', statement: 'The obligation of the Company to effect the Merger is subject to the representations being true.' }, tableShapes);
  assert.deepEqual(seller, { table_key: 'conditions-s-table', row_label: 'Accuracy of Representations', cells: [] });
  const mutual = defaultConclusions({ family_key: 'CLOSING_CONDITIONS', subtype_key: 'STOCKHOLDER_APPROVAL', fact_type: 'STOCKHOLDER_APPROVAL_CONDITION', statement: 'The respective obligation of each party to effect the Merger is subject to the Company Stockholder Approval.' }, tableShapes);
  assert.deepEqual(mutual, { table_key: 'conditions-table', row_label: 'Stockholder Approval', cells: [] });
  // Work package 19 (d) (NCS generation 5, 6.1 and 6.3): a general
  // condition that is not a bring-down takes the catch-all row of the table
  // its statement's words choose, written either way round. Work package 30
  // (plan finding (243)): the catch-all says what it is.
  assert.deepEqual(defaultConclusions({ family_key: 'CLOSING_CONDITIONS', subtype_key: 'GENERAL_CLOSING_CONDITION', fact_type: 'GENERAL_CLOSING_CONDITION', statement: 'The obligation of the Company to effect the Merger is subject to a condition.' }, tableShapes), { table_key: 'conditions-s-table', row_label: 'Other conditions (not otherwise classified)', cells: [] });
  assert.equal(defaultConclusions({ family_key: 'CLOSING_CONDITIONS', subtype_key: 'TAX_OPINION', fact_type: 'GENERAL_CLOSING_CONDITION', statement: "As a condition to the Company's obligation to effect the Merger, the Company shall have received an opinion." }, tableShapes).row_label, 'Tax opinion');
  assert.equal(defaultConclusions({ family_key: 'CLOSING_CONDITIONS', subtype_key: 'GENERAL_CLOSING_CONDITION', fact_type: 'GENERAL_CLOSING_CONDITION', statement: 'The obligation of each Party to effect the Merger is subject to the mailing of the Information Statement.' }, tableShapes).row_label, 'Other mutual conditions');
  assert.equal(defaultConclusions({ family_key: 'CLOSING_CONDITIONS', subtype_key: 'OFFICER_CERTIFICATE', fact_type: 'OFFICER_CERTIFICATE_REQUIRED', statement: 'A certificate is delivered.' }, tableShapes), null, 'no words, no table');
  assert.deepEqual(validateFactConclusions({ ...{ family_key: 'CLOSING_CONDITIONS', subtype_key: 'OFFICER_CERTIFICATE', components: [] }, conclusions: buyer }, { tableShapes }), []);
});

// Metsera generation 7, 3.01: "Except as disclosed in SEC filings" coded on
// the Organization row. The intro row's own codes are dropped elsewhere.
test('stripIntroRowCodes drops the General Exceptions codes from a representation row and keeps them on the intro row', () => {
  const { stripIntroRowCodes, tableForFact } = require('../lib/product/fact-conclusions');
  const { table } = tableForFact({ family_key: 'REPRESENTATIONS', conclusions: { table_key: 'representations-qualifiers-table' } }, tableShapes);
  const rep = { table_key: 'representations-qualifiers-table', row_label: 'Organization; Qualification; Standing', cells: [
    { column_id: 'materiality', code: 'EXCEPT_AS_DISCLOSED_IN_SEC_FILINGS', component_ids: ['a'] },
    { column_id: 'materiality', code: 'MAE_AGGREGATE', component_ids: ['b'] },
  ] };
  const stripped = stripIntroRowCodes(rep, table);
  assert.deepEqual(stripped.dropped, [{ column_id: 'materiality', code: 'EXCEPT_AS_DISCLOSED_IN_SEC_FILINGS' }]);
  assert.deepEqual(stripped.conclusions.cells.map((cell) => cell.code), ['MAE_AGGREGATE']);
  const intro = { ...rep, row_label: 'General Exceptions', row_detail: 'SEC Filings' };
  assert.deepEqual(stripIntroRowCodes(intro, table).dropped, []);
});

// Work package 17: the savings clause lands on its row by its words
// (NCS 5.2(d), stored as EXCEPTION_PREREQUISITE with no readout).
test('defaultConclusions places the no-shop savings clause on its row by words_rows, with Yes read from the words, and leaves the breach prerequisite alone', () => {
  const { defaultConclusions } = require('../lib/product/fact-conclusions');
  const component = (id, kind, text) => ({ component_id: id, kind, label: id, text, origin: 'OWN', children: [] });
  const savings = {
    family_key: 'NO_SHOP', subtype_key: 'EXCEPTION_PREREQUISITE', fact_type: 'EXCEPTION_PREREQUISITE',
    statement: 'Parent and Merger Sub acknowledge and agree that any determination or action by the Company or the Company Board in accordance with Section 5.2(c) shall not be deemed to be a breach or violation of Section 5.2(a).',
    headline: { label: 'Fiduciary savings clause', summary: 'Company and Company Board actions under the fiduciary exception are not a no-shop breach' },
    components: [component('c1', 'ACTOR', 'Parent and Merger Sub'), component('c2', 'OPERATION', 'acknowledge and agree'), component('c3', 'OBJECT', 'any determination or action by the Company or the Company Board'), component('c4', 'CONDITION', 'in accordance with Section 5.2(c)'), component('c5', 'TERM', 'shall not be deemed to be a breach or violation of this Section 5.2(a)')],
  };
  const readout = defaultConclusions(savings, tableShapes);
  assert.equal(readout?.table_key, 'nosol-fiduciary-table');
  assert.equal(readout.row_label, 'Fiduciary actions are not a breach');
  assert.equal(readout.rule, 'words_rows');
  assert.deepEqual(readout.cells.find((cell) => cell.column_id === 'provision'), { column_id: 'provision', code: 'YES', component_ids: ['c5'] }, 'Yes, citing the words that say so');
  assert.ok(readout.cells.some((cell) => cell.column_id === 'asDrafted'));
  // Metsera's form.
  const metsera = { ...savings, components: [component('m1', 'OBJECT', 'any action taken by the Company Board in compliance with Section 5.02(d)'), component('m2', 'OPERATION', 'shall not constitute a breach of Section 5.02(a)')] };
  assert.equal(defaultConclusions(metsera, tableShapes).row_label, 'Fiduciary actions are not a breach');
  // The prerequisite that the proposal did not result from a breach is not this row.
  const prerequisite = { ...savings, statement: 'The permissions are available only where the Acquisition Proposal did not result from a breach of Section 5.2(a).', headline: { label: 'No breach prerequisite', summary: 'Proposal must not result from a breach' },
    components: [component('p1', 'OBJECT', 'a bona fide unsolicited Acquisition Proposal from a Person'), component('p2', 'CONDITION', 'that did not result from a breach of Section 5.2(a) or Section 5.2(b)')] };
  const other = defaultConclusions(prerequisite, tableShapes);
  assert.notEqual(other && other.row_label, 'Fiduciary actions are not a breach');
});


// The review of the Claude Apogee run (2026-10-25) showed 51 cells dropped
// in 5.2, every one the asDrafted column, on a missing `text` the page never
// reads: an as-drafted column shows the fact's own words, so a cell that
// cites the components is complete without text of its own. A value column
// still needs its value, so the neighbouring rule stays.
test('an as-drafted cell needs only its components, not text of its own', () => {
  const family = 'INTERIM_OPERATING';
  const { table } = tablesForFamily(family, tableShapes).find((entry) => entry.table.table_key === 'ioc-exceptions-negative-covenants');
  const label = table.fixed_row_labels[0];
  const valueColumn = (table.columns || []).find((column) => column.render === 'value' && !column.derived);
  const fact = (cells) => ({
    family_key: family, subtype_key: 'RESTRICTIVE_COVENANT', fact_type: 'INTERIM_OPERATING_RESTRICTIVE_COVENANT',
    components: [{ component_id: 'c1', kind: 'OPERATION', text: 'shall not amend or modify any privacy policies', origin: 'OWN', start_byte: 0, end_byte: 45 }],
    conclusions: { table_key: table.table_key, row_label: label, cells },
  });
  assert.equal(tableForFact(fact([]), tableShapes).table.table_key, 'ioc-exceptions-negative-covenants');
  // No text on the as-drafted cell: complete.
  assert.deepEqual(validateFactConclusions(fact([{ column_id: 'asDrafted', component_ids: ['c1'] }]), { tableShapes }), []);
  // A value cell without its value still fails.
  if (valueColumn) {
    const problems = validateFactConclusions(fact([{ column_id: valueColumn.column_id, component_ids: ['c1'] }]), { tableShapes });
    assert.ok(problems.some((problem) => /value column needs/.test(problem)), problems.join(' | '));
  }
});

// The exported renderer must not show a dash for the as-drafted cell the
// validator now allows without text: the page shows the fact's own words, so
// a helper that prints "—" reads as "absent" (the review of 2026-10-25,
// finding 16).
test('an as-drafted cell with no text renders empty in the helper, not a dash', () => {
  const fact = {
    family_key: 'INTERIM_OPERATING', subtype_key: 'RESTRICTIVE_COVENANT', fact_type: 'INTERIM_OPERATING_RESTRICTIVE_COVENANT',
    headline: { label: 'Privacy', summary: 'The Company does not amend its privacy policies' },
    components: [{ component_id: 'c1', kind: 'OPERATION', text: 'shall not amend or modify any privacy policies', origin: 'OWN', start_byte: 0, end_byte: 45 }],
    conclusions: { table_key: 'ioc-exceptions-negative-covenants', row_label: 'Charter / Bylaws Amendments', cells: [{ column_id: 'asDrafted', component_ids: ['c1'] }] },
  };
  const rendered = renderConclusionCells(fact, tableShapes);
  const cell = rendered.find((entry) => entry.column_id === 'asDrafted');
  assert.ok(cell, 'the as-drafted column renders');
  assert.equal(cell.text, '');
});

// Plan finding (311), the persistence audit (Ben, 2026-11-01: "make sure
// that what you've built is a persistent system ... if you did reextract
// this stuff, it would work properly"): the (309) page rules run at
// admission too, on the real shapes.
test('refineCodesByWords sharpens REQUIRED to REQUIRED_IMMEDIATELY on "immediately", and MUST_DEFEND to MUST_DEFEND_INCLUDING_APPEALS on "contest and resist"', () => {
  const { refineCodesByWords, findTableByKey } = require('../lib/product/fact-conclusions');
  const component = (id, kind, text) => ({ component_id: id, kind, label: id, text, origin: 'OWN', children: [] });
  const core = findTableByKey(tableShapes, 'nosol-noshop-core-mechanics').table;
  const dataRoom = {
    statement: 'The Company shall immediately discontinue access to any physical or electronic data room.',
    headline: { label: 'Data room', summary: 'Company immediately cuts data-room access' },
    components: [component('d1', 'ACTOR', 'the Company'), component('d2', 'OPERATION', 'shall immediately discontinue access'), component('d3', 'OBJECT', 'any physical or electronic data room')],
  };
  const refined = refineCodesByWords(dataRoom, core, { table_key: core.table_key, row_label: 'Data-room access terminated', cells: [{ column_id: 'provision', code: 'REQUIRED', component_ids: ['d2'] }] });
  assert.deepEqual(refined?.refined, [{ column_id: 'provision', from: 'REQUIRED', to: 'REQUIRED_IMMEDIATELY' }]);
  assert.deepEqual(refined.cells[0], { column_id: 'provision', code: 'REQUIRED_IMMEDIATELY', component_ids: ['d2'] });
  // The row's own list must allow the refined code (REQUIRED_IMMEDIATELY is on both rows since (311)).
  assert.ok(core.columns.find((column) => column.column_id === 'provision').vocabulary_by_row['Data-room access terminated'].includes('REQUIRED_IMMEDIATELY'));
  // Nothing on a fact whose words do not match.
  const prompt = { ...dataRoom, statement: 'The Company shall promptly discontinue access.', headline: { label: 'Data room', summary: 'Company promptly cuts data-room access' }, components: [component('p1', 'OPERATION', 'shall promptly discontinue access')] };
  assert.equal(refineCodesByWords(prompt, core, { table_key: core.table_key, row_label: 'Data-room access terminated', cells: [{ column_id: 'provision', code: 'REQUIRED', component_ids: ['p1'] }] }), null);
  const antitrust = findTableByKey(tableShapes, 'antitrust-regulatory-table').table;
  const litigation = {
    statement: 'Each Party shall use its reasonable best efforts to contest and resist any Legal Proceeding that prohibits consummation of the Transactions.',
    headline: { label: 'Litigation', summary: 'Parties contest proceedings blocking the Transactions' },
    components: [component('l1', 'OPERATION', 'use its reasonable best efforts to contest and resist any Legal Proceeding')],
  };
  const out = refineCodesByWords(litigation, antitrust, { table_key: antitrust.table_key, row_label: 'Regulatory litigation', cells: [{ column_id: 'provision', code: 'MUST_DEFEND', component_ids: ['l1'] }] });
  assert.equal(out.cells[0].code, 'MUST_DEFEND_INCLUDING_APPEALS');
});

test('routeByWords sends the control-of-operations boilerplate to Other provisions, and aliasRowLabel maps the renamed antitrust row', () => {
  const { routeByWords, aliasRowLabel, findTableByKey } = require('../lib/product/fact-conclusions');
  const component = (id, kind, text) => ({ component_id: id, kind, label: id, text, origin: 'OWN', children: [] });
  const affirmative = findTableByKey(tableShapes, 'ioc-exceptions-affirmative-covenants').table;
  const control = {
    statement: 'Prior to the Effective Time, the Company shall exercise, consistent with the terms and conditions of this Agreement, complete control and supervision of its operations and those of its Subsidiaries.',
    headline: { label: 'Control of operations', summary: 'Company retains complete control and supervision of its operations' },
    components: [component('c1', 'OBJECT', 'complete control and supervision'), component('c2', 'OBJECT', 'of its operations and those of its Subsidiaries')],
  };
  assert.equal(routeByWords(control, affirmative).to, 'other_provisions');
  const ordinary = { ...control, statement: 'The Company shall use commercially reasonable efforts to conduct its business in the ordinary course.', headline: { label: 'Ordinary course', summary: 'Company conducts its business in the ordinary course' }, components: [component('o1', 'OPERATION', 'use commercially reasonable efforts to conduct its business in the ordinary course')] };
  assert.equal(routeByWords(ordinary, affirmative), null);
  const antitrust = findTableByKey(tableShapes, 'antitrust-regulatory-table').table;
  assert.equal(aliasRowLabel(antitrust, 'Remedy commitment (divestiture cap)'), 'Remedies cap');
  assert.equal(aliasRowLabel(antitrust, 'Remedies cap'), null);
});

// Round 4 (Ben, 2026-11-01: "for no other reps/fraud, why does that not show
// resulting rows in QXO?"): QXO's five facts, without a readout, placed by
// subtype and by whose representations they concern.
test('side_rows places no-other-reps facts by subtype and by the party whose representations they concern', () => {
  const { defaultConclusions } = require('../lib/product/fact-conclusions');
  const fact = (subtype, statement) => ({ family_key: 'NO_OTHER_REPS_FRAUD', subtype_key: subtype, statement, headline: { label: 'x', summary: 'x' },
    components: [{ component_id: 'c1', kind: 'OBJECT', label: 'c1', text: statement.slice(0, 40), origin: 'OWN', children: [] }] });
  const row = (subtype, statement) => defaultConclusions(fact(subtype, statement), tableShapes)?.row_label;
  assert.equal(row('NO_OTHER_REPRESENTATIONS_DISCLAIMER', 'The Company disclaims any other representations or warranties, whether made by the Company or its Affiliates.'), 'Seller no-other-reps');
  assert.equal(row('NO_OTHER_REPRESENTATIONS_DISCLAIMER', 'Titanium Merger Sub and Forward Merger Sub disclaim any other representations or warranties.'), 'Buyer no-other-reps');
  assert.equal(row('NO_OTHER_REPRESENTATIONS_DISCLAIMER', 'Parent and Merger Sub acknowledge that neither the Company nor any other Person makes any other express or implied representation.'), 'Seller no-other-reps', 'the maker is the party after "neither"');
  assert.equal(row('NON_RELIANCE_ACKNOWLEDGMENT', 'The Company acknowledges that, except for the representations in Section 3.2, none of Parent or its Affiliates makes any representation, and it is not relying on any.'), 'Seller non-reliance');
  assert.equal(row('NON_RELIANCE_ACKNOWLEDGMENT', 'Parent, Titanium Merger Sub and Forward Merger Sub are not relying on any representation or warranty except those in Section 3.1.'), 'Buyer non-reliance');
  assert.equal(row('INDEPENDENT_INVESTIGATION_ACKNOWLEDGMENT', 'Each of Parent and Merger Sub has conducted its own independent review and analysis of the Company.'), 'Buyer independent investigation');
});

test('fee readouts keep the recorded payer on its own row and the amount in its stated currency', () => {
  // Signed-deal excerpts from historical extraction recordings, adapted only
  // to the current fact-table input. TopBuild's two fees have the same amount.
  const cases = [
    ['topbuild-termination-fee-20260809-2xk-r1-final', '6.5', [600000000, 600000000]],
    ['skechers-termination-fee-20260809-2xk-final', '8.3', [339883891, 534103258]],
    ['metsera-termination-fee-20260809-2xk-final', '8.02', [190000000]],
    ['redhat-termination-fee-20260809-2xk-final', '5.06', [975000000]],
    ['skywater-termination-fee-20260809-2xk-final', '10.5', [51573958.07]],
  ];
  for (const [directory, section, amounts] of cases) {
    const file = path.join(__dirname, '../evidence/canonical-v2', directory, `native-producer-recorded-response-${section}.json`);
    const recording = JSON.parse(fs.readFileSync(file, 'utf8'));
    const assertions = JSON.parse(recording.raw_response_text).fee_amount_assertions;
    assert.equal(assertions.length, amounts.length);
    for (const [index, assertion] of assertions.entries()) {
      const company = assertion.fee_side === 'SELLER';
      const payer = { column_id: 'payer', code: company ? 'COMPANY' : 'PARENT', component_ids: ['actor'] };
      const amount = { column_id: 'amount', value: { canonical: amounts[index], unit: 'USD' }, component_ids: ['amount'] };
      const row = company ? 'Company termination fee' : 'Reverse termination fee';
      function problems(rowLabel, cells, subtype = 'FEE_AMOUNT', actor = assertion.payer_party) {
        return validateFactConclusions({
          family_key: 'TERMINATION_FEE', subtype_key: subtype,
          components: [
            { component_id: 'actor', kind: 'ACTOR', text: actor },
            { component_id: 'amount', kind: 'AMOUNT', text: assertion.quote },
          ],
          conclusions: { table_key: 'termination-fees-table', row_label: rowLabel, cells },
        }, { tableShapes });
      }
      assert.deepEqual(problems(row, [payer, amount]), [], directory);
      const reversed = company ? 'Reverse termination fee' : 'Company termination fee';
      assert.match(problems(reversed, [{ ...payer, code: company ? 'PARENT' : 'COMPANY' }, amount]).join(), /contradicts cited ACTOR/, directory);
      assert.match(problems(row, [{ ...payer, code: company ? 'PARENT' : 'COMPANY' }, amount]).join(), /payer codes for row/, directory);
      assert.match(problems(row, [payer, { ...amount, value: { ...amount.value, unit: 'EUR' } }]).join(), /value does not match/, directory);
      assert.match(problems(row, [payer, { ...amount, component_ids: ['actor'] }]).join(), /value does not match/, directory);
      // Either party may owe reimbursement. These fee-specific row rules
      // must not determine the payer of a different obligation.
      assert.deepEqual(problems('Expense reimbursement', [payer], 'EXPENSE_REIMBURSEMENT'), [], directory);
      // With no explicit payer role the side-specific ACTOR check abstains.
      const reversedPayer = { ...payer, code: company ? 'PARENT' : 'COMPANY' };
      for (const ambiguous of ['Parent and the Company', 'Parent shall pay to Company', 'Merger Sub']) {
        assert.deepEqual(problems(reversed, [reversedPayer], 'FEE_AMOUNT', ambiguous), [], directory);
      }
    }
  }
});

test('explicit signed no-interest and mutual-written-consent terms contradict an absent readout', () => {
  // Mirati recitals and §7.1(a); 2seventy §8.1(a) uses "agreement".
  const examples = [
    {
      family: 'CONSIDERATION', subtype: 'CONSIDERATION_PACKAGE', table: 'consideration-structure',
      row: 'the Merger', column: 'withoutInterest', kind: 'QUALIFIER', words: 'without interest',
      ambiguous: 'without interest unless otherwise required by law', otherSubtype: 'EXCHANGE_MECHANICS',
      negative: 'including interest accrued through the payment date',
    },
    {
      family: 'TERMINATION', subtype: 'MUTUAL_CONSENT', table: 'termination-rights-mutual',
      row: 'Mutual consent', column: 'writtenConsent', kind: 'CONDITION',
      words: 'by mutual written consent of Parent and the Company at any time prior to the Closing',
      ambiguous: 'by mutual written consent of Parent and the Company or by their oral agreement',
      otherSubtype: 'OUTSIDE_DATE', negative: 'the mutual consent of the parties need not be in writing',
    },
  ];
  for (const e of examples) {
    const component = {
      component_id: 'operand', kind: e.kind, origin: 'OWN', children: [], text: e.words,
      start_byte: 0, end_byte: Buffer.byteLength(e.words), source_span_id: 'operand-span',
    };
    const cell = { column_id: e.column, component_ids: ['operand'], present: true };
    const fact = {
      fact_id: 'probe', family_key: e.family, subtype_key: e.subtype, section_reference: 'probe',
      headline: { label: e.row, distinguishing_component_ids: ['operand'] }, components: [component],
      conclusions: { table_key: e.table, row_label: e.row, cells: [cell] },
    };
    const errors = () => validateFactConclusions(fact, { tableShapes });
    const display = () => renderConclusionCells(fact, tableShapes).find(c => c.column_id === e.column).text;
    const publishedCell = () => {
      const { buildTableView } = require('../lib/product/table-view');
      const view = buildTableView({ facts: [fact], tableShapes });
      const table = view.sections.flatMap(s => s.tables).find(t => t.table_key === e.table);
      return table.rows.flatMap(row => row.cells).find(c => c.column_id === e.column);
    };
    assert.deepEqual(errors(), []);
    assert.equal(display(), 'Present');
    cell.present = false;
    assert.match(errors().join(' '), /present=false contradicts/);
    assert.equal(display(), 'Review required');
    assert.equal(publishedCell().label, 'Review required');
    assert.deepEqual(publishedCell().component_ids, ['operand']);

    component.text = e.negative;
    assert.deepEqual(errors(), []);
    assert.equal(display(), 'Not present');
    assert.equal(publishedCell().label, 'Not present');
    cell.present = true;
    assert.match(errors().join(' '), /present=true contradicts/);
    cell.present = false;
    component.text = e.ambiguous;
    assert.deepEqual(errors(), []);
    assert.equal(display(), 'Unverified absence');
    assert.equal(publishedCell().label, 'Unverified absence');
    component.text = e.words;
    fact.subtype_key = e.otherSubtype;
    assert.deepEqual(errors(), []);
    assert.equal(display(), 'Unverified absence');
    fact.subtype_key = e.subtype;
    component.origin = 'DEFINITION';
    assert.deepEqual(errors(), []);
    component.origin = 'OWN';
    cell.component_ids = ['wrong'];
    assert.match(errors().join(' '), /not part of this fact/);
    assert.equal(display(), '—');
    assert.ok(!publishedCell()?.label);
    cell.component_ids = ['operand'];
    delete cell.present;
    assert.match(errors().join(' '), /needs present/);
    assert.equal(display(), '—');
    assert.ok(!publishedCell()?.label);
    fact.conclusions.cells = [];
    assert.deepEqual(errors(), []);
    assert.equal(display(), '—');
    assert.notEqual(publishedCell()?.label, 'Not present');
  }
});
