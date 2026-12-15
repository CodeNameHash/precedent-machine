import Head from 'next/head';
import Link from 'next/link';
import ResearchShell from '../components/research/ResearchShell';
import styles from '../components/research/BiotechDirectory.module.css';

// Middleware sends a signed-out visitor to /login before any route resolves,
// so only a signed-in reader sees this page. It keeps the masthead so a
// mistyped or retired address is one click from the directory.
export default function NotFoundPage() {
  return <ResearchShell>
    <Head><title>Page not found · Corpus</title><meta name="robots" content="noindex,nofollow" /></Head>
    <main className={styles.restricted}>
      <h1>Page not found</h1>
      <p>This address does not match a page in the research workspace. <Link href="/research/seed">Open the deal directory</Link>.</p>
    </main>
  </ResearchShell>;
}

NotFoundPage.noLayout = true;
