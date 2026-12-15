'use strict';

// Rebuild the BMS end-date comparison from pinned SEC sources. Pass the
// directory of staged source.json.gz captures, or --fetch to retrieve the
// seven exhibits with the product intake adapter. No provider is invoked.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { gunzipSync } = require('node:zlib');
const { createHash } = require('node:crypto');
const corpus = require('./source-verification.json');
const { createSecIntakeAdapter } = require('../../../lib/product/sec-intake');
const { buildAgreementStructure } = require('../../../lib/product/agreement-structure');
const { buildSourceClosure, sourceClosureForModel, substantiveSections } = require('../../../lib/product/source-context');
const { buildAgreementSectionDraft } = require('../../../lib/product/agreement-draft');
const { auditEnforcementExtensions } = require('../../../scripts/product/audit-enforcement-extensions');
const { uncitedSectionSentences } = require('../../../lib/product/uncited-sentences');
const { REQUEST_PROFILES } = require('../../../lib/product/product-model-config');
const { legalSchemaForVersion } = require('../../../lib/product/legal-schema-selection');

const reviewed = {
  '2seventy-bio': ['8.1', '9.5', '9.11'],
  celgene: ['11.08', '11.13'],
  'karuna-therapeutics': ['8.1', '9.12', '9.13'],
  'mirati-therapeutics': ['8.5'],
  myokardia: ['8.07', '8.08'],
  rayzebio: ['9.5'],
  'turning-point-therapeutics': ['9.5'],
};
const positive = 'karuna-therapeutics/9.13';
const enforcementSentence = 'To the extent any Party brings an Action, suit or proceeding to specifically enforce the performance of the terms and provisions of this Agreement (other than an action to specifically enforce any provision that expressly survives the termination of this Agreement), the End Date shall automatically be extended to (a) the twentieth (20th) Business Day following the resolution of such action, suit or proceeding or (b) such other time period established by the court presiding over such Action, suit of proceeding.';
const regulatoryAnchor = 'Eastern Time on March 10, 2026 by either the Company or Parent';
const probes = ['karuna-therapeutics', '2seventy-bio'];

async function routingInput(sourceDocument, agreementStructure, node) {
  let routing;
  const intercepted = new Error('Offline request captured');
  const model = { complete({ call_kind, request }) {
    assert.equal(call_kind, 'ROUTING');
    routing = request;
    throw intercepted;
  } };
  await assert.rejects(buildAgreementSectionDraft({
    sourceDocument, agreementStructure, node, model, legalSchema: legalSchemaForVersion('LEGAL_SCHEMA/V2'),
    requestProfile: REQUEST_PROFILES.DEFAULT_CLI,
  }), error => error === intercepted);
  return routing;
}

async function main(input) {
  if (!input) throw new Error('Pass a capture directory or --fetch');
  const hits = [];
  const requests = [];
  const labels = [];
  const limbs = [];
  let sectionCount = 0;
  for (const item of corpus) {
    const source = input === '--fetch'
      ? await createSecIntakeAdapter().intake({ url: item.url })
      : JSON.parse(gunzipSync(fs.readFileSync(path.join(input, item.target, 'source.json.gz'))));
    assert.equal(source.retrieval_url, item.url);
    assert.equal(source.raw_sha256, item.document_sha256);
    assert.equal(createHash('sha256').update(Buffer.from(source.raw_bytes_base64, 'base64')).digest('hex'), item.document_sha256);
    const bytes = Buffer.from(source.canonical_text);
    assert.equal(createHash('sha256').update(bytes).digest('hex'), item.canonical_sha256);
    const structure = buildAgreementStructure(source);
    const audit = auditEnforcementExtensions(source, structure);
    for (const node of substantiveSections(structure)) {
      sectionCount++;
      const text = bytes.subarray(node.span.start_byte, node.span.end_byte).toString();
      const key = item.target + '/' + node.reference;
      const sentences = audit.candidates.filter(hit => hit.structure_node_id === node.node_id);
      for (const span of sentences) {
        hits.push({ key, start_byte: span.start_byte, end_byte: span.end_byte, quote: span.exact_text });
      }
      if (!reviewed[item.target].includes(node.reference)) continue;
      labels.push({ key, expected: key === positive, found: sentences.length > 0 });
      if (!probes.includes(item.target)) continue;
      const closure = sourceClosureForModel(buildSourceClosure({
        sourceDocument: source, agreementStructure: structure, nodeId: node.node_id,
      }));
      const routing = await routingInput(source, structure, node);
      const spans = [closure.full_section, ...closure.operative, ...closure.chapeau, ...closure.definitions, ...closure.cross_references];
      const contains = span => span.exact_text.includes(enforcementSentence);
      requests.push({
        key, section_bytes: Buffer.byteLength(text),
        routing_json_bytes: Buffer.byteLength(JSON.stringify(routing)),
        routing_contains_karuna_extension: contains(routing.section),
        routing_contains_control_extension_anchor: routing.section.exact_text.includes(regulatoryAnchor),
        deterministic_evidence: [...new Set(routing.deterministic_family_evidence.map(e => e.section_family))],
        closure_json_bytes: Buffer.byteLength(JSON.stringify(closure)),
        closure_contains_karuna_extension: spans.some(contains),
        closure_contains_control_extension_anchor: spans.some(s => s.exact_text.includes(regulatoryAnchor)),
        closure_roles_with_karuna_extension: [...new Set(spans.filter(contains).map(s => s.kind))],
      });
    }
    if (probes.includes(item.target)) {
      const ref = item.target === 'karuna-therapeutics' ? '8.1(c)' : '8.1(b)';
      const limb = structure.nodes.find(node => node.kind === 'LIMB' && node.reference === ref);
      const closure = sourceClosureForModel(buildSourceClosure({ sourceDocument: source, agreementStructure: structure, nodeId: limb.node_id }));
      const allText = [closure.full_section, ...closure.operative, ...closure.chapeau, ...closure.definitions, ...closure.cross_references].map(s => s.exact_text);
      limbs.push({ key: item.target + '/' + ref, bytes: limb.span.end_byte - limb.span.start_byte,
        closure_json_bytes: Buffer.byteLength(JSON.stringify(closure)),
        contains_karuna_enforcement_sentence: allText.some(text => text.includes(enforcementSentence)),
        contains_control_regulatory_anchor: allText.some(text => text.includes(regulatoryAnchor)) });
    }
    for (const ref of reviewed[item.target]) {
      assert.equal(labels.filter(row => row.key === item.target + '/' + ref).length, 1);
    }
  }
  const karunaHit = hits.find(hit => hit.key === positive);
  assert.equal(karunaHit.quote, enforcementSentence);
  const term = 'End Date';
  const termStart = karunaHit.start_byte + Buffer.byteLength(karunaHit.quote.slice(0, karunaHit.quote.indexOf(term)));
  const overlapCounts = { artificial_citation: term, start_byte: termStart, end_byte: termStart + Buffer.byteLength(term) };
  for (const [scenario, components] of [
    ['without_citation', []],
    ['with_term_only', [{ start_byte: overlapCounts.start_byte, end_byte: overlapCounts.end_byte }]],
  ]) {
    overlapCounts[scenario] = uncitedSectionSentences({
      sectionText: karunaHit.quote, startByte: karunaHit.start_byte, proposals: [{ components }],
    }).length;
  }
  const output = { artificial_overlap_control: overlapCounts, sections_scanned: sectionCount, requests, limbs, candidates: hits, assessed_sections: labels };
  console.log(JSON.stringify(output, null, 2));
}

main(process.argv[2]).catch(error => { console.error(error); process.exitCode = 1; });
