// WP-V5-017 (step 15) — Deals, the library. Routed stub only: the saved-query
// library / exports surface is WP-V5-019 (step 19); the deals *listing* over
// the new actions ledger is populated once WP-V5-018b's deal page exists to
// link to. This page exists so the shell's nav has a real destination.

import Shell from '../../../components/chrome/Shell';
import EmptyState from '../../../components/chrome/EmptyState';

export default function DealsLibraryPage() {
  return (
    <Shell title="Deals">
      <h1 className="mtx-page-title">Deals</h1>
      <EmptyState
        title="Deal library not yet built"
        reason="pending WP-V5-018b (deal page) and WP-V5-019 (library, exports, reports)"
        detail="The deals list, saved queries, and exports render once the v5 actions ledger has a published deal page to point to. This route exists so navigation and the app shell have a real destination — no deals are listed here yet because none have been proven end-to-end on this surface."
      />
    </Shell>
  );
}
