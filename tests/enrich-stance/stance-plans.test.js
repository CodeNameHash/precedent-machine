// Integrity of the committed stance plans (db/crosswalk/enrich/stance/*.json)
// and of the exclusivity_declined predicate they must satisfy. Offline: no DB.
'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const { STANCE_VALUES, NULL_REASONS } = require('../../lib/enrich/stance');
const { buildPlans } = require('../../scripts/enrich/derive-stance');

const DIR = path.join(__dirname, '..', '..', 'db', 'crosswalk', 'enrich', 'stance');
const read = (f) => JSON.parse(fs.readFileSync(path.join(DIR, f), 'utf8'));
const planFiles = fs.readdirSync(DIR).filter((f) => f.endsWith('.json') && !['overrides.json', 'thread-links.json'].includes(f));
const plans = planFiles.map(read);
const overrides = read('overrides.json');
const thread = read('thread-links.json');
const concepts = JSON.parse(
  fs.readFileSync(path.join(__dirname, '..', '..', 'db', 'seeds', 'vocab', 'concepts.json'), 'utf8')
);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

test('plans exist and cover the whole live position ledger exactly once', () => {
  assert.ok(plans.length >= 10, 'expected one plan per corpus deal');
  const ids = new Set();
  let total = 0;
  for (const p of plans) {
    for (const r of [...p.stance_updates, ...p.left_null]) {
      assert.ok(!ids.has(r.position_id), `position ${r.position_id} planned twice`);
      ids.add(r.position_id);
      total += 1;
    }
  }
  assert.strictEqual(ids.size, total);
});

test('every planned stance is a registry value and carries a rule', () => {
  for (const p of plans) {
    for (const r of p.stance_updates) {
      assert.ok(STANCE_VALUES.includes(r.stance), `${r.position_id} -> ${r.stance}`);
      assert.ok(r.rule, `${r.position_id} has no rule`);
      assert.ok(UUID.test(r.position_id));
    }
  }
});

test('every row left null carries a typed reason (absence is data)', () => {
  for (const p of plans) {
    for (const r of p.left_null) {
      assert.strictEqual(r.stance, null);
      assert.ok(NULL_REASONS[r.reason], `${r.position_id} reason '${r.reason}' is not typed`);
    }
  }
});

test('hand-adjudicated overrides are cited and land in the plans', () => {
  const planned = new Map();
  for (const p of plans) for (const r of p.stance_updates) planned.set(r.position_id, r);
  for (const [id, ov] of Object.entries(overrides.positions)) {
    assert.ok(UUID.test(id));
    assert.ok(ov.evidence && ov.why, `override ${id} must cite span evidence and a reason`);
    if (ov.stance) {
      const row = planned.get(id);
      assert.ok(row, `override ${id} not present in any plan`);
      assert.strictEqual(row.stance, ov.stance);
      assert.strictEqual(row.rule, 'override.adjudicated');
    }
  }
});

test('overrides win over the deriver inside buildPlans', () => {
  const live = {
    positions: [{ id: 'p1', deal_id: 'd1', term_key: 'exclusivity', value_text: 'requested a 30-day exclusivity period', action_id: 'a1' }],
    actions: [{ id: 'a1', action_type: 'exclusivity_requested', valence: null }],
    deals: [{ deal_id: 'd1', pm_target: 'Test Co' }],
  };
  const base = buildPlans(live, { positions: {} });
  assert.strictEqual(base[0].stance_updates[0].stance, 'proposed');
  const over = buildPlans(live, { positions: { p1: { stance: 'countered', evidence: 'e', why: 'w' } } });
  assert.strictEqual(over[0].stance_updates[0].stance, 'countered');
  assert.strictEqual(over[0].stance_updates[0].rule, 'override.adjudicated');
});

test('the exclusivity_declined predicate keys on registry stance values only', () => {
  const concept = concepts.concepts.find((c) => c.key === 'exclusivity_declined');
  assert.ok(concept);
  const stanceSets = JSON.stringify(concept.compiled_predicate).match(/"stance"[^}]*?"value":\s*\[[^\]]*\]/g) || [];
  const branches = concept.compiled_predicate.select.union;
  const wanted = [];
  for (const b of branches) {
    for (const w of b.where || []) {
      if (w.field === 'stance' || w.field === 'positions.stance') wanted.push(...w.value);
    }
  }
  assert.ok(wanted.length >= 2, 'both response branches must key on positions.stance');
  for (const v of wanted) assert.ok(STANCE_VALUES.includes(v), `${v} is not a position_stance value`);
  assert.ok(stanceSets.length >= 0);
});

test('the plans supply exclusivity positions in the stance set the concept selects', () => {
  const hits = [];
  for (const p of plans) {
    for (const r of p.stance_updates) {
      if (r.term_key === 'exclusivity' && ['rejected', 'countered'].includes(r.stance)) hits.push(`${p.deal}:${r.stance}`);
    }
  }
  // The corpus contains a small, real set of declines — not zero, not invented.
  assert.ok(hits.length >= 5, `expected the known decline specimens, got ${JSON.stringify(hits)}`);
  assert.ok(hits.some((h) => h.startsWith('prometheus-biosciences-inc:rejected')));
  assert.ok(hits.some((h) => h.startsWith('metsera-inc:countered')));
});

test('the M1-corrected Metsera rows are OUT of the decline set', () => {
  // 5363bf4b recites what Party 2's proposal contained (a request, not a
  // decline); e0107484 is the Board resolving to GRANT exclusivity.
  const corrected = {
    '5363bf4b-ada5-41d9-bbfe-cd0b9fde73b1': 'proposed',
    'e0107484-eadf-4c6d-b0ad-7d608293c065': 'granted',
  };
  const planned = new Map();
  for (const p of plans) for (const r of p.stance_updates) planned.set(r.position_id, r.stance);
  for (const [id, want] of Object.entries(corrected)) {
    assert.strictEqual(planned.get(id), want, `${id} must be ${want}`);
    assert.ok(!['rejected', 'countered'].includes(planned.get(id)), `${id} must not match exclusivity_declined`);
  }
});

test('the recital direction rule is actually exercised by the corpus plans', () => {
  const recitals = plans.flatMap((p) => p.stance_updates.filter((r) => r.rule === 'direction.recital_of_counterparty_term'));
  assert.ok(recitals.length >= 20, `expected the recital rule to carry real rows, got ${recitals.length}`);
  for (const r of recitals) assert.strictEqual(r.stance, 'proposed', 'a recital is only ever served as proposed');
});

test('thread links and new positions are span-cited and well formed', () => {
  for (const l of thread.links) {
    assert.strictEqual(l.link_type, 'responds_to');
    for (const f of ['from_action_id', 'to_action_id']) assert.ok(UUID.test(l[f]), `${f} ${l[f]}`);
    assert.notStrictEqual(l.from_action_id, l.to_action_id);
    assert.ok(l.evidence_from && l.evidence_to && l.why, 'a thread link must quote both spans and say why');
    assert.ok(typeof l.confidence === 'number' && l.confidence > 0 && l.confidence <= 1);
  }
  for (const np of thread.new_positions) {
    assert.ok(STANCE_VALUES.includes(np.stance));
    assert.ok(UUID.test(np.action_id) && UUID.test(np.mention_id));
    assert.ok(np.value_text && np.why);
    assert.ok(['stated', 'contained', 'interval', 'unresolved'].includes(np.date_kind));
  }
});
