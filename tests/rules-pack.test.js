// WP4: seed rule pack — every rule loads, validates, and passes its own
// positive and negative fixtures (verbatim spans from real filings, per
// docs/spec/wp/APPENDIX-fixtures.md and the live seed corpus). Deterministic:
// no DB, no LLM.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { loadRulePack } = require('../lib/rules/loader');
const { evaluateRule } = require('../lib/rules/evaluate');

const FIXTURE_DIR = path.join(__dirname, 'fixtures', 'rules');
const fixtureCache = new Map();

function loadFixture(id) {
  if (!fixtureCache.has(id)) {
    const file = path.join(FIXTURE_DIR, `${id}.json`);
    assert.ok(fs.existsSync(file), `missing fixture file: ${id}.json`);
    fixtureCache.set(id, JSON.parse(fs.readFileSync(file, 'utf8')));
  }
  return fixtureCache.get(id);
}

const rules = loadRulePack();

test('rule pack loads all 24 rules (23 WP4 seed + competing_bid from WP7)', () => {
  assert.equal(rules.length, 24);
  const expected = [
    'competing_bid',
    'exclusivity_ultimatum',
    'walk_and_return',
    'price_ratchet_by_target',
    'failed_market_check',
    'advisor_swap_mid_process',
    'dual_advisor_engagement',
    'financial_advisor_conflict_disclosed_but_not_cleared',
    'advisor_disclosure_letter_only',
    'legal_counsel_dual_role',
    'director_conflict_undisclosed_until_late',
    'regular_counsel_did_the_deal',
    'family_member_at_bidder',
    'two_tier_termination_fee',
    'reverse_termination_fee_present',
    'cvr_present',
    'go_shop_included',
    'management_rollover_disclosed',
    'contingent_payout_concentrated_at_target_leadership',
    'activist_opposition_present',
    'litigation_related_to_merger_filed',
    'stock_for_stock_via_s4',
    'majority_consent_via_defm14c',
    'tender_offer_via_sc14d9',
  ];
  assert.deepEqual(rules.map((r) => r.name).sort(), [...expected].sort());
});

test('every rule has at least one positive and one negative fixture (MVP gate 2)', () => {
  for (const rule of rules) {
    assert.ok(rule.tests.positive.length >= 1, `${rule.name}: positive fixture missing`);
    assert.ok(rule.tests.negative.length >= 1, `${rule.name}: negative fixture missing`);
    for (const t of [...rule.tests.positive, ...rule.tests.negative]) loadFixture(t.fixture);
  }
});

for (const rule of loadRulePack()) {
  test(`rule ${rule.name} v${rule.version}: fixtures`, () => {
    for (const t of rule.tests.positive) {
      const verdict = evaluateRule(rule, loadFixture(t.fixture));
      assert.equal(verdict.fired, true, `${rule.name} should fire on ${t.fixture}`);
      assert.ok(verdict.citations.length >= 1, `${rule.name} on ${t.fixture}: storyline must cite events`);
      assert.ok(typeof verdict.headline === 'string' && verdict.headline.length > 0, 'headline required');
      if (t.expected_severity_min !== undefined) {
        assert.ok(
          verdict.severity >= t.expected_severity_min,
          `${rule.name} on ${t.fixture}: severity ${verdict.severity} < ${t.expected_severity_min}`
        );
      }
    }
    for (const t of rule.tests.negative) {
      const verdict = evaluateRule(rule, loadFixture(t.fixture));
      assert.equal(verdict.fired, false, `${rule.name} must NOT fire on ${t.fixture}${t.note ? ` (${t.note})` : ''}`);
    }
  });
}

test('rule pack has no firm names in engine code (rules and fixtures are data)', () => {
  // Engine source must stay generic: spot-check that lib/rules/*.js contains
  // no advisor/law-firm names that appear in the fixtures.
  const engineDir = path.join(__dirname, '..', 'lib', 'rules');
  const engineSrc = fs
    .readdirSync(engineDir)
    .filter((f) => f.endsWith('.js'))
    .map((f) => fs.readFileSync(path.join(engineDir, f), 'utf8'))
    .join('\n');
  for (const name of ['Goldman', 'Centerview', 'Lazard', 'Morgan Stanley', 'Paul, Weiss', 'Foley', 'Jefferies']) {
    assert.ok(!engineSrc.includes(name), `engine code must not embed firm name "${name}"`);
  }
});
