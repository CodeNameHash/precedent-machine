// WP-V5-018c (step 18) — TracksChart render tests. Fixture track_phases
// modeled on the live Forest City (44 -> 19 cohort split) and TopBuild
// (dormant intervals) shapes pulled during the live smoke, so this suite
// pins the two step-18 gate requirements: interval bars from track_phases
// including fuzzy certainty + part_of (cohort parent/child) rendering.
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');

const { TracksChart } = require('../../../components/storylines/deal/TracksChart');
const { buildTracksViewModel } = require('../../../components/storylines/deal/lib');

const FOREST_CITY_TRACKS = [
  { id: 'root', deal_id: 'fc', counterparty_party_id: null, is_cohort: true, cardinality: 44, parent_track_id: null, label: 'Cohort (44 parties; remainder 25 after child splits)' },
  { id: 'child', deal_id: 'fc', counterparty_party_id: null, is_cohort: true, cardinality: 19, parent_track_id: 'root', label: 'Cohort subset (19 of parent: 19 of the 44 contacted parties, including a Brookfield special purpose entity, that executed confidentiality agreements)' },
  { id: 'antlia', deal_id: 'fc', counterparty_party_id: 'antlia-actor', is_cohort: false, cardinality: null, parent_track_id: null, label: 'Counterparty antlia-actor' },
];
const FOREST_CITY_PHASES = [
  { id: 'p-root-1', track_id: 'root', phase: 'contacted', round: null, start_action_id: 'act1', end_action_id: 'act2', start_lo: '2021-01-05', start_hi: '2021-01-05', end_lo: '2021-02-01', end_hi: '2021-02-01', certainty: 'firm' },
  { id: 'p-child-1', track_id: 'child', phase: 'nda_diligence', round: null, start_action_id: 'act2', end_action_id: 'act3', start_lo: '2021-02-01', start_hi: '2021-02-10', end_lo: '2021-03-01', end_hi: '2021-03-15', certainty: 'fuzzy' },
  { id: 'p-antlia-1', track_id: 'antlia', phase: 'signed', round: null, start_action_id: 'act4', end_action_id: null, start_lo: '2021-06-01', start_hi: '2021-06-01', end_lo: null, end_hi: null, certainty: 'firm' },
];
const FOREST_CITY_DEAL_PHASES = [
  { id: 'dp1', phase: 'announced_process', start_action_id: 'act1', end_action_id: 'act4', start_lo: '2021-01-05', start_hi: '2021-01-05', end_lo: '2021-06-01', end_hi: '2021-06-01', certainty: 'firm' },
  { id: 'dp2', phase: 'signed', start_action_id: 'act4', end_action_id: null, start_lo: '2021-06-01', start_hi: '2021-06-01', end_lo: null, end_hi: null, certainty: 'firm' },
];

const TOPBUILD_PHASES = [
  { id: 't1', track_id: 'qxo', phase: 'contacted', round: null, start_action_id: 'a1', end_action_id: 'a2', start_lo: '2025-05-13', start_hi: '2025-05-13', end_lo: '2025-07-18', end_hi: '2025-07-18', certainty: 'firm' },
  { id: 't2', track_id: 'qxo', phase: 'bidding', round: 1, start_action_id: 'a2', end_action_id: 'a3', start_lo: '2025-07-18', start_hi: '2025-07-18', end_lo: '2025-08-08', end_hi: '2025-08-08', certainty: 'firm' },
  { id: 't3', track_id: 'qxo', phase: 'dormant', round: null, start_action_id: 'a3', end_action_id: 'a4', start_lo: '2025-08-08', start_hi: '2025-08-08', end_lo: '2026-01-01', end_hi: '2026-01-01', certainty: 'firm' },
  { id: 't4', track_id: 'qxo', phase: 'negotiating_documents', round: null, start_action_id: 'a4', end_action_id: 'a5', start_lo: '2026-02-11', start_hi: '2026-02-11', end_lo: '2026-02-19', end_hi: '2026-02-19', certainty: 'firm' },
  { id: 't5', track_id: 'qxo', phase: 'dormant', round: null, start_action_id: 'a5', end_action_id: 'a6', start_lo: '2026-02-19', start_hi: '2026-02-19', end_lo: '2026-02-27', end_hi: '2026-02-27', certainty: 'firm' },
  { id: 't6', track_id: 'qxo', phase: 'bidding', round: 2, start_action_id: 'a6', end_action_id: null, start_lo: '2026-04-17', start_hi: '2026-04-17', end_lo: null, end_hi: null, certainty: 'firm' },
];
const TOPBUILD_TRACKS = [{ id: 'qxo', deal_id: 'tb', counterparty_party_id: 'qxo-actor', is_cohort: false, cardinality: null, parent_track_id: null, label: 'Counterparty qxo-actor' }];

