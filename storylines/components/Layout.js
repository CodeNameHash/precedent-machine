import Head from 'next/head';
import Link from 'next/link';

export default function Layout({ title, children, wide = false }) {
  return (
    <div className="shell">
      <Head>
        <title>{title ? `${title} — Deal Storylines` : 'Deal Storylines'}</title>
      </Head>
      <header className="topbar">
        <Link href="/" className="wordmark">
          <span className="mark" />
          Storylines
          <span className="tag">deal process intelligence</span>
        </Link>
        <nav>
          <Link href="/">Deals</Link>
          <Link href="/storylines/legacy/query">Cross-deal query</Link>
        </nav>
      </header>
      <main className={wide ? 'wrap wrap-wide' : 'wrap'}>{children}</main>
    </div>
  );
}
