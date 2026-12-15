import React from 'react';
import Head from 'next/head';
import ResearchShell from '../../components/research/ResearchShell';
import { CompanyAccessRequired } from '../../components/research/native/storylines/storylines/CompanyProfiles';
import { DealTermsSearch } from '../../components/research/native/storylines/storylines/DealTerms';

export async function getServerSideProps(context) {
  const { nativeAgreementWorkspace } = require('../../lib/research/native-agreement-workspace');
  return require('../../lib/research/storyline-global').loadPage(context, 'terms/index', nativeAgreementWorkspace);
}

export default function TermsSearchPage({ authenticationRequired = false, ...props }) {
  return <ResearchShell active="terms"><Head><title>Agreement wording · Corpus</title><meta name="robots" content="noindex,nofollow" /></Head>
    {authenticationRequired ? <CompanyAccessRequired /> : <DealTermsSearch {...props} />}</ResearchShell>;
}

TermsSearchPage.noLayout = true;
