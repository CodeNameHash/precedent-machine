import { useEffect, useState } from 'react';
import Head from 'next/head';
import { useRouter } from 'next/router';
import ResearchShell from '../components/research/ResearchShell';
import styles from '../components/research/ResearchLogin.module.css';
const { safeNextPath } = require('../lib/auth/safe-next-path');

// pages/login.js — the one gate in front of the whole application (see
// middleware.js). Deliberately standalone (noLayout): Layout/TopBar render
// nav to pages that are all behind this same gate, which is a confusing
// thing to show someone who isn't signed in yet.
LoginPage.noLayout = true;

export default function LoginPage() {
  const router = useRouter();
  const [username, setUsername] = useState('ben');
  const [password, setPassword] = useState('');
  const [error, setError] = useState(null);
  const [submitting, setSubmitting] = useState(false);
  const [checkingSession, setCheckingSession] = useState(true);

  const nextPath = router.isReady ? safeNextPath(router.query.next) : '/';

  // Already signed in (e.g. followed a bookmark to /login) -> skip the form.
  useEffect(() => {
    let cancelled = false;
    if (!router.isReady) return undefined;
    fetch('/api/auth/session')
      .then((r) => (r.ok ? r.json() : { authenticated: false }))
      .then((data) => {
        if (cancelled) return;
        if (data && data.authenticated) {
          router.replace(nextPath);
          return;
        }
        setCheckingSession(false);
      })
      .catch(() => {
        if (!cancelled) setCheckingSession(false);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [router.isReady]);

  async function handleSubmit(e) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, password }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error || 'Sign in failed');
        setSubmitting(false);
        return;
      }
      router.replace(nextPath);
    } catch {
      setError('Could not reach the server');
      setSubmitting(false);
    }
  }

  return <ResearchShell signedOut>
    <Head><title>Sign in · Biotech M&amp;A · Corpus</title><meta name="robots" content="noindex,nofollow" /></Head>
    <main className={styles.main}>
      <div className={styles.panel}>
        <h1>Sign in</h1>
        <p className={styles.intro}>{nextPath.startsWith('/research/') ? 'Access the private biotech research workspace.' : 'Access your private Corpus workspace.'}</p>
        {checkingSession ? <p role="status">Checking session…</p> :
          <form onSubmit={handleSubmit}>
            <label htmlFor="username">Username</label>
            <input id="username" name="username" type="text" autoComplete="username" value={username}
              onChange={event => setUsername(event.target.value)} />
            <label htmlFor="password">Password</label>
            <input id="password" name="password" type="password" autoComplete="current-password" autoFocus
              value={password} onChange={event => setPassword(event.target.value)} />
            {error && <p className={styles.error} role="alert">{error}</p>}
            <button type="submit" disabled={submitting || !password}>{submitting ? 'Signing in…' : 'Sign in'}</button>
          </form>}
      </div>
    </main>
  </ResearchShell>;
}
