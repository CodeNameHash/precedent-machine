const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { gunzipSync } = require('node:zlib');
const { buildTableView } = require('../lib/product/table-view');
const { walk } = require('../lib/product/fact-components');
const tableShapes = require('../contracts/product/table-shapes.v3.json');
const legalSchema = require('../contracts/product/legal-schema.v2.json');

test('Apogee coded table cells retain their original released proposal and component references', () => {
  const snapshot = path.join(__dirname, '../lib/research/private/apogee-release.json.gz');
  const release = JSON.parse(gunzipSync(fs.readFileSync(snapshot)));
  const facts = release.summary.families.flatMap(group => group.facts).map(fact => ({
    ...fact, conclusions: release.conclusionsByProposal[fact.source_id],
  }));
  assert.equal(facts.length, 733);
  assert.equal(facts.filter(fact => fact.conclusions).length, 657);
  const cash = facts.find(fact => fact.conclusions?.table_key === 'consideration-components' && fact.conclusions.row_label === 'Cash');
  const form = cash.conclusions.cells.find(cell => cell.column_id === 'form');
  assert.equal(form.code, 'CASH');
  const bytes = Buffer.from(release.canonicalText);
  for (const id of form.component_ids) {
    const [part] = [...walk(cash.components)].find(([component]) => component.component_id === id);
    assert.equal(bytes.subarray(part.start_byte, part.end_byte).toString(), part.text);
  }
  const tableView = buildTableView({facts, tableShapes, legalSchema});
  const { apogeeCashSelection } = require('../lib/research/apogee-cash-selection');
  const selection = apogeeCashSelection(tableView);
  assert.equal(selection.tableKey, 'consideration-structure');
  assert.equal(selection.factId, cash.review_item_id);
  assert.equal(selection.sourceTab, true);
  const [amount] = [...walk(cash.components)].find(([component]) => component.component_id === selection.componentId);
  assert.equal(bytes.subarray(amount.start_byte, amount.end_byte).toString(), '$135.11');
  assert.ok(tableView.sections.some(section =>
    section.tables.some(table => table.table_key === 'consideration-components' && table.rows.length)));
});

test('Apogee empty sections say whether the agreement lacks the provision or the release missed it', () => {
  const { emptySectionReason } = require('../lib/product/table-view');
  const snapshot = path.join(__dirname, '../lib/research/private/apogee-release.json.gz');
  const release = JSON.parse(gunzipSync(fs.readFileSync(snapshot)));
  const facts = release.summary.families.flatMap(group => group.facts).map(fact => ({
    ...fact, conclusions: release.conclusionsByProposal[fact.source_id],
  }));
  const filled = new Set(buildTableView({facts, tableShapes, legalSchema}).sections.map(section => section.section_key));
  const empty = tableShapes.sections.filter(section => section.section_key !== 'defined-terms' && !filled.has(section.section_key));
  assert.deepEqual(Object.fromEntries(empty.map(section => [section.section_key, emptySectionReason(section, facts)])), {
    'mae-definitions': 'not_extracted',
    'parent-ioc-exceptions': 'absent',
  });
  // The agreement has no Parent conduct-of-business covenant: Article V binds only the Company.
  assert.doesNotMatch(release.canonicalText, /Parent shall not/);
  assert.match(release.canonicalText, /“Material Adverse Effect” means/);
});
