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

export default function App({ Component, pageProps }) {
  return <Component {...pageProps} />;
}
