import React from 'react';
import Head from 'next/head';
import ProductNavigation from '../../../../components/research/native/storylines/chrome/ProductNavigation';
import { CompanyDetail, CompanyAccessRequired } from '../../../../components/research/native/storylines/storylines/CompanyProfiles';

export async function getServerSideProps(context) {
  return require('../../../../lib/research/storyline-global').loadPage(context, 'companies/[companyId]');
}

export default function CompanyPage({ company, authenticationRequired = false }) {
  return <><Head><title>{`${company?.name || 'Company'} | Deal Storylines`}</title><meta name="robots" content="noindex,nofollow" /></Head>
    <ProductNavigation pathname="/research/storylines/companies/[companyId]" privateTools />
    {authenticationRequired ? <CompanyAccessRequired /> : <CompanyDetail company={company} />}</>;
}

CompanyPage.noLayout = true;
