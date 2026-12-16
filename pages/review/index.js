import { useEffect, useState } from 'react';
import Head from 'next/head';
import Link from 'next/link';
import { useRouter } from 'next/router';
import { useSessionUser } from '../../lib/useSessionUser';
import ResearchShell from '../../components/research/ResearchShell';
import ProductIntakePanel from '../../components/product/ProductIntakePanel';
import styles from '../../components/product/ReviewIndex.module.css';

// The product's run list (work package 53, plan finding (288)): the page a
// reviewer lands on. It lists the runs this actor may open — newest first —
// with the two places a run is read: the review workspace and the lawyer
// preview. It sits in the research workspace's shell, like every other page
// the owner release serves (Ben, 2026-12-16: "that page isn't formatted like
// rest of site").
const STATUS_LABEL = {
  QUEUED: 'Queued',
  RUNNING: 'Running',
  READY: 'Ready',
  PARTIAL: 'Partly analysed',
  FAILED: 'Failed',
};

function formatDate(value) {
  if (!value) return '';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

/** The agreement a run belongs to, from the URL the row carries. */
function runLabel(run) {
  const url = String(run.retrieval_url || '');
  const file = url.split('/').pop();
  if (file) return file.replace(/[-_]/g, ' ');
  return String(run.run_id || '').slice(0, 8);
}

export default function ReviewIndex() {
  const router = useRouter();
  // Operations, for the owner only (work package 53): a reviewer account that
  // is not the owner reads the index, a deal and a comparison, never the
  // queue or the release.
  const session = useSessionUser();
  useEffect(() => {
    if (!session.loading && !session.admin) router.replace('/');
  }, [router, session.admin, session.loading]);
  const [runs, setRuns] = useState(null);
  const [error, setError] = useState(null);

  useEffect(() => {
    if (!session.admin) return undefined;
    let cancelled = false;
    fetch('/api/product/runs', { headers: { accept: 'application/json' } })
      .then((response) => (response.ok ? response.json() : Promise.reject(new Error(String(response.status)))))
      .then((body) => { if (!cancelled) setRuns(body.runs || []); })
      .catch((failure) => { if (!cancelled) { setRuns([]); setError(failure.message); } });
    return () => { cancelled = true; };
  }, [session.admin]);

  return (
    <ResearchShell>
      <Head><title>Review agreements · Corpus</title><meta name="robots" content="noindex,nofollow" /></Head>
      <main className={styles.page}>
        <header className={styles.header}>
          <h1>Review agreements</h1>
          <p>
            Start a run from an SEC exhibit, then read its facts, provisions and coverage in the review workspace, or read it as a lawyer would on the provisions page.
          </p>
        </header>

        <ProductIntakePanel />

        <section className={styles.section} aria-labelledby="runs-heading">
          <div className={styles.sectionHead}>
            <h2 id="runs-heading">Runs</h2>
            {runs && runs.length > 0 ? <span className={styles.count}>{runs.length} {runs.length === 1 ? 'run' : 'runs'}</span> : null}
          </div>

          {runs === null ? <p className={styles.loading}>Loading runs…</p> : null}
          {error ? <p role="alert" className={styles.error}>The run list could not be read ({error}).</p> : null}
          {runs && runs.length === 0 && !error ? (
            <p className={styles.empty}>No runs yet. Submit an agreement above; it appears here once the intake has created it.</p>
          ) : null}
          {runs && runs.length > 0 ? (
            <ul className={styles.runs}>
              {runs.map((run) => (
                <li key={run.run_id} className={styles.run}>
                  <div>
                    <h3>
                      {runLabel(run)}
                      <span className={styles.status} data-status={run.status}>{STATUS_LABEL[run.status] || run.status || 'Run'}</span>
                    </h3>
                    <div className={styles.meta}>
                      <span>{formatDate(run.created_at)}</span>
                      {run.stage ? <span>{run.stage}</span> : null}
                      {run.source_generation ? <span>generation {run.source_generation}</span> : null}
                      {run.model_config?.provider_id ? <span>{run.model_config.provider_id}</span> : null}
                    </div>
                  </div>
                  <div className={styles.links}>
                    <Link prefetch={false} href={`/review/product/${run.run_id}`}>Review</Link>
                    <Link prefetch={false} href={`/review/product/${run.run_id}/provisions`}>Provisions</Link>
                  </div>
                </li>
              ))}
            </ul>
          ) : null}
        </section>
      </main>
    </ResearchShell>
  );
}

// The research shell is the page's whole chrome, also in the mixed
// application (pages/_app.js), which would otherwise wrap it in its legacy Layout.
ReviewIndex.noLayout = true;
