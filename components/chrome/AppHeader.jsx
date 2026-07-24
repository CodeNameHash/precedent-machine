// WP-V5-017 (step 15) — PM AppHeader pattern (Part IV: "64px masthead, brand
// + nav"). Nav destinations for this packet: Phrasebook (query front door)
// and Deals (library) — the routed stubs this packet ships (pages/storylines/*).
// The legacy top-level routes (pages/index.js, pages/query.js, pages/deals/*)
// are untouched: they are pre-existing, working pages outside this packet's
// file-ownership row (VII.4: pages/query*, pages/deals/ belong to steps
// 16-19) and are not part of the new shell's nav.

import Link from 'next/link';
import { useViewMode } from './ViewModeContext';

export const NAV_ITEMS = [
  { href: '/storylines', label: 'Phrasebook' },
  { href: '/storylines/deals', label: 'Deals' },
];

export default function AppHeader() {
  const { mode, toggle } = useViewMode();
  return (
    <header className="mtx-app-header">
      <Link href="/storylines" className="mtx-app-header-brand">
        <span className="mtx-app-header-mark" aria-hidden="true" />
        Deal Storylines
      </Link>
      <nav className="mtx-app-header-nav" aria-label="Primary">
        {NAV_ITEMS.map((item) => (
          <Link key={item.href} href={item.href} className="mtx-app-header-nav-item">
            {item.label}
          </Link>
        ))}
      </nav>
      <button
        type="button"
        className="mtx-app-header-view-mode"
        onClick={toggle}
        aria-pressed={mode === 'edit'}
        title="Edit mode is not wired to any surface yet (WP-V5-018b adds edit_overlays)"
      >
        {mode === 'edit' ? 'EDIT MODE' : 'VIEW MODE'}
      </button>
    </header>
  );
}
