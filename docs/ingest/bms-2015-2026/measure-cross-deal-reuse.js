'use strict';

const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const { gunzipSync } = require('node:zlib');
const { buildSourceClosure, residualParagraphSpans, substantiveSections } = require('../../../lib/product/source-context');
const filings = require('./source-verification.json');

const digest = value => createHash('sha256').update(value).digest('hex');
const normalize = text => text.normalize('NFC').replace(/\s+/gu, ' ').trim();
const input = process.argv[2];
if (!input) throw new Error('Pass the directory of prepared BMS filings.');

// Count both sides of every match. Even the first copy is included, so the
// result is an upper bound on candidates and cannot represent saved calls.
function measure(rows, key) {
  const targets = new Map();
  for (const row of rows) {
    const hash = digest(key(row));
    if (!targets.has(hash)) targets.set(hash, new Set());
    targets.get(hash).add(row.target);
  }
  let matched = 0;
  let matchedBytes = 0;
  let totalBytes = 0;
  for (const row of rows) {
    const bytes = Buffer.byteLength(row.text);
    totalBytes += bytes;
    if (targets.get(digest(key(row))).size > 1) {
      matched += 1;
      matchedBytes += bytes;
    }
  }
  return { total: rows.length, matched, totalBytes, matchedBytes };
}

const sections = [];
const paragraphs = [];
for (const filing of filings) {
  const read = name => JSON.parse(gunzipSync(readFileSync(path.join(input, filing.target, name + '.json.gz'))));
  const sourceDocument = read('source');
  const agreementStructure = read('structure');
  assert.equal(digest(Buffer.from(sourceDocument.raw_bytes_base64, 'base64')), filing.document_sha256);
  assert.equal(digest(sourceDocument.canonical_text), filing.canonical_sha256);
  for (const node of substantiveSections(agreementStructure)) {
    const closure = buildSourceClosure({ sourceDocument, agreementStructure, nodeId: node.node_id });
    const full = closure.spans.find(span => span.span_id === closure.full_section_span_id);
    // Source IDs and positions vary by agreement. Compare the actual evidence
    // presented for each role, including the local and inherited qualifiers.
    const spanById = new Map(closure.spans.map(span => [span.span_id, span.text_sha256]));
    const roles = [closure.operative_span_ids, closure.chapeau_span_ids, closure.definition_span_ids, closure.cross_reference_span_ids];
    const evidenceKey = JSON.stringify([full.text_sha256, ...roles.map(ids => ids.map(id => spanById.get(id)))]);
    sections.push({ target: filing.target, text: full.exact_text, evidenceKey });
    for (const span of residualParagraphSpans({ sourceDocument, closure })) {
      paragraphs.push({ target: filing.target, text: span.exact_text });
    }
  }
}

const bodyKey = row => normalize(row.text).replace(/^(?:Section\s+)?\d+\.\d+\.?\s+/iu, '');
console.log(JSON.stringify({
  agreements: filings.length,
  sectionsExact: measure(sections, row => row.text),
  sectionsWithIdenticalOrderedEvidenceText: measure(sections, row => row.evidenceKey),
  sectionsIgnoringSpacingAndOpeningNumber: measure(sections, bodyKey),
  paragraphsExact: measure(paragraphs, row => row.text),
  longParagraphsIgnoringSpacing: measure(paragraphs.filter(row => Buffer.byteLength(row.text) >= 120), row => normalize(row.text)),
}, null, 2));
