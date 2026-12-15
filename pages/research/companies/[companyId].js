import React from 'react';
import Head from 'next/head';
import ResearchShell from '../../../components/research/ResearchShell';
import { CompanyDetail, CompanyAccessRequired } from '../../../storylines/components/storylines/CompanyProfiles';
import { ResearchLibrary } from '../../../components/research/research-library';

export async function getServerSideProps(context) {
  return require('../../../lib/research/storyline-global').loadPage(context, 'companies/[companyId]');
}

export default function CompanyPage({ company, authenticationRequired = false }) {
  return <ResearchShell active="companies"><Head><title>{`${company?.name || 'Company'} · Corpus`}</title><meta name="robots" content="noindex,nofollow" /></Head>
    <ResearchLibrary>{authenticationRequired ? <CompanyAccessRequired /> : <CompanyDetail company={company} />}</ResearchLibrary></ResearchShell>;
}

CompanyPage.noLayout = true;
