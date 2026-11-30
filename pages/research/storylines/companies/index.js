import React from 'react';
import Head from 'next/head';
import ProductNavigation from '../../../../components/research/native/storylines/chrome/ProductNavigation';
import { CompanyIndex, CompanyAccessRequired } from '../../../../components/research/native/storylines/storylines/CompanyProfiles';

export async function getServerSideProps(context) {
  return require('../../../../lib/research/storyline-global').loadPage(context, 'companies/index');
}

export default function CompaniesPage({ catalogue, authenticationRequired = false }) {
  return <><Head><title>Companies | Deal Storylines</title><meta name="robots" content="noindex,nofollow" /></Head>
    <ProductNavigation pathname="/research/storylines/companies" privateTools />
    {authenticationRequired ? <CompanyAccessRequired /> : <CompanyIndex catalogue={catalogue} />}</>;
}

CompaniesPage.noLayout = true;
