// The Merger Brief, in the precedent machine's review-page chrome.
//
// History: commit ab3d787 lifted production's Merger Brief here but fed it a
// STATIC export from the pre-rebuild pipeline; 9030294 rewired it to the live
// v5 ledger through lib/server/merger-brief-adapter.js. Ben then reviewed the
// live page (2026-07-26) and gave six items, all handled here or in the
// components/lib this page pulls in:
//
//  1. "Why are there so many entries on metsera without dates" — diagnosed
//     read-only against the ledger. Of Metsera's 22 dateless rows, THREE were
//     degenerate intervals (date_lo === date_hi: the day is already in the
//     database) and one a genuine two-day range; the adapter now places all
//     four. The remaining 18 are genuinely unresolved AND recoverable from the
//     governing "On August 12, 2025, the Board held a meeting…" sentence — a
//     resolver change, not a UI one, so it is written up as a recommendation
//     and not applied here. In the UI they no longer pile up at the end: each
//     is anchored to the day of the nearest preceding dated row in its own
//     filing's narrative order and rendered as one quiet collapsed run.
//  2. "just have Nov 7 appear once" — components/merger/Timeline.jsx groups by
//     day: one date header, the day's events under it in narrative order.
//  3. "Deal REPO should be up next to METsera Inc… make them equally prominent
//     - e.g. Metsera / Pfizer" + "add a banner at the top in the same way" —
//     components/chrome/brief/BriefMasthead.jsx + BriefBanner.jsx, ported from
//     PM's review masthead (components/review-v2/DealHeader.jsx).
//  4. "make it retractable to the right side" — RetractableTray.jsx, which is
//     PM's own sidebar collapse affordance.
//  5. "buttons that appear to let you show more before / after the quote" —
//     components/merger/SpanDisclosure.jsx + /api/storylines/span-context.
//  6. "Don't just say 'Document Executed' say 'Pfizer NDA signed'" —
//     lib/storylines/event-title.js, typed fields only.
//
// The analysis tabs, price chart, metrics and trust strip are unchanged: those
// Ben signed off earlier and they keep production layout fidelity.

import React, { useState, useMemo } from "react";
import Head from "next/head";
import Link from "next/link";
import { BarChart3, Users, AlertTriangle, FileText, Filter, Scale } from "lucide-react";
import BriefMasthead from "@/components/chrome/brief/BriefMasthead";
import { releaseSentence } from "@/components/chrome/brief/BriefBanner";
import RetractableTray from "@/components/chrome/brief/RetractableTray";
import Timeline from "@/components/merger/Timeline";
import CategoryFilter from "@/components/merger/CategoryFilter";
import TabPlaceholder from "@/components/merger/TabPlaceholder";
import MetricsTab from "@/components/merger/MetricsTab";
import PeopleTab from "@/components/merger/PeopleTab";
import ConflictsTab from "@/components/merger/ConflictsTab";
import DocumentsTab from "@/components/merger/DocumentsTab";
import ProcessTab from "@/components/merger/ProcessTab";
import TermsTab from "@/components/merger/TermsTab";
import { categories } from "@/components/merger/categories";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { TrustStrip } from "@/components/chrome/fidelity/TrustStrip";
import { ActionList } from "@/components/storylines/deal/ActionList";
import { ActionInspector } from "@/components/storylines/deal/ActionInspector";
import { usd, pct } from "@/lib/ui/format";
import { format, parseISO } from "date-fns";
import { ScopedSaleProcessView, scopedSaleProcessViewKey } from "@/components/storylines/ScopedSaleProcessView";
import ProductNavigation from "@/components/chrome/ProductNavigation";
import { LawyerReadingAccount } from "@/components/storylines/LawyerReadingAccount";
import { CombinedReadingSearch } from "@/components/storylines/CombinedReadingSearch";
import lawyerReadingStyles from "@/components/storylines/prototype/EventConcepts.module.css";
import lawyerDetailStyles from "@/components/storylines/LawyerEventDetails.module.css";
import lawyerSearchStyles from "@/components/storylines/CombinedReadingSearch.module.css";

/** PM's masthead date voice: "Sep 21, 2025", UTC-pinned so a date-only string
 *  never shifts a day across timezones (DealHeader.jsx does exactly this). */
function briefDate(iso) {
  if (!iso) return null;
  try {
    return format(parseISO(`${iso}T00:00:00Z`), "MMM d, yyyy");
  } catch (_) {
    return iso;
  }
}

