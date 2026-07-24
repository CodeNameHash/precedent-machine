// WP-V5-012 — transition-table completeness + validity. The step-8 input is
// the action-type -> phase-transition seed (db/seeds/vocab/phase-transitions.json),
// committed for owner review: every one of the 84 signed action types (78
// through v1.2 + 6 added by taxonomy v1.4)
// must have an EXPLICIT base entry (even if 'none'), and every entry must
// reference only the II.4 phase sets.
'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const {
  loadPhaseTransitions,
  transitionFor,
  TRACK_PHASES,
  DEAL_PHASES,
} = require('../../lib/resolve/tracks');

const ROOT = path.join(__dirname, '..', '..');
const actionTypesDoc = JSON.parse(
  fs.readFileSync(path.join(ROOT, 'db', 'seeds', 'vocab', 'phase-transitions.json'), 'utf8')
) && JSON.parse(fs.readFileSync(path.join(ROOT, 'db', 'seeds', 'vocab', 'action_types.json'), 'utf8'));

const table = loadPhaseTransitions();

test('the signed vocabulary has 84 keys (precondition)', () => {
  assert.strictEqual(actionTypesDoc.action_types.length, 84,
    '78 signed through v1.2 + 6 added by taxonomy v1.4');
});

test('every one of the 84 action types has an explicit base entry', () => {
  const missing = [];
  for (const t of actionTypesDoc.action_types) {
    const slot = table.byType.get(t.key);
    if (!slot || !slot.base) missing.push(t.key);
  }
  assert.deepStrictEqual(missing, [], `types without a base transition entry: ${missing.join(', ')}`);
});

test('no transition entry references an unknown action type', () => {
  const known = new Set(actionTypesDoc.action_types.map((t) => t.key));
  for (const type of table.byType.keys()) {
    assert.ok(known.has(type), `transition entry for unknown action type '${type}'`);
  }
});

test('every entry is structurally valid (effect, phase, deal_effect)', () => {
  for (const e of table.doc.entries) {
    assert.ok(['open', 'close', 'none'].includes(e.effect), `${e.action_type}: effect`);
    if (e.effect === 'open') {
      assert.ok(TRACK_PHASES.has(e.phase), `${e.action_type}: phase '${e.phase}' not in II.4 set`);
    } else {
      assert.strictEqual(e.phase, undefined, `${e.action_type}: phase only allowed on 'open'`);
    }
    if (e.deal_effect) {
      // deal_effect values map onto the II.4 deal phase set (plus the two
      // resolution hooks that close/re-enter signed).
      const mapped = {
        announced_process: 'announced_process',
        concluded_standalone: 'concluded_standalone',
        signed: 'signed',
        contested_post_signing: 'contested_post_signing',
        contested_resolves_to_signed: 'signed',
        signed_ends: 'signed',
      }[e.deal_effect];
      assert.ok(mapped && DEAL_PHASES.has(mapped), `${e.action_type}: deal_effect '${e.deal_effect}'`);
    }
  }
});

test('phase/deal-phase declared sets match the migration check lists', () => {
  assert.deepStrictEqual(new Set(table.doc.phase_set), TRACK_PHASES);
  assert.deepStrictEqual(new Set(table.doc.deal_phase_set), DEAL_PHASES);
});

test('summary counts: 16 open / 2 close / 66 none base entries; 5 qualified', () => {
  const bases = table.doc.entries.filter((e) => e.qualifiers == null);
  const qualified = table.doc.entries.filter((e) => e.qualifiers != null);
  assert.strictEqual(bases.length, 84, '78 through v1.2 + 6 added by taxonomy v1.4');
  const byEffect = { open: 0, close: 0, none: 0 };
  for (const e of bases) byEffect[e.effect] += 1;
  // all six v1.4 types are conservative 'none' bases — see their rationales.
  assert.deepStrictEqual(byEffect, { open: 16, close: 2, none: 66 });
  assert.strictEqual(qualified.length, 5);
});

test('the roadmap-named transitions are wired', () => {
  // document_executed[agreement_type=merger_agreement] -> signed (VII.3 step 8)
  const sign = transitionFor(
    { action_type: 'document_executed', agreement_type: 'merger_agreement', attrs: {} },
    table
  );
  assert.strictEqual(sign.effect, 'open');
  assert.strictEqual(sign.phase, 'signed');
  assert.strictEqual(sign.deal_effect, 'signed');
  // base document_executed stays inert (disclosure letters, settlements…)
  const base = transitionFor(
    { action_type: 'document_executed', agreement_type: 'settlement', attrs: {} },
    table
  );
  assert.strictEqual(base.effect, 'none');
  // ioi_submitted[context=topping] -> topping_period + contested overlay
  const top = transitionFor({ action_type: 'ioi_submitted', attrs: { context: 'topping' } }, table);
  assert.strictEqual(top.phase, 'topping_period');
  assert.strictEqual(top.deal_effect, 'contested_post_signing');
  // plain ioi -> bidding
  const ioi = transitionFor({ action_type: 'ioi_submitted', attrs: { revision: 'revised' } }, table);
  assert.strictEqual(ioi.phase, 'bidding');
  // merger_agreement_amended -> amended
  const amend = transitionFor({ action_type: 'merger_agreement_amended', attrs: {} }, table);
  assert.strictEqual(amend.phase, 'amended');
  // F10 set
  assert.strictEqual(transitionFor({ action_type: 'discussions_paused', attrs: {} }, table).phase, 'dormant');
  assert.strictEqual(transitionFor({ action_type: 'discussions_terminated', attrs: {} }, table).phase, 'terminated');
  assert.strictEqual(transitionFor({ action_type: 'party_withdrew_from_process', attrs: {} }, table).phase, 'withdrawn');
  assert.strictEqual(transitionFor({ action_type: 'discussions_resumed', attrs: {} }, table).phase, 'contacted');
  // full-process termination carries the deal conclusion
  const full = transitionFor({ action_type: 'discussions_terminated', attrs: { scope: 'process' } }, table);
  assert.strictEqual(full.deal_effect, 'concluded_standalone');
  // F4 bounds exclusive
  assert.strictEqual(transitionFor({ action_type: 'exclusivity_granted', attrs: {} }, table).phase, 'exclusive');
  assert.strictEqual(transitionFor({ action_type: 'exclusivity_terminated', attrs: {} }, table).effect, 'close');
});

test('every open/close (nontrivial) entry carries a rationale for owner review', () => {
  for (const e of table.doc.entries) {
    if (e.effect !== 'none' || e.deal_effect || e.qualifiers) {
      assert.ok(
        e.rationale && e.rationale.length > 10,
        `${e.action_type}${e.qualifiers ? JSON.stringify(e.qualifiers) : ''}: nontrivial entry without rationale`
      );
    }
  }
});
