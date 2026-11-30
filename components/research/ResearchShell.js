import Link from 'next/link';
import { useState } from 'react';
import styles from './ResearchShell.module.css';

const sections = [
  { key: 'deals', label: 'Deal directory', href: '/research/seed' },
  { key: 'storylines', label: 'Deal Storylines', href: '/research/storylines/deals' },
  { key: 'compare', label: 'Compare deals', href: '/research/compare' },
  { key: 'evidence', label: 'Evidence search', href: '/research/seed?view=fields' },
];

export default function ResearchShell({ active, children, restricted = false, signedOut = false }) {
  const [signingOut, setSigningOut] = useState(false);
  const [failed, setFailed] = useState(false);

  async function signOut() {
    setSigningOut(true);
    setFailed(false);
    try {
      const response = await fetch('/api/auth/logout', { method: 'POST' });
      if (!response.ok) throw Error('Logout failed');
      window.location.assign('/login');
    } catch {
      setSigningOut(false);
      setFailed(true);
    }
  }

  return <div className={styles.shell} data-research-workspace>
    <a href="#research-content" className={styles.skip}>Skip to research</a>
    <header className={styles.masthead}>
      <div className={styles.bar}>
        <Link prefetch={false} className={styles.brand} href="/">
          Corpus
        </Link>
        <span className={styles.product}>Biotech M&amp;A</span>
        {!restricted && !signedOut && <nav aria-label="Research workspace" className={styles.nav}>
          {sections.map(item => <Link key={item.key} href={item.href} prefetch={false}
            aria-current={active === item.key ? 'page' : undefined}>{item.label}</Link>)}
        </nav>}
        {!signedOut && <button className={styles.exit} type="button" onClick={signOut} disabled={signingOut}>
          {signingOut ? 'Signing out…' : 'Sign out'}
        </button>}
      </div>
    </header>
    {failed && <p role="alert" className={styles.failure}>Sign out failed. Please try again.</p>}
    <div id="research-content" tabIndex={-1} className={styles.content}>{children}</div>
  </div>;
}
