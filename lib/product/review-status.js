'use strict';

// The existing review RPC returns a document-wide active release ID but
// this run's release history. An older generation's publication must not
// be attributed to a newer draft for the same agreement.
function reviewStatus(review) {
  if (!review) return null;
  const items = review.state.items;
  const pendingNotes = items.filter(item => item.decision === 'PENDING'
    && item.kind === 'ISSUE' && item.original?.kind === 'NOTE').length;
  const count = (decision, subset = items) => subset.filter(item => item.decision === decision).length;
  const facts = items.filter(item => item.kind === 'PROPOSAL');
  const releaseKnown = Array.isArray(review.release_history) && Object.hasOwn(review, 'active_release_id');
  const active = releaseKnown && review.active_release_id
    ? review.release_history.find(entry => entry.release_id === review.active_release_id) : null;
  return {
    version: review.version, review_status: review.status, items: items.length,
    accepted: count('ACCEPTED'), edited: count('EDITED'), rejected: count('REJECTED'),
    pending: count('PENDING') - pendingNotes, unresolved: count('UNRESOLVED'), notes: pendingNotes,
    facts: { total: facts.length, accepted: count('ACCEPTED', facts), edited: count('EDITED', facts) },
    coverage: review.state.agreement_coverage?.decision || null,
    release_known: releaseKnown, active_publication_version: active?.publication_version ?? null,
  };
}

module.exports = { reviewStatus };
