// Ben 2026-07-26 (urgent scope expansion, verbatim): "It should look like
// this - https://deal-storylines.vercel.app/deals/885edae5-49e8-464a-9f33-
// edd229119d7c - but just with updated data." Production's Merger Brief
// (pages/deals/[dealId].js + components/merger/*) is lifted wholesale here —
// same DealHeader/Timeline/CategoryFilter/Tabs markup, same classes — fed by
// getDealObject() (lib/ui/deal-objects.js, the same committed deal-objects
// export /deals/[dealId] reads, exports/deal-objects.json — already the
// updated 12-deal corpus, so no data-mapping layer was needed here; the
// events/metrics/parties/conflicts/documents/funnel/termsEvolution shapes
// production's components consume are already what that export carries).
//
// Our L2 plumbing (actions/tracks/deal_facts via lib/server/deal-page-data.js)
// is additive, not a replacement: it renders as a subordinate "Trust &
// provenance" strip below the lifted brief — TrustStrip + the paginated
// ActionList + ActionInspector panels (CSS :target, zero client JS) — so the
// new evidence-tier capability stays reachable without touching production's
// visual design. If L2 has no row for this deal id, the strip is quietly
// omitted rather than showing an error on top of a working page.
//
// Price trajectory chart (components/merger/PriceTrajectoryChart.jsx): per
// Ben's follow-up, all in-chart text (exclusivity band labels, CVR-cap
// labels, exit labels, the chart Legend, the caption paragraph) was removed;
// only the X/Y axis tick labels remain.

import React, { useState, useMemo } from "react";
import Head from "next/head";
import Link from "next/link";
import { Maximize2, Minimize2, BarChart3, Users, AlertTriangle, FileText, Filter, Scale, ArrowRight } from "lucide-react";
import DealHeader from "@/components/merger/DealHeader";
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

