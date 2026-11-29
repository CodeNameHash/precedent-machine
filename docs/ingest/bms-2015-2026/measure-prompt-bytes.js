'use strict';

// Offline audit. Run with the directory containing the intake's per-deal
// source.json.gz and structure.json.gz files. Output contains metrics only.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { gunzipSync } = require('node:zlib');
const { buildAgreementSectionDraft, LONG_SECTION_SPLIT } = require('../../../lib/product/agreement-draft');
const { createClaudeCliProductModel } = require('../../../lib/product/claude-cli-model');
const { ABLATION_VARIANTS, profileForProvider } = require('../../../lib/product/cost-ablation');
const { REQUEST_PROFILES, CLAUDE_CLI_PROVIDER_ID, CLAUDE_CLI_SONNET_MODEL_CONFIG } = require('../../../lib/product/product-model-config');
const legalSchema = require('../../../contracts/product/legal-schema.v2.json');
const tableShapes = require('../../../contracts/product/table-shapes.v3.json');

const samples = [
  ['mirati-therapeutics', '1.5', 'CONSIDERATION', ['Dissenting Shares', '$58.00', 'Section 1.7', '$12.00']],
  ['rayzebio', '8.2', 'TERMINATION', ['Willful Breach', 'Section 8.3', '$104,000,000', '$141,000,000', 'nine (9) months']],
  ['karuna-therapeutics', '7.1', 'CLOSING_CONDITIONS', ['Company Requisite Vote', 'Section 6.4', 'reasonable best efforts', 'June 23, 2025', '$600,000,000']],
];

const profiles = {
  default: REQUEST_PROFILES.DEFAULT_CLI,
  trimmed: ABLATION_VARIANTS.trimmed.profile,
  direct_definitions: profileForProvider(ABLATION_VARIANTS.direct_definitions.profile, CLAUDE_CLI_PROVIDER_ID),
};

// Dry encoding of repeated text. Preserve every span's ID, role and range,
// then reconstruct and compare the entire request. This does not test whether
// a model can follow these pointers or produce the same extraction.
function sizeWithDuplicateTextReferences(message, system) {
  const packed = structuredClone(message);
  const location = new Map();
  const strings = new Map();
  const spans = [];
  for (const [role, value] of Object.entries(packed.source_closure)) {
    for (const [index, span] of (Array.isArray(value) ? value : [value]).entries()) {
      if (typeof span?.exact_text !== 'string' || !span.exact_text) continue;
      if (location.has(span.exact_text)) {
        span.same_text_as = location.get(span.exact_text);
        delete span.exact_text;
        spans.push(span);
      } else {
        const key = role + '/' + index;
        location.set(span.exact_text, key);
        strings.set(key, span.exact_text);
      }
    }
  }
  const bytes = Buffer.byteLength(system) + Buffer.byteLength(JSON.stringify(packed));
  for (const span of spans) {
    span.exact_text = strings.get(span.same_text_as);
    delete span.same_text_as;
  }
  assert.deepEqual(packed, message);
  return { bytes, duplicate_spans: spans.length };
}

// These fixed answers make each profile assemble the same routed family.
// Stop the real adapter at the extraction transport boundary before any answer
// or legal fact is generated. No credentials, client initialization or writes.
function offlineTransport(family, checks, measurement, stop) {
  return { messages: { async create(request) {
    const content = request.messages[0].content;
    const message = JSON.parse(content);
    measurement.bytes[message.call_kind] = Buffer.byteLength(content) + Buffer.byteLength(request.system);
    if (message.call_kind === 'EXTRACTION') {
      const closure = message.source_closure;
      assert.ok(!closure.extraction_part, 'sample must fit one extraction request');
      measurement.literal_present = Object.fromEntries(checks.map(text => [text, JSON.stringify(closure).includes(text)]));
      measurement.full_references = closure.cross_references.filter(span => span.exact_text).length;
      measurement.all_references = closure.cross_references.length;
      measurement.duplicate_text_experiment = sizeWithDuplicateTextReferences(message, request.system);
      throw stop;
    }
    assert.ok(['ROUTING', 'RESIDUAL'].includes(message.call_kind));
    const response = message.call_kind === 'ROUTING' ? {
      families: [family], disposition: 'FAMILY_ASSIGNED', rationale: 'Fixed routing for size measurement',
      deterministic_disagreements: message.deterministic_family_evidence.filter(item => item.section_family !== family)
        .map(item => ({ family_key: item.section_family, reason: 'Fixed routing for size measurement' })),
    } : { paragraphs: message.paragraphs.map(paragraph => ({
      source_span_id: paragraph.source_span_id, disposition: 'KNOWN_FAMILY', family_keys: [family], rationale: 'Measurement only',
    })) };
    return { claude_completion: {status:'COMPLETE', subtype:'success'}, usage: {input_tokens:0, output_tokens:0},
      content: [{type:'text', text:JSON.stringify(response)}] };
  } } };
}

async function main(directory) {
  if (!directory) throw Error('Usage: node measure-prompt-bytes.js <prepared-deal-directory>');
  const results = [];
  for (const [deal, section, family, checks] of samples) {
    const read = name => JSON.parse(gunzipSync(fs.readFileSync(path.join(directory, deal, name + '.json.gz'))));
    const sourceDocument = read('source'), agreementStructure = read('structure');
    const node = agreementStructure.nodes.find(item => item.kind === 'SECTION' && item.reference === section);
    assert.ok(node, 'missing ' + deal + ' section ' + section);
    for (const [variant, requestProfile] of Object.entries(profiles)) {
      const measurement = {deal, section, family, variant, raw_sha256:sourceDocument.raw_sha256, bytes:{}};
      const stop = Error('Measured extraction input');
      const model = createClaudeCliProductModel({ modelConfig: CLAUDE_CLI_SONNET_MODEL_CONFIG,
        client: offlineTransport(family, checks, measurement, stop) });
      await assert.rejects(buildAgreementSectionDraft({
        sourceDocument, agreementStructure, legalSchema, tableShapes, node, model,
        requestProfile, longSectionSplit: LONG_SECTION_SPLIT,
      }), error => error === stop);
      results.push(measurement);
    }
  }
  console.log(JSON.stringify(results, null, 2));
}

main(process.argv[2]).catch(error => { console.error(error); process.exitCode = 1; });
