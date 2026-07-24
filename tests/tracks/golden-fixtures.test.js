// WP-V5-012 — the four pre-registered step-8 gate fixtures (roadmap VII.3):
//   Metsera  — contested endgame (topping_period + matching chain)
//   Forest City — cohort child-track split; terminate -> standalone -> reopen
//   TopBuild — two pause/resume cycles (step-7 recovered rows)
//   Envestnet — parallel tracks (Bain on sale + divestiture)
//
// Doctrine: expectations FIRST. The expected.json files are hand-written from
// the corpus-mapping report's narrative facts; this suite runs the builder
// over the fixtures' OWN synthetic input actions and requires it to reproduce
// the expected tracks/phases/deal phases/links (self-consistency).
//
// conditional_on_row entries (resumption under-extraction; validity-deadline
// pseudo-events): if a required input row is absent the expectation SKIPS
// with a note instead of false-failing.
'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const { loadPhaseTransitions, planTracks } = require('../../lib/resolve/tracks');
const { planLinks } = require('../../lib/resolve/links');

const table = loadPhaseTransitions();
const GOLD = path.join(__dirname, '..', 'gold', 'phases');
const FIXTURES = ['metsera', 'forest-city', 'topbuild', 'envestnet'];

function loadFixture(name) {
  return JSON.parse(fs.readFileSync(path.join(GOLD, `${name}.expected.json`), 'utf8'));
}

/** conditional_on_row skip rule: skip iff a required row is missing. */
function shouldSkip(entry, inputIds) {
  if (!entry.conditional_on_row) return false;
  const req = entry.requires_rows || [];
  return req.some((id) => !inputIds.has(id));
}

function boundEq(actual, expectedBound, label) {
  if (expectedBound === null) {
    assert.strictEqual(actual.action, null, `${label}: expected open-ended`);
    return;
  }
  assert.strictEqual(actual.lo, expectedBound.lo, `${label}: lo`);
  assert.strictEqual(actual.hi, expectedBound.hi, `${label}: hi`);
  if (expectedBound.action !== undefined) {
    assert.strictEqual(actual.action, expectedBound.action, `${label}: bounding action`);
  }
}

