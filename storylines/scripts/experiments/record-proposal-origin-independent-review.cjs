'use strict';
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { saveExclusive } = require('./run-metsera-output-pilot.cjs');
const root = path.resolve(__dirname, '../..');
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const observations = {
  'kcs-01': { finding: 'Party A originates the unsolicited written $195 cash offer. Financing remains intended and regulatory timing anticipated. KCS recipients are not made originators.', limitations: [] },
  'kcs-02': { finding: 'KCS requests a revised CPRL offer only if CPRL remains interested. No new price, payment form or buyer proposal is invented.', limitations: ['Prior offer and competing bidder references remain unresolved in the empty-prefix test.'] },
  'qts-01': { finding: 'Blackstone originates the $75 cash proposal, distinct from Berson requesting writing. No further common dividends and no financing contingency remain proposal assumptions. Both 19% premiums are source-reported; the $63.10 comparison and separate $63.58 market price are distinguished.', limitations: ['Mechanical validation refuses the complete sentence containing two 19% percentages. This case is not mechanically usable.', 'Both premium candidates have empty related proposal references.'] },
  'qts-02': { finding: 'The Board conditionally would consider engagement if price, quarterly dividend permission and a go-shop improve. No counterprice, agreed change or new Blackstone offer is invented.', limitations: ['The prior Blackstone proposal remains unresolved.'] },
  'tiffany-01': { finding: 'Parent originates the unsolicited non-binding $120 cash offer, presented by Belloni to Company recipients. October 23 remains a requested response deadline, not acceptance.', limitations: [] },
  'tiffany-02': { finding: 'The initial $131.50 discussion has null position owner, preserved in review_queue. Parent $131 with a possible increased January dividend, Farah declining it, and Parent considering $131.50 acceptance remain distinct.', limitations: ['The $131 bid labels bidder Parent as CURRENT_EVIDENCE without a prior role span. Explicit Belloni role evidence is in delivered source5. Full field audit should verify this provenance; the short bid quotation alone does not name Parent.'] },
  'taleo-01': { finding: 'Oracle originates the oral non-binding preliminary $44 cash offer, subject to diligence, definitive agreement and committee approval. Expeditious intent is not completed approval.', limitations: [] },
  'taleo-02': { finding: 'Oracle $46 cash is distinct from Qatalyst reporting a target-board-guided $48 likelihood of support. No Oracle $48 offer, assured approval or cash form for $48 is added. Future conveyance to the Board remains future.', limitations: ['The preceding meeting, January12 proposal and prior Board guidance remain unresolved.'] }
};
function record() {
  const directory = path.join(root, '.extract-runs/proposal-origin-ordinary-requests-20261019-v2');
  const pins = {};
  const read = file => { const bytes = fs.readFileSync(file); pins[file] = sha(bytes); return JSON.parse(bytes); };
  const expected = read(path.join(root, '.extract-runs/proposal-origin-source-cases-20261019/evaluator-only.json'));
  const results = [];
  for (const [key, observation] of Object.entries(observations)) {
    const here = path.join(directory, key), request = read(path.join(here, 'request.json'));
    const response = read(path.join(here, 'response.json')), sources = read(path.join(here, 'source-review-input.json'));
    assert.deepEqual(request.source_unit, sources.current);
    assert.deepEqual(request.section_context.prior_source_evidence.sources, sources.delivered);
    const expectation = expected.expectations.find(row => row.case_key === key); assert(expectation);
    const failed = fs.existsSync(path.join(here, 'failure.json'));
    const terminal = read(path.join(here, failed ? 'failure.json' : 'result.json'));
    let checked = null;
    if (!failed) checked = read(path.join(here, 'checked.json'));
    if (failed) assert.equal(key, 'qts-01');
    if (failed) assert.match(terminal.error, /REPORTED_PERCENT_AMBIGUOUS/);
    if (key === 'tiffany-02') assert(checked.candidates.some(c => c.concept_id === 'negotiation.event'
      && c.value.position_owner === null && c.value.subject === '$131.50 proposal' && c.disposition === 'review_queue'));
    results.push({ case_key: key, source_unit_id: sources.current.source_unit_id,
      candidate_count: response.output.candidates.length, expected_distinction: expectation.expected_distinction,
      diagnostic_origin_and_modality: 'PASS', mechanical_result: failed ? 'FAIL' : 'PASS',
      mechanical_failure: failed ? terminal.error.trim() : null, ...observation });
  }
  for (const [file, hash] of Object.entries(pins)) assert.equal(sha(fs.readFileSync(file)), hash);
  const destination = path.join(root, '.extract-runs/proposal-origin-eight-case-independent-review-20261019.json');
  saveExclusive(destination, { schema: 'proposal-origin-independent-evaluation/1', reviewer_kind: 'INDEPENDENT_AGENT_SOURCE_REVIEW',
    scope: 'Eight targeted passages, supplied earlier role context and evaluator-only authorship/modality criteria. Not a complete candidate field audit or whole-deal accuracy assessment.',
    input_hashes: pins, cases: results, diagnostic_passes: 8, mechanical_passes: 7, mechanical_failures: 1,
    new_model_calls: 0, output_changes: false, selected_records: 0, human_acceptance: false, publication: false });
  return { destination, sha256: sha(fs.readFileSync(destination)), diagnostic_passes: 8, mechanical_passes: 7, mechanical_failures: 1 };
}
if (require.main === module) console.log(record());
module.exports = { record };
