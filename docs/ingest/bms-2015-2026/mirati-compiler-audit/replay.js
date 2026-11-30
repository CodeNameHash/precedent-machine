'use strict';

const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const { gunzipSync } = require('node:zlib');

const [prepared, checkout = path.resolve(__dirname, '../../../..')] = process.argv.slice(2);
if (!prepared) throw new Error('Usage: node replay.js <prepared BMS directory> [engine checkout]');
const load = file => require(path.resolve(checkout, file));
const { buildAgreementSectionDraft, LONG_SECTION_SPLIT } = load('lib/product/agreement-draft');
const { createClaudeCliProductModel } = load('lib/product/claude-cli-model');
const { CLAUDE_CLI_SONNET_MODEL_CONFIG, REQUEST_PROFILES } = load('lib/product/product-model-config');
const { withExactSpanReferences } = load('lib/product/span-text-references');
const { previewFactsFromWorkspace } = load('lib/product/provisions-preview');
const { buildTableView } = load('lib/product/table-view');
const legalSchema = load('contracts/product/legal-schema.v2.json');
const tableShapes = load('contracts/product/table-shapes.v3.json');
const sha = value => createHash('sha256').update(value).digest('hex');
const readGzip = file => gunzipSync(readFileSync(file)).toString('utf8');
const readDeal = name => JSON.parse(readGzip(path.join(prepared, 'mirati-therapeutics', name + '.json.gz')));
const sourceDocument = readDeal('source');
const agreementStructure = readDeal('structure');
const node = agreementStructure.nodes.find(n => n.kind === 'SECTION' && n.reference === '1.5');
assert.equal(sha(sourceDocument.canonical_text), 'b8b95e9330a3392a163e6ce8178b4555a9b9c1536e4b5208db1df2d9e05e7f14');

const arms = {
  inline: '15f7eb908cc6ef186aa5a3dae8a6d524928cf196585232fee5d55d31fb9f2545',
  exact: 'bdb3ae0526ed1d488a4e80b09baef26005eef2808ca79bda7c6509f30a688aa4',
};

async function replay(name) {
  const answerText = readGzip(path.join(__dirname, name + '.json.gz'));
  const family = 'CONSIDERATION';
  async function create(wire) {
    const message = JSON.parse(wire.messages[0].content);
    let text;
    if (message.call_kind === 'ROUTING') {
      text = JSON.stringify({
        families: [family], disposition: 'FAMILY_ASSIGNED', rationale: 'Fixed routing for size measurement',
        deterministic_disagreements: message.deterministic_family_evidence.filter(x => x.section_family !== family)
          .map(x => ({family_key: x.section_family, reason: 'Fixed routing for size measurement'})),
      });
    } else if (message.call_kind === 'RESIDUAL') {
      text = JSON.stringify({ paragraphs: message.paragraphs.map(p => ({
        source_span_id: p.source_span_id, disposition: 'KNOWN_FAMILY', family_keys: [family], rationale: 'Measurement only',
      })) });
    } else {
      assert.equal(message.call_kind, 'EXTRACTION');
      assert.equal(sha(wire.system), '21c2820eeda2b35b9316bc5a8f6bd043603d75424b611998e6359d60df691f7f');
      const bound = name === 'exact' ? withExactSpanReferences(message) : message;
      assert.equal(sha(JSON.stringify(bound)), arms[name], 'recording belongs to a different extraction request');
      text = answerText;
    }
    return { claude_completion: {status: 'COMPLETE', subtype: 'success'}, usage: {input_tokens: 0, output_tokens: 0}, content: [{type: 'text', text}] };
  }
  const model = createClaudeCliProductModel({modelConfig: CLAUDE_CLI_SONNET_MODEL_CONFIG, client: {messages: {create}}});
  const result = await buildAgreementSectionDraft({sourceDocument, agreementStructure, node, model, legalSchema, tableShapes,
    requestProfile: REQUEST_PROFILES.DEFAULT_CLI, longSectionSplit: LONG_SECTION_SPLIT});
  const analysis = {source_document: sourceDocument, agreement_structure: agreementStructure, sections: [result.routing],
    residual_passes: [result.residual_pass], source_closures: [result.source_closure], proposals: result.proposals,
    spans: result.spans, proposition_groups: result.groups, fact_links: result.links, coverage_assertions: result.coverage, issues: result.issues};
  const preview = previewFactsFromWorkspace({analysis, review: {version: 0, state: {status: 'DRAFT', items: [], agreement_coverage: {decision: 'PENDING'}}}});
  const view = buildTableView({facts: preview.facts, heldFacts: preview.held_facts, legalSchema, tableShapes});
  const componentTable = view.sections.flatMap(section => section.tables).find(table => table.table_key === 'consideration-components');
  const componentRows = (componentTable?.rows || []).map(row => row.cells.map(cell => cell.label));
  return {name, componentRows, answer_sha256: sha(answerText), proposed: result.proposals.length, valid: preview.facts.length,
    held: preview.held_facts.length, issues: result.issues.map(issue => issue.code),
    tables: view.sections.flatMap(section => section.tables).filter(table => table.rows.length > 0)
      .map(table => ({key: table.table_key, rows: table.rows.length}))};
}

Promise.all(Object.keys(arms).map(replay)).then(results => console.log(JSON.stringify(results, null, 2))).catch(error => {
  console.error(error);
  process.exitCode = 1;
});
