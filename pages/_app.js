import '../styles/tailwind.css';
import '../styles/globals.css';
// WP-V5-017 (step 15) — Mergertrace shell tokens/fonts/chrome. Additive: the
// legacy Corpus stylesheets above stay for the pre-existing pages (pages/,
// pages/query.js, pages/deals/*, pages/canon.js, ...), which are out of this
// packet's file-ownership row. New shell surfaces (components/chrome/*,
// pages/storylines/*) read only from these three.
import '../styles/mtx-fonts.css';
import '../styles/tokens.css';
import '../styles/chrome.css';
// WP-V5-018b/018c (steps 17-18) — deal page styles. Additive, same rule as
// chrome.css above: reads only styles/tokens.css custom properties.
import '../styles/deal-page.css';
// WP-V5-018c-front-door/019 — phrasebook/library/trust-report page styles.
// Same additive rule as deal-page.css above.
import '../styles/storylines.css';
// UI rewrite (Ben, 2026-07-26) — the shared brief chrome: the precedent
// machine's review-page design language, used by the deal page and the
// phrasebook. Self-contained under `.brf`; reads no other stylesheet.
import '../styles/brief.css';

import Head from 'next/head';

export default function App({ Component, pageProps }) {
  return (
    <>
      {/* Pre-existing app-wide bug, found while verifying this rewrite at 390px
       * (Ben's mobile check): the app has never declared a viewport. Next 14's
       * pages router does NOT inject one — it has to be declared here (Next's
       * own guidance is _app, not _document, so a page can still override it).
       * Without it every mobile browser lays the document out at its 980px
       * fallback width and then shows a 390px slice of it, which is why every
       * surface looked horizontally clipped rather than responsive. One line,
       * fixes every page in the app including the legacy routes. */}
      <Head>
        <meta name="viewport" content="width=device-width, initial-scale=1" />
      </Head>
      <Component {...pageProps} />
    </>
  );
}
