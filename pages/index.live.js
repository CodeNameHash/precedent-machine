import Head from 'next/head';
import ResearchShell from '../components/research/ResearchShell';
import styles from '../components/research/BiotechDirectory.module.css';
import { seedAccessStatus } from '../lib/research/seed-access';
import { seedDatabaseConfigured } from '../lib/research/seed-database';

export async function getServerSideProps({ req, res }) {
  res.setHeader('Cache-Control', 'private, no-store');
  const access = await seedAccessStatus(req);
  if (access === 401) return { redirect: { destination: '/login', permanent: false } };
  if (access === 200 && seedDatabaseConfigured()) {
    return { redirect: { destination: '/research/seed', permanent: false } };
  }
  res.statusCode = access === 200 ? 503 : 403;
  return { props: { unavailable: access === 200 } };
}

export default function HomePage({ unavailable }) {
  return <ResearchShell restricted>
    <Head><title>Biotech M&amp;A · Corpus</title><meta name="robots" content="noindex,nofollow" /></Head>
    <main className={styles.restricted}>
      <h1>Biotech M&amp;A research</h1>
      <p>{unavailable ? 'The research database is currently unavailable.' : 'This account does not have access to the private research workspace.'}</p>
    </main>
  </ResearchShell>;
}

HomePage.noLayout = true;
