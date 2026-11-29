#!/usr/bin/env node
'use strict';

// Read one staged SOURCE_DOCUMENT/V1 JSON capture (optionally .gz) or an exact
// SEC exhibit URL. A second local argument can supply the stored structure.
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const { gunzipSync } = require('node:zlib');
const { createSecIntakeAdapter } = require('../../lib/product/sec-intake');
const { buildAgreementStructure, validateAgreementStructure } = require('../../lib/product/agreement-structure');
const { substantiveSections } = require('../../lib/product/source-context');
const { sentenceByteSpans } = require('../../lib/product/uncited-sentences');

function readJson(file) {
  const bytes = fs.readFileSync(file);
  return JSON.parse(file.endsWith('.gz') ? gunzipSync(bytes) : bytes);
}

const DATE = /\b(?:end|outside|termination) date\b/i;
const EXTENSION = /\b(?:extend(?:ed|ing|s)?|extension|tolled|tolling)\b/i;
const ENFORCEMENT = /\b(?:specific(?:ally)? (?:performance|enforce\w*)|enforce\w* specifically)\b/i;

function enforcementBasis(sentence, reference) {
  if (!DATE.test(sentence) || !EXTENSION.test(sentence)) return null;
  if (ENFORCEMENT.test(sentence)) return 'DIRECT_ENFORCEMENT_WORDS';
  // Only follow a pointer to remedies in this same numbered section. The
  // caller has already checked that the section provides enforcement words.
  const selfReference = /\bremedies (?:provided for|set forth) in this section\s*[\u200e\u200f]?(\d+(?:\.\d+)+)\b/i.exec(sentence);
  return selfReference?.[1] === reference && /\b(?:action|proceeding|suit)\b/i.test(sentence)
    ? 'REMEDIES_IN_SAME_SECTION' : null;
}

function auditEnforcementExtensions(source, structure) {
  assert.equal(source.schema_version, 'SOURCE_DOCUMENT/V1');
  const bytes = Buffer.from(source.canonical_text);
  const hash = createHash('sha256').update(bytes).digest('hex');
  assert.equal(hash, source.canonical_text_sha256);
  assert.equal(structure.agreement_id, source.source_document_id, 'The structure belongs to a different source document');
  validateAgreementStructure(structure, source.canonical_text);
  const sections = substantiveSections(structure);
  const candidates = [];
  for (const node of sections) {
    const text = bytes.subarray(node.span.start_byte, node.span.end_byte).toString('utf8');
    if (!DATE.test(text) || !EXTENSION.test(text) || !ENFORCEMENT.test(text)) continue;
    for (const span of sentenceByteSpans(text, node.span.start_byte)) {
      const basis = enforcementBasis(span.text, node.reference);
      if (!basis) continue;
      assert.equal(bytes.subarray(span.start, span.end).toString('utf8'), span.text);
      candidates.push({
        status: 'REVIEW_CANDIDATE', basis,
        section_reference: node.reference, structure_node_id: node.node_id,
        start_byte: span.start, end_byte: span.end, exact_text: span.text,
      });
    }
  }
  return {
    source_url: source.retrieval_url, source_document_id: source.source_document_id,
    canonical_sha256: hash, coordinate_system: structure.coordinate_system,
    sections_scanned: sections.length, candidate_count: candidates.length,
    coverage_status: 'LEGAL_COVERAGE_UNASSESSED', candidates,
  };
}

async function main(args) {
  const [input, storedStructure] = args;
  if (!input || args.length > 2) throw new Error('Usage: audit-enforcement-extensions.js <source.json[.gz] or SEC exhibit URL> [structure.json[.gz]]');
  const source = /^https:\/\//.test(input) ? await createSecIntakeAdapter().intake({ url: input }) : readJson(input);
  const structure = storedStructure ? readJson(storedStructure) : buildAgreementStructure(source);
  console.log(JSON.stringify(auditEnforcementExtensions(source, structure), null, 2));
}

if (require.main === module) main(process.argv.slice(2)).catch(error => { console.error(error); process.exitCode = 1; });
module.exports = { auditEnforcementExtensions };