test('TracksChart: renders interval bars for every track_phase, positioned within the chart domain', () => {
  const vm = buildTracksViewModel({ tracks: FOREST_CITY_TRACKS, trackPhases: FOREST_CITY_PHASES, dealPhases: FOREST_CITY_DEAL_PHASES, actorsById: new Map() });
  const html = renderToStaticMarkup(React.createElement(TracksChart, { vm }));
  assert.match(html, /data-testid="tracks-chart"/);
  // one bar per placed phase
  assert.equal((html.match(/data-testid="phase-bar"/g) || []).length, 3);
});

test('TracksChart: fuzzy certainty renders hatched (is-fuzzy), firm does not', () => {
  const vm = buildTracksViewModel({ tracks: FOREST_CITY_TRACKS, trackPhases: FOREST_CITY_PHASES, dealPhases: FOREST_CITY_DEAL_PHASES, actorsById: new Map() });
  const html = renderToStaticMarkup(React.createElement(TracksChart, { vm }));
  assert.match(html, /is-fuzzy[^>]*data-certainty="fuzzy"/);
  assert.match(html, /is-firm/);
});

test('TracksChart: Forest City 44 -> 19 cohort split renders the child nested under the parent (part_of)', () => {
  const vm = buildTracksViewModel({ tracks: FOREST_CITY_TRACKS, trackPhases: FOREST_CITY_PHASES, dealPhases: FOREST_CITY_DEAL_PHASES, actorsById: new Map() });
  assert.equal(vm.rows.find((r) => r.id === 'child').parentId, 'root');
  const html = renderToStaticMarkup(React.createElement(TracksChart, { vm }));
  assert.match(html, /Cohort \(44 parties/);
  assert.match(html, /Cohort subset \(19 of parent/);
  assert.match(html, /is-cohort/);
  assert.match(html, /data-depth="1"/); // the child row is indented under its parent
});

test('TracksChart: an ongoing phase with no end date renders open-ended, not a fabricated close', () => {
  const vm = buildTracksViewModel({ tracks: FOREST_CITY_TRACKS, trackPhases: FOREST_CITY_PHASES, dealPhases: FOREST_CITY_DEAL_PHASES, actorsById: new Map() });
  const html = renderToStaticMarkup(React.createElement(TracksChart, { vm }));
  assert.match(html, /is-open-ended/);
});

test('TracksChart: TopBuild renders two distinct dormant intervals as two separate bars', () => {
  const vm = buildTracksViewModel({ tracks: TOPBUILD_TRACKS, trackPhases: TOPBUILD_PHASES, dealPhases: [], actorsById: new Map() });
  const dormantBars = vm.rows[0].phases.filter((p) => p.phase === 'dormant');
  assert.equal(dormantBars.length, 2);
  const html = renderToStaticMarkup(React.createElement(TracksChart, { vm }));
  assert.equal((html.match(/data-phase="dormant"/g) || []).length, 2);
});

test('TracksChart: deal-phase strip renders the deal-level overlay along the top', () => {
  const vm = buildTracksViewModel({ tracks: FOREST_CITY_TRACKS, trackPhases: FOREST_CITY_PHASES, dealPhases: FOREST_CITY_DEAL_PHASES, actorsById: new Map() });
  const html = renderToStaticMarkup(React.createElement(TracksChart, { vm }));
  assert.match(html, /data-testid="deal-phase-strip"/);
  assert.match(html, /is-announced_process/);
  assert.match(html, /is-signed/);
});

test('TracksChart: no track_phases at all -> a named empty state, not an empty <div>', () => {
  const vm = buildTracksViewModel({ tracks: [], trackPhases: [], dealPhases: [], actorsById: new Map() });
  const html = renderToStaticMarkup(React.createElement(TracksChart, { vm }));
  assert.match(html, /data-testid="tracks-empty"/);
});

test('TracksChart: throws without a view model rather than rendering blank', () => {
  assert.throws(() => renderToStaticMarkup(React.createElement(TracksChart, {})), /requires a view model/);
});
