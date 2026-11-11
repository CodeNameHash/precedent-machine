import React from 'react';
import Head from 'next/head';
import ProductNavigation from '../../../components/chrome/ProductNavigation';
import { CompanyIndex, CompanyAccessRequired } from '../../../components/storylines/CompanyProfiles';

export async function getServerSideProps(context) {
  return require('../../../lib/server/completed-company-profiles').loadCompaniesPage(context, {
    profilesLoader: require('../../../lib/server/deal-terms-product').loadUnifiedCompanyProfiles });
}

export default function CompaniesPage({ catalogue, authenticationRequired = false }) {
  return <><Head><title>Companies | Deal Storylines</title><meta name="robots" content="noindex,nofollow" /></Head>
    <ProductNavigation pathname="/storylines/companies" privateTools />
    {authenticationRequired ? <CompanyAccessRequired /> : <CompanyIndex catalogue={catalogue} />}</>;
}
