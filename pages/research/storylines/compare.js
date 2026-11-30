import Head from 'next/head';
import comparison from '../../../components/research/native/storylines/storylines/OrdinaryAnalysisComparison.js';
import styles from '../../../storylines/components/storylines/OrdinaryAnalysisSearch.module.css';
import ProductNavigation from '../../../components/research/native/storylines/chrome/ProductNavigation.js';

export default function StorylineComparisonPage({ initialAvailability, authenticationRequired }) {
  return <>
    <Head><title>Compare reviewed deal histories</title></Head>
    <ProductNavigation pathname="/research/storylines/compare" privateTools />
    {authenticationRequired
      ? <main className={styles.shell}><h1>Reviewer access required</h1>
        <p>Reload this page with the saved review credentials.</p></main>
      : <comparison.OrdinaryAnalysisComparison styles={styles}
        initialAvailability={initialAvailability} />}
  </>;
}

export async function getServerSideProps(context) {
  return require('../../../lib/research/storyline-global').loadPage(context, 'compare');
}

StorylineComparisonPage.noLayout = true;
