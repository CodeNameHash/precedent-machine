import React from 'react';
import Head from 'next/head';
import ResearchShell from '../../../components/research/ResearchShell';
import { CompanyIndex, CompanyAccessRequired } from '../../../storylines/components/storylines/CompanyProfiles';
import { ResearchLibrary } from '../../../components/research/research-library';

export async function getServerSideProps(context) {
  return require('../../../lib/research/storyline-global').loadPage(context, 'companies/index');
}

export default function CompaniesPage({ catalogue, authenticationRequired = false }) {
  return <ResearchShell active="companies"><Head><title>Companies · Corpus</title><meta name="robots" content="noindex,nofollow" /></Head>
    <ResearchLibrary>{authenticationRequired ? <CompanyAccessRequired /> : <CompanyIndex catalogue={catalogue} />}</ResearchLibrary></ResearchShell>;
}

CompaniesPage.noLayout = true;
