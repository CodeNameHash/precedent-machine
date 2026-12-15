import React from "react";
import Head from "next/head";
import Link from "next/link";
import dynamic from "next/dynamic";
import { ScopedSaleProcessView, scopedSaleProcessViewKey } from "@/components/storylines/ScopedSaleProcessView";
import ProductNavigation from "@/components/chrome/ProductNavigation";
import { LawyerReadingAccount } from "@/components/storylines/LawyerReadingAccount";
import { restoreReadingDraft, restoreReadingPreview } from "@/lib/storylines/reading-page-payload";
import { CombinedReadingSearch } from "@/components/storylines/CombinedReadingSearch";
import lawyerReadingStyles from "@/components/storylines/prototype/EventConcepts.module.css";
import lawyerDetailStyles from "@/components/storylines/LawyerEventDetails.module.css";
import lawyerSearchStyles from "@/components/storylines/CombinedReadingSearch.module.css";

const LegacyStorylinesDealPage = dynamic(
  () => import("@/components/merger/LegacyStorylinesDealPage"), { ssr: true }
);

export async function getServerSideProps(context) {
  const { params, query } = context;
  const { resolveRegisteredCombinedReadingPage } = require("@/lib/server/registered-combined-reading-page");
  const registered = await resolveRegisteredCombinedReadingPage(context);
  if (registered) return require('@/lib/server/deal-terms-product').attachTermsToReading(registered, params.dealId, { env: process.env });
  const { resolveSaleProcessReadScopePage } = require("@/lib/server/sale-process-read-scope-page");
  const scoped = await resolveSaleProcessReadScopePage(context);
  if (scoped) return scoped;
  // Live v5 ledger, server-side only (lib/server/env.js parses .env.local and
  // refuses any project ref but ngbhshfsnghfwsoemshf).
  const { loadMergerBrief } = require("@/lib/server/merger-brief-adapter");
  const deal = await loadMergerBrief(params.dealId);
  if (!deal) return { notFound: true };

  // The banner's release stamp — resolved dynamically, never hardcoded, so it
  // tracks whichever release the publisher most recently cut.
  let release = null;
  try {
    const { getServerClient } = require("@/lib/server/data-layer");
    const { resolveLatestReleaseStamp } = require("@/lib/storylines/release-stamp");
    release = await resolveLatestReleaseStamp(getServerClient());
  } catch (_) {
    release = null;
  }

  // Additive-only: our L2 plumbing strip. Never let its absence or failure
  // block the production-fidelity brief above it from rendering.
  let plumbing = null;
  try {
    const { loadDealPage } = require("@/lib/server/deal-page-data");
    const page = Number.parseInt(query.page, 10) > 0 ? Number.parseInt(query.page, 10) : 1;
    const result = await loadDealPage(params.dealId, { page });
    if (result.found) {
      plumbing = {
        coverage: result.coverage,
        inspectorVms: result.inspectorVms,
        actionList: result.actionList,
        counts: result.counts,
      };
    }
  } catch (err) {
    plumbing = { error: err.message || String(err) };
  }

  return { props: { deal, plumbing, release } };
}

function analysisRecoveryHref(scopedRecovery) {
  if (!scopedRecovery?.jobId) return '/storylines/admin/storyline-analysis';
  const query = new URLSearchParams({ job_id: scopedRecovery.jobId,
    ...(scopedRecovery.storylineReleaseId
      ? { storyline_release_id: scopedRecovery.storylineReleaseId } : {}) });
  return `/storylines/admin/storyline-analysis?${query}`;
}

