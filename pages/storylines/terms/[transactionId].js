import React from 'react';
import Head from 'next/head';
import ProductNavigation from '../../../components/chrome/ProductNavigation';
import { CompanyAccessRequired } from '../../../components/storylines/CompanyProfiles';
import { DealTermsReader } from '../../../components/storylines/DealTerms';

export async function getServerSideProps(context) {
  return require('../../../lib/server/deal-terms-product').loadTermsPage(context);
}

export default function TermsPage({ authenticationRequired = false, deal }) {
  return <><Head><title>{`${deal?.label || 'Agreement terms'} | Deal Storylines`}</title><meta name="robots" content="noindex,nofollow" /></Head>
    <ProductNavigation pathname="/storylines/terms/[transactionId]" privateTools />
    {authenticationRequired ? <CompanyAccessRequired /> : <DealTermsReader deal={deal} />}</>;
}
