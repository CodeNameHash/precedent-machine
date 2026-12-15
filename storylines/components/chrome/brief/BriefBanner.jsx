// The banner strip under the masthead. Ben, 2026-07-26: "Also add a banner at
// the top in the same way" — i.e. in the precedent machine's banner voice.
//
// PM's own strip is the meta-label on #F6F6F6 between two hairlines, with the
// operative sentence left and the stamp hard right (its footer does the same
// thing at the other end of the page: "Corpus · For internal review ·
// Privileged & confidential" / "Updated Jul 26, 2026").
//
// What it carries here differs by surface but the geometry never does:
//   deal page  — release stamp + the corpus's own read-me-first sentence
//   phrasebook — the same, with the recall caveat written as ONE plain-English
//                sentence instead of the coverage key dump Ben rejected
//                ("coverage: low — extraction recall for exclusivity,
//                exclusivity_declined, exclusivity_requested,
//                proposal_response_given not yet certified").
//
// IV.5 rule 2 still binds: the numbers in the copy are real fields (the deal
// count from the corpus, the release ordinal/date from `releases`), and the
// sentence around them is fixed presentation text, not a generated claim.

import React from 'react';

/** Plain-English release stamp. `formatReleaseLabel` is the machine voice
 *  ("as-of: release 5 watermarks — 672d5695 — published 2026-07-26"); this is
 *  the same three fields said the way a person would say them. */
export function releaseSentence(release) {
  if (!release || release.as_of !== 'release' || !release.release_id) {
    return 'Reading the live ledger — no release has been published yet.';
  }
  const published = release.created_at ? new Date(release.created_at).toISOString().slice(0, 10) : null;
  const ordinal = release.ordinal ? `Release ${release.ordinal}` : 'Latest release';
  return published ? `${ordinal}, published ${published}` : ordinal;
}

/**
 * The corpus-size caveat, in one sentence. Ben's own example wording:
 * "Early corpus: 12 deals indexed. A result set here means matches in those
 * deals — absence of results is not evidence a pattern doesn't exist."
 */
export function corpusSentence(dealCount) {
  const n = Number.isFinite(Number(dealCount)) ? Number(dealCount) : null;
  if (!n) return 'Early corpus. A result here means matches in the deals indexed so far — an empty result is not evidence that a pattern does not exist.';
  return `Early corpus: ${n} deal${n === 1 ? '' : 's'} indexed. A result here means matches in those deals — an empty result is not evidence that a pattern does not exist.`;
}

export default function BriefBanner({ note = null, stamp = null, children = null }) {
  if (!note && !stamp && !children) return null;
  return (
    <div className="brf-banner" data-testid="brief-banner">
      {note ? <p className="brf-banner-note">{note}</p> : null}
      {children}
      {stamp ? <p className="brf-banner-stamp">{stamp}</p> : null}
    </div>
  );
}