export async function getServerSideProps(context) {
  const { params, query } = context;
  const { resolveRegisteredCombinedReadingPage } = require("@/lib/server/registered-combined-reading-page");
  const registered = await resolveRegisteredCombinedReadingPage(context);
  if (registered) return registered;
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

const ALL_TYPES = Object.keys(categories);

const tabClass =
  "inline-flex items-center justify-center gap-1.5 rounded-none px-2 py-2 text-[10px] font-bold uppercase tracking-[0.1em] transition-colors";

function LegacyStorylinesDealPage({ deal, plumbing, release }) {
  const [activeTypes, setActiveTypes] = useState(ALL_TYPES);

  const toggleType = (k) =>
    setActiveTypes((prev) => (prev.includes(k) ? prev.filter((x) => x !== k) : [...prev, k]));

  const events = useMemo(() => deal.events || [], [deal.events]);
  const reviewTray = useMemo(() => deal.reviewTray || [], [deal.reviewTray]);
  const filtered = useMemo(() => events.filter((e) => activeTypes.includes(e.category)), [events, activeTypes]);
  const filteredTray = useMemo(
    () => reviewTray.filter((e) => activeTypes.includes(e.category)),
    [reviewTray, activeTypes]
  );
  const has = {
    metrics: Boolean(deal.metrics && Object.values(deal.metrics).some((v) => v != null)),
    people: Boolean(deal.parties?.length),
    conflicts: Boolean(deal.conflicts?.length || deal.advisorCoverage?.length),
    documents: Boolean(deal.documents?.length || deal.agreements?.length),
    process: Boolean(deal.funnel?.length),
    terms: Boolean(deal.termsEvolution?.terms?.length || deal.termThreads?.length),
  };

  // PM's masthead metric set, with our fields. Anything the v5 ledger does not
  // carry (premium, enterprise value) is simply absent rather than a row of
  // dashes — BriefMasthead drops empty metrics, PM-style.
  const metrics = [
    { label: "Price / share", value: deal.perSharePrice != null ? usd(deal.perSharePrice) : null },
    { label: "Signed", value: briefDate(deal.signingDate) },
    { label: "Days to sign", value: deal.metrics?.daysFirstContactToSigning ?? null, priority: 2 },
    { label: "Bidders", value: deal.metrics?.bidders ?? null, priority: 2 },
    { label: "Premium", value: deal.premium != null ? pct(deal.premium) : null, priority: 3 },
    { label: "Announced", value: briefDate(deal.announcementDate), priority: 3 },
  ];

  return (
    <div className="brf" style={{ minHeight: "100vh" }}>
      <Head>
        <title>{`${deal.target} — Merger Brief`}</title>
      </Head>

      <BriefMasthead
        target={deal.target}
        acquirer={deal.acquirer}
        status={deal.status || null}
        metrics={metrics}
        actions={
          // Ben, 2026-07-27: "put the 'Full background' link in a box directly
          // below Merger Agreement in the top banner."
          <span style={{ display: "inline-flex", flexDirection: "column", gap: 6 }}>
            {deal.pmDealUrl ? (
              <a className="brf-btn" href={deal.pmDealUrl} target="_blank" rel="noreferrer">
                Merger Agreement
              </a>
            ) : (
              <span className="brf-btn is-disabled" title="No Precedent Machine deal page on record">
                Merger Agreement
              </span>
            )}
            <Link href={`/deals/${deal.deal_id}/background`} className="brf-btn">
              Full background
            </Link>
          </span>
        }
      />

      <div className="brf-split">
        <section className="brf-split-main">
          {/* Ben, 2026-07-27: banner sentence, its bar, and the dated/undated
              counts are all gone — the timeline speaks for itself. */}
          <div
            style={{
              display: "flex",
              alignItems: "center",
              padding: "9px 20px",
              borderBottom: "1px solid var(--brf-line)",
            }}
          >
            <span className="brf-label brf-label-9">Background of the merger</span>
          </div>

          <CategoryFilter activeTypes={activeTypes} onToggleType={toggleType} shown={filtered.length} total={events.length} />

          {events.length ? (
            <Timeline
              events={filtered}
              undatedEvents={filteredTray}
              unaffectedPrice={deal.unaffectedPrice ?? deal.metrics?.unaffectedPrice ?? null}
            />
          ) : (
            <div style={{ padding: "56px 20px", textAlign: "center", fontSize: 13, color: "var(--brf-ink-faint)" }}>
              No background events extracted for this deal yet.
            </div>
          )}
        </section>

        <RetractableTray label="Analysis">
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 8,
              padding: "9px 14px",
              borderBottom: "1px solid var(--brf-line)",
            }}
          >
            <span className="brf-label brf-label-9">Analysis</span>
            <Link href={`/deals/${deal.deal_id}`} className="brf-btn brf-btn-quiet" style={{ padding: "5px 9px" }}>
              Classic view
            </Link>
          </div>
          <Tabs defaultValue="metrics">
            <TabsList className="m-3 grid h-auto grid-cols-3 gap-px rounded-none border p-0" style={{ borderColor: "var(--brf-line)", background: "var(--brf-line)" }}>
              <TabsTrigger value="metrics" className={tabClass}><BarChart3 className="h-3.5 w-3.5" />Metrics</TabsTrigger>
              <TabsTrigger value="people" className={tabClass}><Users className="h-3.5 w-3.5" />People</TabsTrigger>
              <TabsTrigger value="conflicts" className={tabClass}><AlertTriangle className="h-3.5 w-3.5" />Conflicts</TabsTrigger>
              <TabsTrigger value="documents" className={tabClass}><FileText className="h-3.5 w-3.5" />Documents</TabsTrigger>
              <TabsTrigger value="process" className={tabClass}><Filter className="h-3.5 w-3.5" />Process</TabsTrigger>
              <TabsTrigger value="terms" className={tabClass}><Scale className="h-3.5 w-3.5" />Terms</TabsTrigger>
            </TabsList>
            <div style={{ paddingBottom: 24 }}>
              <TabsContent value="metrics" className="mt-0">
                {has.metrics ? <MetricsTab deal={deal} /> : <TabPlaceholder tabKey="metrics" deal={deal} />}
              </TabsContent>
              <TabsContent value="people" className="mt-0">
                {has.people ? <PeopleTab deal={deal} /> : <TabPlaceholder tabKey="people" deal={deal} />}
              </TabsContent>
              <TabsContent value="conflicts" className="mt-0">
                {has.conflicts ? <ConflictsTab deal={deal} /> : <TabPlaceholder tabKey="conflicts" deal={deal} />}
              </TabsContent>
              <TabsContent value="documents" className="mt-0">
                {has.documents ? <DocumentsTab deal={deal} /> : <TabPlaceholder tabKey="documents" deal={deal} />}
              </TabsContent>
              <TabsContent value="process" className="mt-0">
                {has.process ? <ProcessTab deal={deal} /> : <TabPlaceholder tabKey="process" deal={deal} />}
              </TabsContent>
              <TabsContent value="terms" className="mt-0">
                {has.terms ? <TermsTab deal={deal} /> : <TabPlaceholder tabKey="terms" deal={deal} />}
              </TabsContent>
            </div>
          </Tabs>
        </RetractableTray>
      </div>

      {plumbing && !plumbing.error ? (
        <details className="brf-quiet-details" style={{ padding: "10px 20px 24px", marginTop: 0 }}>
          <summary>Trust &amp; provenance</summary>
          <div className="brf-quiet-body">
            <TrustStrip coverage={plumbing.coverage} />
            <div style={{ marginTop: 16 }}>
              <ActionList
                dealId={deal.deal_id}
                actionVms={plumbing.actionList.vms}
                page={plumbing.actionList.page}
                pageSize={plumbing.actionList.pageSize}
                total={plumbing.actionList.total}
              />
            </div>
            <div className="mtx-action-inspectors">
              {plumbing.inspectorVms.map((vm) => (
                <ActionInspector vm={vm} key={vm.id} />
              ))}
            </div>
          </div>
        </details>
      ) : null}

      <footer className="brf-footer">
        <p className="brf-label brf-label-9">Deal Repo · For internal review · Privileged &amp; confidential</p>
        <p className="brf-footer-right brf-num">
          {[releaseSentence(release), deal.resolved ? `${deal.resolved.actions} ledger rows` : null]
            .filter(Boolean)
            .join(" · ")}
        </p>
      </footer>
    </div>
  );
}

