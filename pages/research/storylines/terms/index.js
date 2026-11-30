import React from 'react';
import Head from 'next/head';
import ProductNavigation from '../../../../components/research/native/storylines/chrome/ProductNavigation';
import { CompanyAccessRequired } from '../../../../components/research/native/storylines/storylines/CompanyProfiles';
import { DealTermsSearch } from '../../../../components/research/native/storylines/storylines/DealTerms';

export async function getServerSideProps(context) {
  return require('../../../../lib/research/storyline-global').loadPage(context, 'terms/index');
}

export default function TermsSearchPage({ authenticationRequired = false, ...props }) {
  return <><Head><title>Agreement wording | Deal Storylines</title><meta name="robots" content="noindex,nofollow" /></Head>
    <ProductNavigation pathname="/research/storylines/terms" privateTools />
    {authenticationRequired ? <CompanyAccessRequired /> : <DealTermsSearch {...props} />}</>;
}

TermsSearchPage.noLayout = true;
