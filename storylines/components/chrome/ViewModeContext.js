// WP-V5-017 (step 15) — PM ViewModeContext pattern (Part IV: "ViewModeContext
// edit-mode toggle"). Two modes: 'view' (default) and 'edit'. No editing
// surface exists yet — edit_overlays land in WP-V5-018b — this packet only
// wires the context + the header toggle affordance so later packets have a
// single place to read/flip the mode instead of inventing their own state.

import { createContext, useCallback, useContext, useMemo, useState } from 'react';

const ViewModeContext = createContext({
  mode: 'view',
  setMode: (_mode) => {},
  toggle: () => {},
});

export function ViewModeProvider({ children, initialMode = 'view' }) {
  const [mode, setMode] = useState(initialMode);
  const toggle = useCallback(() => setMode((m) => (m === 'view' ? 'edit' : 'view')), []);
  const value = useMemo(() => ({ mode, setMode, toggle }), [mode, toggle]);
  return <ViewModeContext.Provider value={value}>{children}</ViewModeContext.Provider>;
}

export function useViewMode() {
  return useContext(ViewModeContext);
}

export { ViewModeContext };
