// WP-V5-017 (step 15) — the citation-chip fidelity primitive: filing_version_id
// + char range -> a "see text" affordance stub (IV.5 rule 3: "every fact
// inspects"). The full bottom-sheet pop-under (windowed ±6k chars) and the
// full-screen SourceOverlay are WP-V5-018* — this packet only renders the
// chip and discloses when a citation is NOT resolvable, naming why (never a
// silent dead link).
//
// Input shape matches lib/query-exec/typed.js's citation() quintuple.

'use strict';

const React = require('react');
// Import the leaf lib/query-exec/typed.js module directly, NOT the
// lib/query-exec barrel (index.js) — the barrel re-exports every executor
// kind (phrasebook, aggregate, ...), which pull in node:fs/node:crypto/
// node:path for server-side pipeline concerns. citationResolvable() itself
// is pure and dependency-free; importing it this way keeps this
// client-bundled primitive from dragging Node builtins into the browser
// bundle the first time a real page (WP-V5-018b's deal page) renders a
// CitationChip. lib/query-exec/ itself is untouched — this only changes
// which file inside it CitationChip.js requires.
const { citationResolvable } = require('../../../lib/query-exec/typed');

/** Plain-English label for a citation's typed unresolved_reason — a
 * deterministic transform of the code, never invented prose (IV.5 rule 2b). */
function humanizeReason(code) {
  if (!code) return 'reason not recorded';
  return String(code).replace(/_/g, ' ');
}

function CitationChip({ citation = null, className = null }) {
  if (!citation || typeof citation !== 'object') {
    throw new TypeError('CitationChip: citation is required');
  }
  const resolvable = citationResolvable(citation);
  const cls = ['mtx-citation-chip', resolvable ? 'is-resolvable' : 'is-unresolved', className].filter(Boolean).join(' ');

  if (!resolvable) {
    const reason = citation.unresolved_reason || citation.unverified_reason;
    return React.createElement(
      'span',
      { className: cls, title: humanizeReason(reason), 'data-affordance': 'citation-unresolved' },
      `citation unresolved — ${humanizeReason(reason)}`
    );
  }

  const range = `${citation.char_start}–${citation.char_end}`;
  return React.createElement(
    'span',
    {
      className: cls,
      role: 'button',
      tabIndex: 0,
      'data-affordance': 'see-text',
      'data-filing-version-id': citation.filing_version_id,
      'data-char-start': citation.char_start,
      'data-char-end': citation.char_end,
      title: `filing_version_id ${citation.filing_version_id} · chars ${range}`,
    },
    'see text →'
  );
}

module.exports = { CitationChip, humanizeReason };
