// WP-V5-017 (step 15) — PM AppHeader pattern (Part IV: "64px masthead, brand
// + nav"). Nav destinations for this packet: Phrasebook (query front door)
// and Deals (library) — the routed stubs this packet ships (pages/storylines/*).
// The legacy top-level routes (pages/index.js, pages/query.js, pages/deals/*)
// are untouched: they are pre-existing, working pages outside this packet's
// file-ownership row (VII.4: pages/query*, pages/deals/ belong to steps
// 16-19) and are not part of the new shell's nav.

import ProductNavigation from './ProductNavigation.js';
import { useRouter } from 'next/router';

export default function AppHeader() {
  return <ProductNavigation pathname={useRouter().pathname} />;
}
