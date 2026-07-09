import Head from 'next/head';
import Link from 'next/link';

export default function Layout({ title, children }) {
  return (
    <div className="wrap">
      <Head>
        <title>{title ? `${title} — Deal Storylines` : 'Deal Storylines'}</title>
      </Head>
      <header className="topbar">
        <Link href="/" className="brand">
          Deal Storylines
        </Link>
        <nav>
          <Link href="/">Deals</Link>
          <Link href="/query">Cross-deal query</Link>
        </nav>
        <span className="spacer" />
        <span className="meta">Cited event graph of M&amp;A negotiation histories</span>
      </header>
      {children}
    </div>
  );
}
