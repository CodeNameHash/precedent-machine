// WP-V5-018c (step 18) — tracks chart. Server-rendered DOM/CSS bars (no
// chart library, per Ben's "super light, quick" requirement) — a phase bar
// is an <a href="#action-{id}"> onto the ActionInspector anchor rendered by
// ActionList/ActionInspector elsewhere on the page (CSS :target reveal, zero
// client JS — see styles/deal-page.css). Certainty-keyed rendering per the
// roadmap (step 18): fuzzy = hatched, unresolved/open-ended = faded open
// edge. Cohort part_of nesting reads tracks.parent_track_id directly (II.4).
//
// Plain React.createElement, no JSX — same reason as DealBanner.js: this
// must `require()` and render under `node --test` with no build step.

'use strict';

const React = require('react');

function unplacedNote(phase) {
  return React.createElement(
    'li',
    { className: 'mtx-phase-unplaced', key: phase.id, 'data-testid': 'phase-unplaced' },
    `${phase.phase.replace(/_/g, ' ')} — dates unresolved (${phase.startLabel} .. ${phase.endLabel})`
  );
}

function phaseBar(phase) {
  const cls = ['mtx-phase-bar', phase.isFuzzy ? 'is-fuzzy' : 'is-firm', phase.isOpenEnded ? 'is-open-ended' : 'is-closed'].join(' ');
  const title = `${phase.phase.replace(/_/g, ' ')}${phase.round ? ` (round ${phase.round})` : ''} — ${phase.startLabel} .. ${phase.endLabel} — certainty: ${phase.certainty}`;
  const style = { left: `${phase.startPct}%`, width: `${Math.max(0.6, (phase.endPct ?? phase.startPct) - phase.startPct)}%` };
  return React.createElement(
    'a',
    {
      key: phase.id,
      className: cls,
      href: phase.startActionId ? `#action-${phase.startActionId}` : undefined,
      title,
      style,
      'data-phase': phase.phase,
      'data-certainty': phase.certainty,
      'data-testid': 'phase-bar',
      'data-start-action-id': phase.startActionId || '',
      'data-end-action-id': phase.endActionId || '',
      tabIndex: 0,
    },
    React.createElement('span', { className: 'mtx-phase-bar-label' }, phase.phase.replace(/_/g, ' '))
  );
}

function trackRow(row) {
  const placed = row.phases.filter((p) => p.startPct !== null);
  const unplaced = row.phases.filter((p) => p.startPct === null);
  return React.createElement(
    'div',
    { className: `mtx-track-row${row.isCohort ? ' is-cohort' : ''}`, key: row.id, 'data-track-id': row.id, 'data-depth': row.depth },
    React.createElement(
      'div',
      { className: 'mtx-track-row-label', style: { paddingLeft: `${row.depth * 16}px` } },
      row.parentId ? React.createElement('span', { className: 'mtx-track-part-of', 'aria-hidden': 'true' }, '↳ ') : null,
      row.label
    ),
    React.createElement('div', { className: 'mtx-track-lane' }, placed.map(phaseBar)),
    unplaced.length ? React.createElement('ul', { className: 'mtx-track-unplaced-list' }, unplaced.map(unplacedNote)) : null
  );
}

function dealPhaseStrip(strip) {
  if (!strip.length) return null;
  return React.createElement(
    'div',
    { className: 'mtx-deal-phase-strip', 'data-testid': 'deal-phase-strip' },
    strip.map((p) =>
      p.startPct === null
        ? null
        : React.createElement(
            'a',
            {
              key: p.id,
              className: `mtx-deal-phase-segment is-${p.phase} ${p.isFuzzy ? 'is-fuzzy' : ''}`,
              href: p.startActionId ? `#action-${p.startActionId}` : undefined,
              style: { left: `${p.startPct}%`, width: `${Math.max(0.6, (p.endPct ?? p.startPct) - p.startPct)}%` },
              title: `${p.phase.replace(/_/g, ' ')} — ${p.startLabel} .. ${p.endLabel}`,
            },
            p.phase.replace(/_/g, ' ')
          )
    )
  );
}

function TracksChart({ vm }) {
  if (!vm) throw new Error('TracksChart: requires a view model from buildTracksViewModel');
  if (!vm.domain || !vm.rows.length) {
    return React.createElement(
      'p',
      { className: 'mtx-tracks-empty', 'data-testid': 'tracks-empty' },
      'no dated track phases to chart for this deal'
    );
  }
  return React.createElement(
    'div',
    { className: 'mtx-tracks-chart', 'data-testid': 'tracks-chart' },
    React.createElement(
      'div',
      { className: 'mtx-tracks-chart-domain' },
      React.createElement('span', null, vm.domain.min),
      React.createElement('span', null, vm.domain.max)
    ),
    dealPhaseStrip(vm.dealPhaseStrip),
    React.createElement('div', { className: 'mtx-tracks-rows' }, vm.rows.map(trackRow))
  );
}

module.exports = { TracksChart, phaseBar, trackRow };
