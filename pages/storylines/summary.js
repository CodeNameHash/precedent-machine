import Head from 'next/head';
import ProductNavigation from '../../storylines/components/chrome/ProductNavigation.js';
import view from '../../storylines/components/storylines/SavedNarrative.js';
import route from '../../storylines/lib/server/saved-narrative-page.js';
import styles from './summary.module.css';

export default function SavedSummaryPage({ narrative, authenticationRequired }) {
  return <>
    <Head><title>Corpus | Summary draft</title></Head>
    <ProductNavigation pathname="/storylines/summary" privateTools />
    <div className={styles.shell}>
      {authenticationRequired ? <h1>Reviewer access required</h1>
        : <view.SavedNarrative narrative={narrative} />}
    </div>
  </>;
}

export async function getServerSideProps({ req, res, query }) {
  return route.loadSavedNarrativePage({ req, res, query });
}