function analysisRecoveryHref(scopedRecovery) {
  if (!scopedRecovery?.jobId) return '/admin/storyline-analysis';
  const query = new URLSearchParams({ job_id: scopedRecovery.jobId,
    ...(scopedRecovery.storylineReleaseId
      ? { storyline_release_id: scopedRecovery.storylineReleaseId } : {}) });
  return `/admin/storyline-analysis?${query}`;
}

export default function StorylinesDealPage({ scopedSaleProcess = null,
  scopedUnavailable = null, scopedRecovery = null,
  registeredCombinedReading = null, registeredCombinedUnavailable = null,
  registeredCombinedSearch = null,
  ...legacy }) {
  if (registeredCombinedUnavailable) return <><ProductNavigation pathname="/storylines/deals/[dealId]" />
    <main className="brf" style={{ minHeight: "100vh", padding: 24 }}>
    <h1>Combined reading unavailable</h1><p>{registeredCombinedUnavailable}</p>
  </main></>;
  if (registeredCombinedSearch) return <>
    <Head><title>{`Corpus - ${registeredCombinedSearch.dealName}`}</title><meta name="robots" content="noindex,nofollow" /></Head>
    <ProductNavigation pathname="/storylines/deals/[dealId]" privateTools
      dealId={registeredCombinedSearch.metadata.requestContext.transaction_id} />
    <CombinedReadingSearch metadata={registeredCombinedSearch.metadata}
      styles={{...lawyerReadingStyles, ...lawyerSearchStyles}} />
  </>;
  if (registeredCombinedReading) return <>
    <Head><title>{`Corpus - ${registeredCombinedReading.dealName}`}</title></Head>
    <ProductNavigation pathname="/storylines/deals/[dealId]" privateTools reading
      dealId={registeredCombinedReading.binding.transaction_id} />
    <LawyerReadingAccount draft={registeredCombinedReading.draft}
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
    <main className="brf" style={{ minHeight: "100vh", padding: 24 }}>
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
