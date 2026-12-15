'use strict';
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { saveExclusive } = require('./run-metsera-output-pilot.cjs');
const directory = path.resolve(__dirname, '../../.extract-runs/qts-profile210-role-source-audit-20261019');
const read = name => JSON.parse(fs.readFileSync(path.join(directory, name)));
const hash = name => createHash('sha256').update(fs.readFileSync(path.join(directory, name))).digest('hex');
const request = read('request.json'), response = read('response.json'), checked = read('checked.json');
const frozen = read('execution-frozen.json');
const rebuilt = require(path.join(frozen.runtime, 'lib/storylines/phase1c-candidate-source-audit')).validateCandidateSourceAuditOutput({ batch: request, output: response.output });
assert.deepEqual(rebuilt, checked);
assert.equal(checked.findings.length, 6);
const candidates = read('snapshot.json').candidates;
const rows = checked.findings.map(finding => {
  const candidate = candidates.find(row => row.candidate_id === finding.candidate_id);
  assert(candidate); assert.equal(finding.evidence_state, 'SUPPORTED');
  assert.deepEqual(finding.validation_errors, []); assert.deepEqual(finding.concept_fit_validation_errors, []);
  assert.equal(finding.concept_fit.state, candidate.concept_id === 'market.closing_price' ? 'UNCERTAIN' : 'SUPPORTED');
  return { candidate_id: candidate.candidate_id, concept_id: candidate.concept_id,
    evidence_state: finding.evidence_state, concept_fit: finding.concept_fit.state,
    support_origins: [...new Set(finding.field_support.map(row => row.origin))] };
});
const current = request.source_units.find(unit => unit.text.startsWith('On May 7, 2021, Mr. Berson called'));
assert(current);
for (const finding of response.output.findings) {
  for (const support of finding.field_support) for (const citation of support.citations) {
    assert.equal(citation.source_unit_id, current.source_unit_id);
    assert(current.text.includes(citation.quotation));
  }
}
const calculations = candidates.filter(row => row.concept_id === 'process.consideration_calculation');
assert.equal(calculations.length, 2);
for (const candidate of calculations) assert.deepEqual(candidate.value.related_event_references, []);
saveExclusive(path.join(directory, 'source-review.json'), {
  schema: 'independent-diagnostic-audit-source-review/1',
  input_hashes: Object.fromEntries(['request.json', 'response.json', 'checked.json', 'snapshot.json', 'prepared.json'].map(name => [name, hash(name)])),
  findings: rows,
  source_review: 'All seven complete request passages and all six original values were read. Both reported 19% premiums preserve their distinct comparison, base price and disclosed qualifiers. No formula, VWAP amount or arithmetic validation is inferred. The bid remains expressly attributed to Blackstone. Distribution timing remains relative, not an invented precise date.',
  attribution_review: 'All returned field citations are within the current passage. SAME_UNIT_CONTEXT on the distribution contact is compatible with full-current-passage extraction support. No earlier-unit attribution mismatch was found.',
  retained_issues: ['Both calculation records retain empty proposal references despite the same-response bid. This is a completeness issue, not repaired by the source audit.', 'market.closing_price remains open-world with UNCERTAIN concept fit.'],
  provider_calls: 1, retries: 0, selected_records: 0, acceptance: false, publication: false
});
console.log(JSON.stringify({ directory, findings: rows, review_sha256: hash('source-review.json') }));
