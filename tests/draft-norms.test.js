// Validates the CHECKED-IN norms/background_norms.yaml (same posture as
// rules-pack.test.js): the derived corpus norms must stay well-formed enough
// for the gap report to cite them.
const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const { loadNorms, selectCohort, SECTION_ORDER } = require('../lib/draft/norms');
const { EVENT_TYPES } = require('../lib/extract/constants');

const NORMS = loadNorms(path.join(__dirname, '..', 'norms', 'background_norms.yaml'));
const TYPE_SET = new Set(EVENT_TYPES);

test('norms file has an all_deals cohort with valid event types and exemplar citations', () => {
  const all = NORMS.cohorts.all_deals;
  assert.ok(all && all.n >= 10, 'expected the 12-deal seed corpus');
  assert.ok(all.typical_events_present.length >= 15);
  for (const e of all.typical_events_present) {
    assert.ok(TYPE_SET.has(e.event_type), `unknown event_type ${e.event_type}`);
    assert.ok(e.presence_rate >= 0 && e.presence_rate <= 1);
    assert.strictEqual(e.deals_total, all.n);
    if (e.example) {
      assert.ok(e.example.filing_version_id, 'exemplar must carry filing_version_id');
      assert.ok(Number.isInteger(e.example.char_start) && e.example.char_end > e.example.char_start);
      assert.ok(e.example.verbatim && e.example.verbatim.length >= 20);
    }
  }
  // Gate-8 relevant norms must be present and citable.
  const byType = new Map(all.typical_events_present.map((e) => [e.event_type, e]));
  for (const et of ['nda_signed', 'management_projections_delivered', 'financial_advisor_conflict_cleared']) {
    assert.ok(byType.has(et), `norm for ${et} missing`);
  }
  assert.ok(byType.get('nda_signed').presence_rate >= 0.5);
  assert.deepStrictEqual(all.typical_sections_in_order, SECTION_ORDER);
});

test('sequence motifs come from WP5 mining output', () => {
  assert.ok(Array.isArray(NORMS.sequence_motifs) && NORMS.sequence_motifs.length >= 1);
  for (const m of NORMS.sequence_motifs) {
    assert.ok(Array.isArray(m.pattern) && m.pattern.length >= 2);
    for (const et of m.pattern) assert.ok(TYPE_SET.has(et));
  }
});

test('selectCohort falls back to all_deals for thin strata but reports the attempt', () => {
  const { key, attempted } = selectCohort(NORMS, { industry: 'Biopharma' });
  assert.strictEqual(key, 'all_deals', 'sector strata in a 12-deal corpus are insufficient');
  assert.deepStrictEqual(attempted, ['sector:Biopharma']);
  const none = selectCohort(NORMS, {});
  assert.strictEqual(none.key, 'all_deals');
});
