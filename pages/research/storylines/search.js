import Head from 'next/head';
import search from '../../../components/research/native/storylines/storylines/OrdinaryAnalysisSearch.js';
import styles from '../../../storylines/components/storylines/OrdinaryAnalysisSearch.module.css';
import ProductNavigation from '../../../components/research/native/storylines/chrome/ProductNavigation.js';

export default function StorylineSearchPage({ initialCatalogue, authenticationRequired }) {
  return <>
    <Head><title>Search saved deal histories</title></Head>
    <ProductNavigation pathname="/research/storylines/search" privateTools />
    {authenticationRequired
      ? <main className={styles.shell}><h1>Reviewer access required</h1>
        <p>Reload this page with the saved review credentials.</p></main>
      : <search.OrdinaryAnalysisSearch styles={styles} initialCatalogue={initialCatalogue} />}
  </>;
}

export async function getServerSideProps(context) {
  return require('../../../lib/research/storyline-global').loadPage(context, 'search');
}

StorylineSearchPage.noLayout = true;