for (const name of FIXTURES) {
  const fx = loadFixture(name);
  const inputIds = new Set(fx.input_actions.map((a) => a.id));
  const trackPlan = planTracks(fx.deal_id, fx.input_actions, table);
  const linkPlan = planLinks(fx.deal_id, fx.input_actions, { retells: fx.input_retells || [] });
  const skipped = [];

  test(`${name}: expected tracks (counterparty, cohort cardinality, parenting)`, () => {
    assert.strictEqual(
      trackPlan.tracks.length,
      fx.expected.tracks.length,
      `track count: got [${trackPlan.tracks.map((t) => t.key).join(', ')}]`
    );
    for (const exp of fx.expected.tracks) {
      const got = trackPlan.tracks.find((t) => t.key === exp.key);
      assert.ok(got, `missing track ${exp.key}`);
      assert.strictEqual(got.counterparty_party_id, exp.counterparty_party_id, `${exp.key}: counterparty`);
      assert.strictEqual(got.is_cohort, exp.is_cohort, `${exp.key}: is_cohort`);
      assert.strictEqual(got.cardinality, exp.cardinality, `${exp.key}: cardinality`);
      assert.strictEqual(got.parent_key, exp.parent_key, `${exp.key}: parent`);
      if (exp.has_children !== undefined) assert.strictEqual(got.has_children, exp.has_children, `${exp.key}: has_children`);
      if (exp.process !== undefined) assert.strictEqual(got.process, exp.process, `${exp.key}: process label`);
      if (exp.label_contains) assert.ok(got.label.includes(exp.label_contains), `${exp.key}: label '${got.label}' should contain '${exp.label_contains}'`);
    }
    if (fx.expected.leaf_track_keys) {
      assert.deepStrictEqual(
        [...trackPlan.leafTrackKeys].sort(),
        [...fx.expected.leaf_track_keys].sort(),
        'leaf tracks (deal-level counts sum over leaves only)'
      );
    }
  });

  test(`${name}: expected phase intervals per track (three-valued boundaries)`, () => {
    for (const [trackKey, expPhases] of Object.entries(fx.expected.track_phases)) {
      const got = trackPlan.trackPhases.filter((p) => p.track_key === trackKey);
      const runnable = expPhases.filter((e) => {
        const skip = shouldSkip(e, inputIds);
        if (skip) skipped.push(`${name}/${trackKey}/${e.phase} (missing ${e.requires_rows.join(',')})`);
        return !skip;
      });
      assert.strictEqual(
        got.length,
        runnable.length,
        `${trackKey}: phase count — got [${got.map((p) => p.phase).join(', ')}]`
      );
      runnable.forEach((e, i) => {
        const g = got[i];
        const label = `${trackKey}[${i}] ${e.phase}`;
        assert.strictEqual(g.phase, e.phase, `${label}: phase`);
        assert.strictEqual(g.round, e.round, `${label}: round`);
        boundEq({ lo: g.start_lo, hi: g.start_hi, action: g.start_action_id }, e.start, `${label} start`);
        boundEq({ lo: g.end_lo, hi: g.end_hi, action: g.end_action_id }, e.end, `${label} end`);
        assert.strictEqual(g.certainty, e.certainty, `${label}: certainty`);
      });
    }
    // date-sanity invariant on everything emitted
    for (const p of trackPlan.trackPhases) {
      if (p.start_lo && p.start_hi) assert.ok(p.start_lo <= p.start_hi, 'start bounds ordered');
      if (p.end_lo && p.end_hi) assert.ok(p.end_lo <= p.end_hi, 'end bounds ordered');
      if (p.start_lo && p.end_hi) assert.ok(p.start_lo <= p.end_hi, 'no inverted interval');
    }
  });

  test(`${name}: expected deal_phases overlay`, () => {
    const runnable = fx.expected.deal_phases.filter((e) => {
      const skip = shouldSkip(e, inputIds);
      if (skip) skipped.push(`${name}/deal/${e.phase} (missing ${e.requires_rows.join(',')})`);
      return !skip;
    });
    assert.strictEqual(
      trackPlan.dealPhases.length,
      runnable.length,
      `deal phase count — got [${trackPlan.dealPhases.map((p) => p.phase).join(', ')}]`
    );
    runnable.forEach((e, i) => {
      const g = trackPlan.dealPhases[i];
      const label = `deal[${i}] ${e.phase}`;
      assert.strictEqual(g.phase, e.phase, `${label}: phase`);
      boundEq({ lo: g.start_lo, hi: g.start_hi, action: e.start.action !== undefined ? g.start_action_id : null }, { ...e.start, action: e.start.action }, `${label} start`);
      if (e.end === null) {
        assert.strictEqual(g.end_action_id, null, `${label}: open-ended`);
      } else {
        assert.strictEqual(g.end_lo, e.end.lo, `${label}: end lo`);
        assert.strictEqual(g.end_hi, e.end.hi, `${label}: end hi`);
      }
      assert.strictEqual(g.certainty, e.certainty, `${label}: certainty`);
    });
  });

  test(`${name}: expected links — exact set (conservative: nothing extra, nothing guessed)`, () => {
    const expected = new Set();
    for (const l of fx.expected.links) {
      if (shouldSkip(l, inputIds)) {
        skipped.push(`${name}/link/${l.type} ${l.from}->${l.to} (missing ${l.requires_rows.join(',')})`);
        continue;
      }
      expected.add(`${l.from}|${l.type}|${l.to}`);
    }
    const got = new Set(linkPlan.links.map((l) => `${l.from_action_id}|${l.link_type}|${l.to_action_id}`));
    for (const e of expected) assert.ok(got.has(e), `missing expected link ${e}`);
    for (const g of got) assert.ok(expected.has(g), `unexpected inferred link ${g} (conservative contract violated)`);
  });

  test(`${name}: part_of links from cohort split`, () => {
    const expected = (fx.expected.part_of_links || []).filter((l) => !shouldSkip(l, inputIds));
    assert.strictEqual(trackPlan.links.length, expected.length);
    for (const e of expected) {
      const g = trackPlan.links.find((l) => l.from_action_id === e.from && l.to_track_key === e.to_track);
      assert.ok(g, `missing part_of ${e.from} -> ${e.to_track}`);
    }
  });

  test(`${name}: conditional_on_row bookkeeping`, (t) => {
    // With the fixtures' own synthetic inputs every required row is present,
    // so nothing should have been skipped; the mechanism exists for the
    // DB-backed run where resumption rows may be missing.
    assert.deepStrictEqual(skipped, []);
    // and prove the skip path works: drop the first conditional row and
    // verify its dependent expectations are excluded, not failed.
    const conditional = []
      .concat(...Object.values(fx.expected.track_phases))
      .concat(fx.expected.deal_phases, fx.expected.links)
      .filter((e) => e.conditional_on_row);
    if (!conditional.length) {
      t.diagnostic(`${name}: no conditional expectations in this fixture`);
      return;
    }
    const dropId = conditional[0].requires_rows[0];
    const reducedIds = new Set([...inputIds].filter((id) => id !== dropId));
    for (const e of conditional) {
      if ((e.requires_rows || []).includes(dropId)) {
        assert.strictEqual(shouldSkip(e, reducedIds), true, 'dependent expectation skips when its row is absent');
      }
    }
  });
}