export default function StorylinesDealPage({ scopedSaleProcess = null,
  scopedUnavailable = null, scopedRecovery = null,
  registeredCombinedReading = null, registeredCombinedUnavailable = null,
  registeredCombinedSearch = null,
  agreementTermsHref = null,
  ...legacy }) {
  if (registeredCombinedUnavailable) return <><ProductNavigation pathname="/storylines/deals/[dealId]" />
    <main className="brf" style={{ minHeight: "100dvh", padding: 24 }}>
    <h1>Combined reading unavailable</h1><p>{registeredCombinedUnavailable}</p>
  </main></>;
  if (registeredCombinedSearch) return <>
    <Head><title>{`Corpus - ${registeredCombinedSearch.dealName}`}</title><meta name="robots" content="noindex,nofollow" /></Head>
    <ProductNavigation pathname="/storylines/deals/[dealId]" privateTools
      dealId={registeredCombinedSearch.metadata.requestContext.transaction_id} />
    <CombinedReadingSearch metadata={registeredCombinedSearch.metadata} agreementTermsHref={agreementTermsHref}
      styles={{...lawyerReadingStyles, ...lawyerSearchStyles}} />
  </>;
  registeredCombinedReading = restoreReadingPreview(registeredCombinedReading);
  if (registeredCombinedReading) return <>
    <Head><title>{`Corpus - ${registeredCombinedReading.dealName}`}</title></Head>
    <ProductNavigation pathname="/storylines/deals/[dealId]" privateTools reading
      dealId={registeredCombinedReading.binding.transaction_id} />
    <LawyerReadingAccount draft={restoreReadingDraft(registeredCombinedReading.draft)} agreementTermsHref={agreementTermsHref}
      presentation={registeredCombinedReading.presentation}
      sourceUnits={registeredCombinedReading.sourceUnits}
      revision={registeredCombinedReading.revision}
      dealName={registeredCombinedReading.dealName}
      hideSearch={registeredCombinedReading.hideSearch}
      styles={lawyerReadingStyles} detailStyles={lawyerDetailStyles}
      persistNotes sourceMode="shared" view={registeredCombinedReading.view}
      initialEventId={registeredCombinedReading.initialEventId}
      viewSelections={registeredCombinedReading.viewSelections}
      viewIssues={registeredCombinedReading.viewIssues}
      demand={registeredCombinedReading.demand}
      route={registeredCombinedReading.route}
      notes={registeredCombinedReading.notes} />
  </>;
  if (scopedUnavailable) return <><ProductNavigation pathname="/storylines/deals/[dealId]" />
    <main className="brf" style={{ minHeight: "100dvh", padding: 24 }}>
    <h1>Sale Process unavailable</h1><p>{scopedUnavailable}</p>
    <Link href={analysisRecoveryHref(scopedRecovery)}>Open saved analysis</Link>
  </main></>;
  if (scopedSaleProcess) return <>
    <Head><title>{`${scopedSaleProcess.displayMetadata?.title || 'Deal account'} | Deal Storylines`}</title></Head>
    <ProductNavigation pathname="/storylines/deals/[dealId]" privateTools
      jobId={scopedSaleProcess.jobId}
      dealId={scopedSaleProcess.initialAccountPage?.transaction_id
        || scopedSaleProcess.scopeView?.transaction_id
        || scopedSaleProcess.initialDraftPage?.result?.transaction_id}
      storylineReleaseId={scopedSaleProcess.storylineReleaseId || null} />
    <ScopedSaleProcessView key={scopedSaleProcessViewKey(scopedSaleProcess)}
    jobId={scopedSaleProcess.jobId}
    storylineReleaseId={scopedSaleProcess.storylineReleaseId || null}
    initialView={scopedSaleProcess.initialView || 'account'}
    displayMetadata={scopedSaleProcess.displayMetadata || null}
    scopeView={scopedSaleProcess.scopeView || null}
    initialDraftPage={scopedSaleProcess.initialDraftPage || null}
    initialReadingPage={scopedSaleProcess.initialReadingPage || null}
    initialBoardMeetingFilters={scopedSaleProcess.initialBoardMeetingFilters || null}
    initialAccountPage={scopedSaleProcess.initialAccountPage || null} />
  </>;
  return <><ProductNavigation pathname="/storylines/deals/[dealId]" />
    <LegacyStorylinesDealPage {...legacy} /></>;
}
