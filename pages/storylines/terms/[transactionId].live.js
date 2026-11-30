import React from 'react';
import Head from 'next/head';
import ProductNavigation from '../../../storylines/components/chrome/ProductNavigation';
import { CompanyAccessRequired } from '../../../storylines/components/storylines/CompanyProfiles';
import { DealTermsReader } from '../../../storylines/components/storylines/DealTerms';

export async function getServerSideProps(context) {
  return require('../../../lib/research/storyline-global').loadPage(context, 'terms/[transactionId]');
}

export default function TermsPage({ authenticationRequired = false, deal }) {
  return <><Head><title>{`${deal?.label || 'Agreement terms'} | Deal Storylines`}</title><meta name="robots" content="noindex,nofollow" /></Head>
    <ProductNavigation pathname="/storylines/terms/[transactionId]" privateTools />
    {authenticationRequired ? <CompanyAccessRequired /> : <DealTermsReader deal={deal} />}</>;
}
