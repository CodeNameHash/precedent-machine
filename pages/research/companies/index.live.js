import React from 'react';
import Head from 'next/head';
import ResearchShell from '../../../components/research/ResearchShell';
import { CompanyIndex, CompanyAccessRequired } from '../../../storylines/components/storylines/CompanyProfiles';

export async function getServerSideProps(context) {
  return require('../../../lib/research/storyline-global').loadPage(context, 'companies/index');
}

export default function CompaniesPage({ catalogue, authenticationRequired = false }) {
  return <ResearchShell active="companies"><Head><title>Companies · Corpus</title><meta name="robots" content="noindex,nofollow" /></Head>
    {authenticationRequired ? <CompanyAccessRequired /> : <CompanyIndex catalogue={catalogue} />}</ResearchShell>;
}
