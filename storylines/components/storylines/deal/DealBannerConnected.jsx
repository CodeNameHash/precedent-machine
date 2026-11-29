// WP-V5-018b (step 17) — thin ViewModeContext connector for DealBanner.
// DealBanner.js is deliberately plain React.createElement (no JSX, no
// context import) so it `require()`s cleanly under `node --test` with no
// build step — see its header comment. This wrapper is JSX (Next-build-only,
// not required directly by any test) and supplies the one thing that needs
// live context: whether the header's VIEW/EDIT toggle is on. It must be
// rendered inside <Shell> (which wraps its children in ViewModeProvider) to
// see real toggle state.

import { useViewMode } from '../../chrome/ViewModeContext';
import { DealBanner } from './DealBanner';

export default function DealBannerConnected({ vm }) {
  const { mode } = useViewMode();
  return <DealBanner vm={vm} mode={mode} />;
}
