// WP-V5-018c-front-door/019 — one phrasebook result: verbatim quote,
// citation, attrs chips, actor/recipient honesty line, cluster/quality badge,
// guard-flag / stale-span disclosure. Plain React.createElement (no JSX) so
// tests/ui/phrasebook/*.test.js can require and render it directly under
// `node --test`, matching components/storylines/deal/*.js.

'use strict';

const React = require('react');
const { TypedNumber } = require('../../chrome/fidelity/TypedNumber');
const { CitationChip } = require('../../chrome/fidelity/CitationChip');
const { attrsChips, actorRecipientLine } = require('./lib');

function chip(c, idx) {
  return React.createElement(
    'span',
    { className: 'mtx-phrase-chip', key: `${c.dimension}-${idx}` },
    React.createElement('span', { className: 'mtx-phrase-chip-dim' }, c.dimension.replace(/_/g, ' ')),
    React.createElement('span', { className: 'mtx-phrase-chip-val' }, c.value.replace(/_/g, ' '))
  );
}

function PhraseCard({ row, dealLabel = null, filingLabel = null }) {
  if (!row) throw new Error('PhraseCard: row is required');
  const chips = attrsChips(row.record);
  const actorLine = actorRecipientLine(row);
  const quote = row.citation && row.citation.verbatim_span;

  return React.createElement(
    'article',
    { className: 'mtx-phrase-card', 'data-testid': 'phrase-card', 'data-guard-passed': String(row.citation.guard_passed) },
    React.createElement(
      'header',
      { className: 'mtx-phrase-card-eyebrow' },
      React.createElement('span', { className: 'mtx-phrase-card-deal' }, dealLabel || row.deal_id),
      React.createElement('span', { className: 'mtx-phrase-card-date' }, (row.date && (row.date.lo || row.date.hi)) || 'date unresolved'),
      React.createElement('span', { className: 'mtx-phrase-card-filing' }, filingLabel || 'filing not resolved')
    ),
    quote
      ? React.createElement('blockquote', { className: 'mtx-phrase-card-quote' }, `"${quote}"`)
      : React.createElement('p', { className: 'mtx-phrase-card-quote is-missing' }, '(no verbatim span on record)'),
    React.createElement(
      'p',
      { className: 'mtx-phrase-card-actor-line', title: actorLine.note },
      actorLine.available ? actorLine.text : `actor/recipient: not carried by this row (${actorLine.reason})`
    ),
    chips.length ? React.createElement('div', { className: 'mtx-phrase-card-chips' }, chips.map(chip)) : null,
    React.createElement(
      'footer',
      { className: 'mtx-phrase-card-footer' },
      React.createElement(CitationChip, { citation: row.citation }),
      React.createElement(
        'span',
        { className: 'mtx-phrase-card-cluster', title: row.cluster.phrase_cluster_id },
        row.cluster.clustered ? 'clustered' : 'unclustered'
      ),
      React.createElement(TypedNumber, { number: row.cluster.quality_score }),
      row.citation.guard_passed === false
        ? React.createElement('span', { className: 'mtx-phrase-card-guard-fail' }, `guard failed — ${row.citation.unverified_reason || 'reason not recorded'}`)
        : null,
      row.stale_span
        ? React.createElement('span', { className: 'mtx-phrase-card-stale' }, 'span_hash stale — pending republish')
        : null
    )
  );
}

module.exports = { PhraseCard };
