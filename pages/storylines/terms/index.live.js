import React from 'react';
import Head from 'next/head';
import ProductNavigation from '../../../storylines/components/chrome/ProductNavigation';
import { CompanyAccessRequired } from '../../../storylines/components/storylines/CompanyProfiles';
import { DealTermsSearch } from '../../../storylines/components/storylines/DealTerms';

export async function getServerSideProps(context) {
  return require('../../../lib/research/storyline-global').loadPage(context, 'terms/index');
}

export default function TermsSearchPage({ authenticationRequired = false, ...props }) {
  return <><Head><title>Agreement wording | Deal Storylines</title><meta name="robots" content="noindex,nofollow" /></Head>
    <ProductNavigation pathname="/storylines/terms" privateTools />
    {authenticationRequired ? <CompanyAccessRequired /> : <DealTermsSearch {...props} />}</>;
}
