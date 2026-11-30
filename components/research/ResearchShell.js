import Link from 'next/link';
import { useState } from 'react';
import styles from './ResearchShell.module.css';

const sections = [
  { key: 'deals', label: 'Deal directory', href: '/research/seed' },
  { key: 'companies', label: 'Companies', href: '/research/companies' },
  { key: 'compare', label: 'Compare deals', href: '/research/compare' },
  { key: 'search', label: 'Search', href: '/research/seed?view=fields' },
];

export default function ResearchShell({ active, children, restricted = false, signedOut = false }) {
  const [signingOut, setSigningOut] = useState(false);
  const [failed, setFailed] = useState(false);

  const searchTools = [
    {key:'evidence',label:'Field evidence',href:'/research/seed?view=fields'},
    {key:'processSearch',label:'Process search',href:'/research/process-search'},
    {key:'terms',label:'Agreement wording',href:'/research/terms'},
  ];
  const searching = searchTools.some(tool => tool.key === active);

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
        <Link prefetch={false} className={styles.brand} href="/research/seed">
          Corpus
        </Link>
        <span className={styles.product}>Biotech M&amp;A</span>
        {!restricted && !signedOut && <nav aria-label="Research workspace" className={styles.nav}>
          {sections.map(item => <Link key={item.key} href={item.href} prefetch={false}
            aria-current={active === item.key || (item.key === 'search' && searching) ? 'page' : undefined}>{item.label}</Link>)}
        </nav>}
        {!signedOut && <button className={styles.exit} type="button" onClick={signOut} disabled={signingOut}>
          {signingOut ? 'Signing out…' : 'Sign out'}
        </button>}
      </div>
    </header>
    {searching && !restricted && !signedOut && <nav className={styles.searchTools} aria-label="Search collections">
      {searchTools.map(tool => <Link key={tool.key} href={tool.href} prefetch={false}
        aria-current={tool.key===active?'page':undefined}>{tool.label}</Link>)}
    </nav>}
    {failed && <p role="alert" className={styles.failure}>Sign out failed. Please try again.</p>}
    <div id="research-content" tabIndex={-1} className={styles.content}>{children}</div>
  </div>;
}
