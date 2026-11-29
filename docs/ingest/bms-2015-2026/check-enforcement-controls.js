'use strict';

// Replay independent agreements already captured in the repository. The
// response here reads the pinned fixture bytes and never contacts the SEC.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createSecIntakeAdapter } = require('../../../lib/product/sec-intake');
const { buildAgreementStructure } = require('../../../lib/product/agreement-structure');
const { auditEnforcementExtensions } = require('../../../scripts/product/audit-enforcement-extensions');
const repo = path.resolve(__dirname, '../../..');
const cases = [
  ['concho-representations-r1d-20260809-2xk-final', '9.11'],
  ['topbuild-termination-fee-20260809-2xk-r1-final', '7.6'],
  ['skywater-no-other-reps-fraud-20260809-2xk-final', null],
];

async function main() {
  for (const [directory, expectedReference] of cases) {
    const pin = JSON.parse(fs.readFileSync(path.join(repo, 'evidence/canonical-v2', directory, 'source-reference.json')));
    const raw = fs.readFileSync(path.join(repo, pin.reused_committed_raw_html));
    const fetchImpl = async () => ({
      url: pin.retrieval_url, status: 200, headers: new Headers({ 'content-type': 'text/html' }), arrayBuffer: async () => raw,
    });
    const source = await createSecIntakeAdapter({ fetchImpl, clock: () => pin.admitted_source_capture_inputs.retrieved_at }).intake({ url: pin.retrieval_url });
    assert.equal(source.raw_sha256, pin.raw_bytes_sha256);
    assert.equal(source.canonical_text_sha256, pin.canonical_text_sha256);
    const report = auditEnforcementExtensions(source, buildAgreementStructure(source));
    assert.deepEqual(report.candidates.map(c => c.section_reference), expectedReference ? [expectedReference] : []);
    // The first pass required this word order in the candidate sentence.
    // Its date and extension predicates are the same as the current ones.
    const initialHits = report.candidates.filter(c => /\bspecific(?:ally)? (?:performance|enforce\w*)\b/i.test(c.exact_text));
    assert.equal(initialHits.length, 0);
    console.log(JSON.stringify({ deal: pin.deal, initial_candidate_count: initialHits.length, ...report }));
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
