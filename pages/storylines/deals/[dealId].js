// WP-V5-017 (step 15) — per-deal page route. Routed stub only: the masthead,
// editable advisor banner, narrated storyline tab, tracks chart, and
// TrustStrip wiring are WP-V5-018b/018c (steps 17-18). This page exists so
// the shell's nav (and Deals library links, once WP-V5-019 populates them)
// have a real per-deal destination — it deliberately renders NO deal data:
// there is no v5-published deal to show yet, and IV.5 forbids inventing one.

import { useRouter } from 'next/router';
import Shell from '../../../components/chrome/Shell';
import EmptyState from '../../../components/chrome/EmptyState';

export default function DealPageStub() {
  const router = useRouter();
  const { dealId } = router.query;
  return (
    <Shell title={dealId ? String(dealId) : 'Deal'}>
      <h1 className="mtx-page-title">{dealId || '…'}</h1>
      <EmptyState
        title="Deal page not yet built"
        reason="pending WP-V5-018b (deal page + editable banner) and WP-V5-018c (tracks chart + TrustStrip)"
        detail="No deal data renders on this stub — the v5 publisher (WP-V5-014) has not been wired to this route yet. Showing anything here before that would be an invented fact (IV.5 rule 2)."
      />
    </Shell>
  );
}
