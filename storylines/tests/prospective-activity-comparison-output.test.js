'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { validate } = require('../scripts/experiments/run-prospective-activity-comparison.cjs');
const request = { cases: [{ case_id: 'a', source_unit_id: 's' }], source_units: [
  { source_unit_id: 's', text: 'Exact source.' }, { source_unit_id: 'other', text: 'Foreign source.' }
] };
function output() {
  return { results: [{ case_id: 'a', source_support: 'UNCERTAIN', classification: 'UNCERTAIN',
    reason: 'Retain uncertainty', citations: [{ source_unit_id: 's', quotation: 'Exact source.' }],
    same_activity_case_ids: [] }] };
}
test('prospective comparison retains uncertainty and requires an exact unique case-source quotation', () => {
  assert.equal(validate(output(), request).results[0].source_support, 'UNCERTAIN');
  for (const mutate of [
    x => { x.results[0].citations[0].quotation = 'invented'; },
    x => { x.results.push(x.results[0]); },
    x => { x.results[0].same_activity_case_ids = ['a']; },
    x => { x.results[0].same_activity_case_ids = ['missing']; },
    x => { x.results[0].citations = [{ source_unit_id: 'other', quotation: 'Foreign source.' }]; },
    x => { x.results[0].source_support = 'VERIFIED'; },
    x => { x.results[0].citations = []; }
  ]) { const bad = output(); mutate(bad); assert.throws(() => validate(bad, request)); }
  const ambiguous = structuredClone(request); ambiguous.source_units[0].text = 'Exact source. Exact source.';
  assert.throws(() => validate(output(), ambiguous), /CITATION_NOT_EXACT_UNIQUE/);
});

const saved = path.resolve(__dirname, '../.extract-runs/recurring-activity-prospective-comparison-20261019');
test('saved prospective comparison retains exact citations and cross-page overlap without rewriting history',
  { skip: !fs.existsSync(path.join(saved, 'checked.json')) }, () => {
    const read = name => JSON.parse(fs.readFileSync(path.join(saved, name)));
    const originalRequest = read('request.json'), checked = read('checked.json'), expected = read('expected.json');
    const validation = validate({ results: checked.results }, originalRequest);
    assert.equal(validation.qualification, false);
    assert.equal(validation.results.length, 7);
    assert.equal(expected.cases.filter(c => c.original_verdict.state === 'UNSUPPORTED').length, 6);
    assert.equal(expected.cases.filter(c => c.original_verdict.state === 'SUPPORTED').length, 1);
    for (const row of validation.results) {
      assert.equal(row.source_support, 'SUPPORTED');
      assert.equal(row.classification, 'SUMMARY_ACTIVITY');
    }
    const paired = validation.results.filter(row => row.same_activity_case_ids.length);
    assert.equal(paired.length, 2);
    assert(paired.every(row => row.same_activity_case_ids.length === 1 &&
      paired.some(other => other.case_id === row.same_activity_case_ids[0] && other.same_activity_case_ids[0] === row.case_id)));
    const gapPieces = [...originalRequest.source_units.filter(u => u.start_byte >= 156376 && u.end_byte <= 156398),
      ...originalRequest.source_separators].sort((a, b) => a.start_byte - b.start_byte);
    assert.equal(gapPieces.map(p => p.text).join(''), '\n35\nTABLE OF CONTENTS\n');
    assert.equal(read('result.json').calls, 1);
    assert.equal(read('result.json').retries, 0);
  });
