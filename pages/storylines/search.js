import Head from 'next/head';
import search from '../../storylines/components/storylines/OrdinaryAnalysisSearch.js';
import styles from '../../storylines/components/storylines/OrdinaryAnalysisSearch.module.css';
import route from '../../storylines/lib/server/ordinary-analysis-search-route.js';
import ProductNavigation from '../../storylines/components/chrome/ProductNavigation.js';

export default function StorylineSearchPage({ initialCatalogue, authenticationRequired }) {
  return <>
    <Head><title>Search saved deal histories</title></Head>
    <ProductNavigation pathname="/storylines/search" privateTools />
    {authenticationRequired
      ? <main className={styles.shell}><h1>Reviewer access required</h1>
        <p>Reload this page with the saved review credentials.</p></main>
      : <search.OrdinaryAnalysisSearch styles={styles} initialCatalogue={initialCatalogue} />}
  </>;
}

export async function getServerSideProps({ req, res }) {
  return route.loadOrdinaryAnalysisSearchPage({ req, res, env: process.env });
}
