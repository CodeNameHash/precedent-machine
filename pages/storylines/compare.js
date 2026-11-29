import Head from 'next/head';
import comparison from '../../storylines/components/storylines/OrdinaryAnalysisComparison.js';
import styles from '../../storylines/components/storylines/OrdinaryAnalysisSearch.module.css';
import route from '../../storylines/lib/server/ordinary-analysis-comparison-route.js';
import ProductNavigation from '../../storylines/components/chrome/ProductNavigation.js';

export default function StorylineComparisonPage({ initialAvailability, authenticationRequired }) {
  return <>
    <Head><title>Compare reviewed deal histories</title></Head>
    <ProductNavigation pathname="/storylines/compare" privateTools />
    {authenticationRequired
      ? <main className={styles.shell}><h1>Reviewer access required</h1>
        <p>Reload this page with the saved review credentials.</p></main>
      : <comparison.OrdinaryAnalysisComparison styles={styles}
        initialAvailability={initialAvailability} />}
  </>;
}

export async function getServerSideProps({ req, res }) {
  return route.loadOrdinaryAnalysisComparisonPage({ req, res, env: process.env });
}
