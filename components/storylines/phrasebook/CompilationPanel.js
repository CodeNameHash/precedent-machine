// WP-V5-018c-front-door/019 — the compilation disclosure panel: what was
// matched, unmatched fragments, confidence, alternates offered as one-click
// reruns (III.0 NL front door contract: "Ambiguity is returned ranked
// (primary + alternates[]), never flattened to one guess").

'use strict';

const React = require('react');
const { buildShareUrl } = require('../../../lib/storylines/ir-url');
const { compilationSummary } = require('./lib');

function matchedList(label, items, render) {
  if (!items || !items.length) return null;
  return React.createElement(
    'div',
    { className: 'mtx-compilation-matched-group', key: label },
    React.createElement('span', { className: 'mtx-compilation-matched-label' }, label),
    React.createElement('ul', { className: 'mtx-compilation-matched-items' }, items.map(render))
  );
}

function fragmentRow(f, idx) {
  return React.createElement(
    'li',
    { className: 'mtx-compilation-fragment', key: `${f.fragment}-${idx}` },
    React.createElement('code', null, f.fragment),
    React.createElement('span', { className: 'mtx-compilation-fragment-reason' }, ` — ${f.reason.replace(/_/g, ' ')}`),
    f.note ? React.createElement('span', { className: 'mtx-compilation-fragment-note' }, f.note) : null
  );
}

function renderConceptItem(c, i) {
  return React.createElement('li', { key: `c-${i}` }, c.key);
}
function renderActionTypeItem(t, i) {
  return React.createElement('li', { key: `t-${i}` }, t);
}
function renderAttributeItem(a, i) {
  return React.createElement('li', { key: `a-${i}` }, `${a.dimension}: ${a.value}`);
}
function renderStatItem(s, i) {
  return React.createElement('li', { key: `s-${i}` }, s.stat_key);
}

/** One alternate as a rerun link — the alternate's OWN ir round-trips through the URL, never re-typed. */
function alternateLink(alt, idx, question) {
  const c = alt.compilation.matched && alt.compilation.matched.concepts && alt.compilation.matched.concepts[0];
  const label = c ? `${c.label} (${c.key})` : compilationSummary(alt.compilation);
  return React.createElement(
    'li',
    { className: 'mtx-compilation-alternate', key: `alt-${idx}` },
    React.createElement('a', { href: buildShareUrl({ ir: alt.ir, nl: question }), 'data-testid': 'alternate-rerun-link' }, label),
    React.createElement('span', { className: 'mtx-compilation-alternate-confidence' }, ` (${alt.compilation.confidence})`)
  );
}

function CompilationPanel({ compilation, alternates = [], question = null }) {
  if (!compilation) return null;
  const matched = compilation.matched || {};
  const concept = matched.concepts && matched.concepts[0];
  return React.createElement(
    'section',
    { className: 'mtx-compilation-panel', 'data-testid': 'compilation-panel' },
    React.createElement(
      'p',
      { className: 'mtx-compilation-paraphrase' },
      concept ? `${concept.label} (${concept.key}) — ${concept.definition}` : compilationSummary(compilation)
    ),
    React.createElement(
      'details',
      { className: 'mtx-compilation-paraphrase-detail' },
      React.createElement('summary', null, 'structured paraphrase (what will be searched)'),
      React.createElement('code', null, JSON.stringify(compilation.paraphrase, null, 2))
    ),
    React.createElement(
      'p',
      { className: 'mtx-compilation-meta' },
      `path: ${compilation.compiler_path} · outcome: ${compilation.outcome} · confidence: ${compilation.confidence} · emit: ${compilation.emit}`
    ),
    compilation.concept_status_note
      ? React.createElement('p', { className: 'mtx-compilation-notice' }, compilation.concept_status_note)
      : null,
    React.createElement(
      'div',
      { className: 'mtx-compilation-matched' },
      matchedList('concepts', matched.concepts, renderConceptItem),
      matchedList('action types', matched.action_types, renderActionTypeItem),
      matchedList('attributes', matched.attributes, renderAttributeItem),
      matchedList('stats', matched.stats, renderStatItem)
    ),
    compilation.unmatched_fragments && compilation.unmatched_fragments.length
      ? React.createElement(
          'div',
          { className: 'mtx-compilation-unmatched' },
          React.createElement('p', { className: 'mtx-compilation-unmatched-label' }, 'not accounted for'),
          React.createElement('ul', null, compilation.unmatched_fragments.map(fragmentRow))
        )
      : React.createElement('p', { className: 'mtx-compilation-unmatched-none' }, 'every part of the question was accounted for'),
    alternates.length
      ? React.createElement(
          'div',
          { className: 'mtx-compilation-alternates', 'data-testid': 'compilation-alternates' },
          React.createElement('p', { className: 'mtx-compilation-alternates-label' }, `${alternates.length} alternate reading(s) — one click reruns`),
          React.createElement('ul', null, alternates.map((alt, idx) => alternateLink(alt, idx, question)))
        )
      : null
  );
}

module.exports = { CompilationPanel };
