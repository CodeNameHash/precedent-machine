import React from 'react';
import Head from 'next/head';
import ProductNavigation from '../../../storylines/components/chrome/ProductNavigation';
import { CompanyAccessRequired } from '../../../storylines/components/storylines/CompanyProfiles';
import { DealTermsSearch } from '../../../storylines/components/storylines/DealTerms';

export async function getServerSideProps(context) {
  return require('../../../storylines/lib/server/deal-terms-product').loadTermsPage(context);
}

export default function TermsSearchPage({ authenticationRequired = false, ...props }) {
  return <><Head><title>Agreement wording | Deal Storylines</title><meta name="robots" content="noindex,nofollow" /></Head>
    <ProductNavigation pathname="/storylines/explore" privateTools />
    {authenticationRequired ? <CompanyAccessRequired /> : <DealTermsSearch {...props} />}</>;
}
