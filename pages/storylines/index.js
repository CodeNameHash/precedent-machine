// WP-V5-017 (step 15) — Phrasebook, the query front door. Routed stub only:
// the phrasebook results surface (quote cards, phrasing clusters, coverage
// footer) is WP-V5-018 (step 16). This page exists so the shell's nav has a
// real destination with real layout, not a 404.

import Shell from '../../components/chrome/Shell';
import EmptyState from '../../components/chrome/EmptyState';

export default function PhrasebookPage() {
  return (
    <Shell title="Phrasebook">
      <h1 className="mtx-page-title">Phrasebook</h1>
      <EmptyState
        title="Query front door not yet built"
        reason="pending WP-V5-018 (query surface + phrasebook)"
        detail="This route exists so navigation and the app shell have a real destination. Phrase search, clustered quote cards, and the coverage footer land in the next packet — nothing on this page is placeholder data."
      />
    </Shell>
  );
}
