// WP-V5-018c-front-door/019 — copy/export with citations (III.0 "Exports:
// copy-with-citations (deal, filing, date, quote — Word/email-clean)").
//
// Pure, dependency-free text formatting. Input is the phrasebook result rows
// as returned by lib/query-exec's PHRASEBOOK executor (deal_id, citation{...},
// date{...}), enriched (optionally) with deal/filing display names by the
// caller (lib/server/phrasebook-data.js) — this module never fetches
// anything itself, so it is trivially unit-testable and reusable for both the
// clipboard button and the print stylesheet's hidden text block.

'use strict';

/** One example -> one citation-carrying paragraph, Word/email-clean (no markup). */
function formatExample(row, { dealLabel = null, filingLabel = null } = {}) {
  const deal = dealLabel || row.deal_id || 'unknown deal';
  const filing = filingLabel || (row.citation && row.citation.filing_version_id) || 'filing not resolved';
  const date = (row.date && (row.date.lo || row.date.hi)) || 'date unresolved';
  const range =
    row.citation && Number.isInteger(row.citation.char_start) && Number.isInteger(row.citation.char_end)
      ? `chars ${row.citation.char_start}–${row.citation.char_end}`
      : 'char range unresolved';
  const quote = (row.citation && row.citation.verbatim_span) || '(no verbatim span on record)';

  return [`"${quote}"`, `— ${deal} · ${filing} · ${date} · ${range}`].join('\n');
}

/**
 * Format a full result set as one copy-clean text block.
 * @param {object[]} rows phrasebook rows
 * @param {{question?: string, dealLabels?: Map, filingLabels?: Map}} [opts]
 */
function formatCitationBlock(rows, opts = {}) {
  const dealLabels = opts.dealLabels || new Map();
  const filingLabels = opts.filingLabels || new Map();
  const header = opts.question ? [`Phrasebook export — "${opts.question}"`, ''] : [];
  const body = (rows || []).map((row) =>
    formatExample(row, {
      dealLabel: dealLabels.get(row.deal_id) || null,
      filingLabel: filingLabels.get(row.citation && row.citation.filing_version_id) || null,
    })
  );
  return [...header, ...body].join('\n\n');
}

module.exports = { formatExample, formatCitationBlock };
