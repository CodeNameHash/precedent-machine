// One phrasebook result, modelled on the precedent machine's review-page
// provision card.
//
// Ben, 2026-07-26, requirement (d): "result presentation modeled on the review
// page: quote-first cards, clean citation line (Deal · Filing · Date),
// stance/attrs as small human-labeled chips, cluster grouping quiet".
//
// Versus what this replaced:
//   - the quote leads, in the serif (PM reserves Tinos for verbatim document
//     text) behind the 2px ink rule that IS the quote mark — no quotation
//     glyphs, no italics;
//   - the citation is one line, "Deal · FORM · Date", not three floating spans;
//   - chips read "Channel  Phone call", never "channel: call";
//   - "clustered / ▸0.976 quality_score" is off the face of the card. The
//     numbers are real and still reachable, one disclosure down;
//   - the "actor/recipient: not carried by this row
//     (action_participants_not_selected)" line is gone. It was a true statement
//     about our own selector printed on every card; that disclosure belongs
//     once, on the page, not sixty times.
//
// Every string arrives pre-labelled from lib/server/phrasebook-data.js's
// buildPresentation — this component resolves no registry key of its own.
//
// Plain React.createElement (no JSX) so tests/ui/phrasebook/*.test.js can
// require and render it directly under `node --test`, matching the house
// pattern in components/storylines/deal/*.js.

'use strict';

const React = require('react');

function chip(c, i) {
  return React.createElement(
    'span',
    { className: 'brf-pill', key: `${c.dimension}-${i}` },
    React.createElement('span', { className: 'brf-pill-dim' }, c.dimension),
    c.value
  );
}

function ResultCard({ card }) {
  const [open, setOpen] = React.useState(false);

  const cite = [];
  if (card.deal) cite.push(card.deal);
  if (card.filing) cite.push(card.filing.form);
  // Dates arrive already formatted from buildPresentation — no date library in
  // the browser bundle, and no timezone can shift a date-only string here.
  const when = card.date || (card.filing ? `filed ${card.filing.filed}` : null);
  if (when) cite.push(when);

  const hasDetail = card.quality != null || Boolean(card.clusterId);

  return React.createElement(
    'article',
    { className: 'brf-card', 'data-testid': 'result-card' },

    card.quote
      ? React.createElement('blockquote', { className: 'brf-card-quote' }, card.quote)
      : React.createElement('p', { className: 'brf-card-missing' }, 'No verbatim text is recorded against this entry.'),

    React.createElement(
      'div',
      { className: 'brf-card-cite' },
      cite.map((part, i) =>
        React.createElement(
          React.Fragment,
          { key: `${part}-${i}` },
          i ? React.createElement('span', { className: 'brf-card-cite-sep', 'aria-hidden': 'true' }, '·') : null,
          React.createElement('span', { className: i === 0 ? 'brf-card-cite-deal' : undefined }, part)
        )
      ),
      hasDetail
        ? React.createElement(
            'button',
            {
              type: 'button',
              className: 'brf-seetext brf-seetext-quiet',
              style: { marginLeft: 'auto' },
              onClick: () => setOpen((o) => !o),
            },
            open ? 'Hide match detail' : 'Match detail'
          )
        : null
    ),

    open
      ? React.createElement(
          'p',
          { className: 'brf-num', style: { fontSize: 11, lineHeight: 1.5, color: 'var(--brf-ink-light)', margin: '6px 0 0' } },
          card.clustered
            ? 'Grouped with the same phrasing elsewhere in the corpus'
            : 'No matching phrasing elsewhere yet',
          card.quality != null ? ` · phrasing-match score ${card.quality.toFixed(2)} of 1.00` : ''
        )
      : null,

    card.typeLabel || card.chips.length || card.guardFailed || card.staleSpan
      ? React.createElement(
          'div',
          { className: 'brf-card-chips' },
          card.typeLabel
            ? React.createElement(
                'span',
                { className: 'brf-pill', key: 'type' },
                React.createElement('span', { className: 'brf-pill-dim' }, 'Recorded as'),
                card.typeLabel
              )
            : null,
          card.chips.map(chip),
          card.guardFailed
            ? React.createElement(
                'span',
                {
                  className: 'brf-pill brf-pill-flag',
                  key: 'guard',
                  title: 'This entry did not clear the verbatim-span guard',
                },
                `Needs checking${card.guardReason ? ` — ${card.guardReason.toLowerCase()}` : ''}`
              )
            : null,
          card.staleSpan
            ? React.createElement(
                'span',
                {
                  className: 'brf-pill brf-pill-flag',
                  key: 'stale',
                  title: 'The stored span hash no longer matches the filing text',
                },
                'Awaiting republish'
              )
            : null
        )
      : null
  );
}

module.exports = { ResultCard };
