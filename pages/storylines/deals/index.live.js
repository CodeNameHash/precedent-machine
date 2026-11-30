import Head from 'next/head';
import ProductNavigation from '../../../storylines/components/chrome/ProductNavigation';
import CompletedDealLibrary from '../../../storylines/components/storylines/CompletedDealLibrary';

export async function getServerSideProps(context) {
  return require('../../../lib/research/storyline-global').loadPage(context, 'deals');
}

export default function Deals({ catalogue, earlier }) {
  return <><Head><title>Deals | Deal Storylines</title></Head><ProductNavigation pathname="/storylines/deals" privateTools />
    {earlier ? <main style={{minHeight:'100vh',padding:32}}><h1>Deals</h1>
      <p>Saved evaluation results. Drafts are not reviewed precedent.</p><p>No verified saved deals are available.</p>
      <a href="/storylines/deals">Open the deal library</a></main> : <CompletedDealLibrary catalogue={catalogue} />}</>;
}