export async function getServerSideProps({ params, query }) {
  const { getDealObject } = require("@/lib/ui/deal-objects");
  const deal = getDealObject(params.dealId);
  if (!deal) return { notFound: true };

  // Additive-only: our L2 plumbing strip. Never let its absence or failure
  // block the production-fidelity brief above it from rendering.
  let plumbing = null;
  try {
    const { loadDealPage } = require("@/lib/server/deal-page-data");
    const page = Number.parseInt(query.page, 10) > 0 ? Number.parseInt(query.page, 10) : 1;
    const result = await loadDealPage(params.dealId, { page });
    if (result.found) {
      const { trackById, ...tracksVm } = result.tracksVm;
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

  return { props: { deal, plumbing } };
}

const ALL_TYPES = Object.keys(categories);

const tabClass =
  "inline-flex items-center justify-center gap-1.5 rounded-none bg-background px-2 py-2 font-body text-[11px] font-semibold uppercase tracking-wide text-muted-foreground transition-colors hover:text-foreground data-[state=active]:bg-foreground data-[state=active]:text-background data-[state=active]:shadow-none";

export default function StorylinesDealPage({ deal, plumbing }) {
  const [activeTypes, setActiveTypes] = useState(ALL_TYPES);
  const [expanded, setExpanded] = useState(false);

  const toggleType = (k) =>
    setActiveTypes((prev) => (prev.includes(k) ? prev.filter((x) => x !== k) : [...prev, k]));

  const events = useMemo(() => deal.events || [], [deal.events]);
  const dated = useMemo(
    () => events.filter((e) => (e.dateKind ? e.dateKind !== "unresolved" : e.date != null)),
    [events]
  );
  const undated = useMemo(
    () => events.filter((e) => (e.dateKind ? e.dateKind === "unresolved" : e.date == null)),
    [events]
  );
  const filtered = useMemo(
    () => dated.filter((e) => activeTypes.includes(e.category)),
    [dated, activeTypes]
  );
  const filteredUndated = useMemo(
    () => undated.filter((e) => activeTypes.includes(e.category)),
    [undated, activeTypes]
  );

  const has = {
    metrics: Boolean(deal.metrics && Object.values(deal.metrics).some((v) => v != null)),
    people: Boolean(deal.parties?.length),
    conflicts: Boolean(deal.conflicts?.length || deal.advisorCoverage?.length),
    documents: Boolean(deal.documents?.length),
    process: Boolean(deal.funnel?.length),
    terms: Boolean(deal.termsEvolution?.terms?.length),
  };

  return (
    <div className="min-h-screen bg-background">
      <Head>
        <title>{`${deal.target} — Merger Brief`}</title>
      </Head>
      <DealHeader deal={deal} />
      <div className="mx-auto max-w-[1400px]">
        <div className={expanded ? "block" : "lg:grid lg:grid-cols-[1.35fr_1fr]"}>
          {!expanded && (
            <section className="min-w-0 border-b border-foreground/15 lg:border-b-0 lg:border-r">
              <div className="flex h-9 items-center justify-between border-b border-foreground/15 px-5">
                <span className="flex items-center gap-3">
                  <span className="font-body text-[10px] font-bold uppercase tracking-[0.2em] text-brand">Background of the Merger</span>
                  <Link
                    href={`/storylines/deals/${deal.deal_id}/background`}
                    className="inline-flex items-center gap-1 font-body text-[10px] font-bold uppercase tracking-wide text-muted-foreground transition-colors hover:text-brand"
                  >
                    Full background <ArrowRight className="h-3 w-3" />
                  </Link>
                </span>
                <span className="font-body text-[10px] tabular-nums text-muted-foreground">{events.length} events</span>
              </div>
              <CategoryFilter
                activeTypes={activeTypes}
                onToggleType={toggleType}
                shown={filtered.length}
                total={events.length}
              />
              {events.length ? (
                <Timeline
                  events={filtered}
                  undatedEvents={filteredUndated}
                  unaffectedPrice={deal.unaffectedPrice ?? deal.metrics?.unaffectedPrice ?? null}
                />
              ) : (
                <div className="px-5 py-16 text-center font-body text-sm text-muted-foreground">
                  No background events extracted for this deal yet.
                </div>
              )}
            </section>
          )}

          <section className={expanded ? "min-w-0" : "min-w-0 lg:sticky lg:top-[88px] lg:h-[calc(100vh-88px)] lg:overflow-hidden"}>
            <div className="flex items-center justify-between border-b border-foreground/15 px-5 py-2.5">
              <span className="font-body text-[10px] font-bold uppercase tracking-[0.2em] text-brand">Analysis</span>
              <div className="flex items-center gap-2">
                <Link
                  href={`/deals/${deal.deal_id}`}
                  className="inline-flex items-center gap-1.5 border border-foreground/25 px-2 py-1 font-body text-[10px] font-semibold uppercase tracking-wide text-muted-foreground transition-colors hover:text-foreground"
                >
                  Classic view
                </Link>
                <button
                  type="button"
                  onClick={() => setExpanded((e) => !e)}
                  className="inline-flex items-center gap-1.5 border border-foreground/25 px-2 py-1 font-body text-[10px] font-semibold uppercase tracking-wide text-foreground transition-colors hover:bg-foreground hover:text-background"
                >
                  {expanded ? <Minimize2 className="h-3 w-3" /> : <Maximize2 className="h-3 w-3" />}
                  {expanded ? "Collapse" : "Expand"}
                </button>
              </div>
            </div>
            <Tabs defaultValue="metrics" className={expanded ? "" : "flex h-full flex-col"}>
              <TabsList className="m-3 grid h-auto grid-cols-3 gap-px rounded-none border border-foreground/15 bg-foreground/15 p-0">
                <TabsTrigger value="metrics" className={tabClass}><BarChart3 className="h-3.5 w-3.5" />Metrics</TabsTrigger>
                <TabsTrigger value="people" className={tabClass}><Users className="h-3.5 w-3.5" />People</TabsTrigger>
                <TabsTrigger value="conflicts" className={tabClass}><AlertTriangle className="h-3.5 w-3.5" />Conflicts</TabsTrigger>
                <TabsTrigger value="documents" className={tabClass}><FileText className="h-3.5 w-3.5" />Documents</TabsTrigger>
                <TabsTrigger value="process" className={tabClass}><Filter className="h-3.5 w-3.5" />Process</TabsTrigger>
                <TabsTrigger value="terms" className={tabClass}><Scale className="h-3.5 w-3.5" />Terms</TabsTrigger>
              </TabsList>
              <div className={expanded ? "pb-6" : "overflow-y-auto overflow-x-hidden pb-6 lg:flex-1 min-w-0"}>
                <TabsContent value="metrics" className="mt-0">
                  {has.metrics ? <MetricsTab deal={deal} wide={expanded} /> : <TabPlaceholder tabKey="metrics" deal={deal} />}
                </TabsContent>
                <TabsContent value="people" className="mt-0">
                  {has.people ? <PeopleTab deal={deal} wide={expanded} /> : <TabPlaceholder tabKey="people" deal={deal} />}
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
          </section>
        </div>
      </div>

      {plumbing && !plumbing.error ? (
        <div className="border-t border-foreground/15 bg-muted/10 px-5 py-6">
          <div className="mx-auto max-w-[1400px]">
            <p className="mb-3 font-body text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
              Trust &amp; provenance (L2 plumbing)
            </p>
            <TrustStrip coverage={plumbing.coverage} />
            <div className="mt-4">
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
        </div>
      ) : null}
    </div>
  );
}
