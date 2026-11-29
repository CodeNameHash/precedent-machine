// WP-V5-017 (step 15) — the app shell: global header + content frame, scoped
// to the Mergertrace token system (.mtx-scope forces sharp corners + the
// monochrome ink palette; see styles/tokens.css). Every page under
// ../pages/storylines/* renders through this.

import Head from 'next/head';
import AppHeader from './AppHeader';
import { ViewModeProvider } from './ViewModeContext';

export default function Shell({ title, children }) {
  return (
    <ViewModeProvider>
      <div className="mtx-scope mtx-shell">
        <Head>
          <title>{title ? `${title} — Deal Storylines` : 'Deal Storylines'}</title>
        </Head>
        <AppHeader />
        <main className="mtx-shell-content">{children}</main>
      </div>
    </ViewModeProvider>
  );
}
