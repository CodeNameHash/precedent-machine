// WP-V5-014 — deal_summaries: the II.7 typed value envelope, no prose, and
// _basis.inputs that are row ids rather than bare numbers.

'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { planPublish } = require('../../lib/publish');
const { buildDealSummary, considerationBlock, factsBlock, trackDigest } = require('../../lib/publish/summaries');
const { loadStatRegistry } = require('../../lib/resolve/comparability');
const { makeLedger, POSITIONS } = require('./fixtures');

const registry = loadStatRegistry();

/** Walk a payload and collect every object that looks like a typed number. */
function typedNumbers(node, path = '', out = []) {
  if (node === null || typeof node !== 'object') return out;
  if (Array.isArray(node)) {
    node.forEach((v, i) => typedNumbers(v, `${path}[${i}]`, out));
    return out;
  }
  if ('value' in node && 'unit' in node && 'basis_ref' in node) out.push({ path, node });
  for (const [k, v] of Object.entries(node)) typedNumbers(v, `${path}.${k}`, out);
  return out;
}

test('every numeric in the payload travels as {value, unit, basis_ref}', () => {
  const plan = planPublish(makeLedger(), { registry });
  const payload = plan.deal_summaries.find((s) => s.deal_id === 'D-ONE').payload;
  const typed = typedNumbers(payload);
  assert.ok(typed.length > 10, `expected many typed numbers, found ${typed.length}`);
  let numerics = 0;
  for (const t of typed) {
    assert.ok('table' in t.node.basis_ref, `${t.path} names a basis table`);
    // unit === null marks a labelled NON-numeric envelope (a registry key such
    // as deal_facts.sector). Anything carrying a unit must be a real number.
    if (t.node.unit === null) continue;
    numerics += 1;
    if (t.node.value !== null) assert.equal(typeof t.node.value, 'number', `${t.path} is numeric`);
    else assert.ok(t.node.null_reason || t.node.reason, `${t.path} explains its null`);
  }
  assert.ok(numerics > 10, `expected many typed numerics, found ${numerics}`);
});

test('no bare numeric leaks into the headline slots', () => {
  const plan = planPublish(makeLedger(), { registry });
  const p = plan.deal_summaries.find((s) => s.deal_id === 'D-ONE').payload;
  assert.equal(typeof p.counts.actions, 'object');
  assert.equal(typeof p.consideration.headline_per_share, 'object');
  assert.equal(typeof p.header.first_contact_to_signing_days, 'object');
});

test('_basis.inputs are POSITION ROW IDS, never bare numbers (walk-back invariant)', () => {
  const plan = planPublish(makeLedger(), { registry });
  const p = plan.deal_summaries.find((s) => s.deal_id === 'D-ONE').payload;
  const posIds = new Set(POSITIONS.map((x) => x.id));
  const headline = p.consideration.headline_per_share;
  assert.ok(headline.derivation.inputs.length > 0);
  for (const i of headline.derivation.inputs) {
    assert.equal(typeof i, 'string');
    assert.ok(posIds.has(i), `${i} resolves to a position row`);
  }
  for (const c of p.consideration.components) {
    for (const i of c.amount.derivation.inputs) assert.ok(posIds.has(i), `${i} resolves to a position row`);
  }
});

test('a derived duration names its formula AND the action ids it consumed', () => {
  const plan = planPublish(makeLedger(), { registry });
  const p = plan.deal_summaries.find((s) => s.deal_id === 'D-ONE').payload;
  const d = p.header.first_contact_to_signing_days;
  assert.equal(d.unit, 'days');
  assert.ok(d.derivation.formula, 'the derivation is labelled, not implicit (IV.5)');
  assert.ok(Array.isArray(d.derivation.inputs));
});

test('an absent consideration package is DECLARED, not filled', () => {
  const b = considerationBlock(null);
  assert.equal(b.present, false);
  assert.equal(b.absent_reason, 'no_signed_package_projected');
  assert.equal(b.headline_per_share.value, null);
  assert.ok(b.headline_per_share.null_reason);
});

test('no LLM prose: the storyline slot is declared absent with a typed reason (IV.5)', () => {
  const plan = planPublish(makeLedger(), { registry });
  for (const s of plan.deal_summaries) {
    assert.equal(s.payload.storyline.present, false);
    assert.ok(s.payload.storyline.absent_reason);
  }
});

test('deal_facts keep the builder basis they were stored with', () => {
  const b = factsBlock([
    { deal_id: 'D', dim: 'sector', value: 'Tech', basis: { source: 'pm.sector', locked: true } },
    { deal_id: 'D', dim: 'size', value: { value: 5, unit: 'usd_billions' }, basis: { method: 'formula' } },
  ]);
  assert.equal(b.sector.basis.locked, true);
  assert.equal(b.size.value, 5);
  assert.equal(b.size.unit, 'usd_billions');
  assert.equal(b.size.basis_ref.table, 'deal_facts');
});

test('the track digest counts LEAF tracks per II.4 and keeps phase intervals', () => {
  const l = makeLedger();
  const d = trackDigest(l.byDeal.get('D-ONE').tracks, l.phasesByTrack);
  assert.equal(d.tracks.value, 1);
  assert.equal(d.leaf_tracks.value, 1);
  assert.equal(d.rows[0].phases[0].phase, 'bidding');
  assert.ok('lo' in d.rows[0].phases[0].start && 'hi' in d.rows[0].phases[0].start);
});

test('payload_hash is a pure function of the payload', () => {
  const plan1 = planPublish(makeLedger(), { registry });
  const plan2 = planPublish(makeLedger(), { registry });
  for (let i = 0; i < plan1.deal_summaries.length; i += 1) {
    assert.equal(plan1.deal_summaries[i].payload.payload_hash, plan2.deal_summaries[i].payload.payload_hash);
  }
});

test('one summary per deal, keyed by deal_id', () => {
  const plan = planPublish(makeLedger(), { registry });
  assert.equal(plan.deal_summaries.length, 2);
  assert.deepEqual(plan.deal_summaries.map((s) => s.deal_id), ['D-ONE', 'D-TWO']);
});

test('guard-failed and open-world actions are COUNTED on the deal, never hidden', () => {
  const plan = planPublish(makeLedger(), { registry });
  const two = plan.deal_summaries.find((s) => s.deal_id === 'D-TWO').payload;
  assert.equal(two.counts.guard_failed_actions.value, 1);
  assert.equal(two.counts.open_world_actions.value, 1);
});

test('buildDealSummary requires no clock and no network', () => {
  const l = makeLedger();
  const d = l.byDeal.get('D-ONE');
  const s = buildDealSummary({
    deal_id: 'D-ONE',
    dealRow: d.row,
    actions: d.actions,
    positions: d.positions,
    packages: d.packages,
    signedPackage: d.packages[0],
    facts: d.facts,
    tracks: d.tracks,
    phasesByTrack: l.phasesByTrack,
    dealPhases: d.deal_phases,
    links: [],
    participantCount: 3,
    coverageRows: [],
    coverageMatrixSlice: [],
    measures: { first_contact_to_signing_days: null },
    comparability: d.comparability,
    complete: true,
    signingDate: '2020-05-01',
    firstContact: null,
  });
  assert.equal(s.deal_id, 'D-ONE');
  assert.ok(s.payload_hash);
});
