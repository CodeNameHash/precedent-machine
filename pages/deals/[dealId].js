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

export async function getServerSideProps({ params, query }) {
  // Old WP6 deep links: /deals/<id>?tab=background&event=<id>#mk-<id>.
  // The fragment survives the redirect; forward the event param.
  if (query.tab === "background") {
    const event = typeof query.event === "string" ? `?event=${encodeURIComponent(query.event)}` : "";
    return { redirect: { destination: `/deals/${params.dealId}/background${event}`, permanent: false } };
  }
  const { getDealObject } = require("../../lib/ui/deal-objects");
  const deal = getDealObject(params.dealId);
  if (!deal) return { notFound: true };
  return { props: { deal } };
}

const ALL_TYPES = Object.keys(categories);

const tabClass =
  "inline-flex items-center justify-center gap-1.5 rounded-none bg-background px-2 py-2 font-body text-[11px] font-semibold uppercase tracking-wide text-muted-foreground transition-colors hover:text-foreground data-[state=active]:bg-foreground data-[state=active]:text-background data-[state=active]:shadow-none";

export default function DealAnalysis({ deal }) {
  const [activeTypes, setActiveTypes] = useState(ALL_TYPES);
  const [expanded, setExpanded] = useState(false);

  const toggleType = (k) =>
    setActiveTypes((prev) => (prev.includes(k) ? prev.filter((x) => x !== k) : [...prev, k]));

  const events = useMemo(() => deal.events || [], [deal.events]);
  // Undated occurrences (date_kind 'unresolved', or v1 objects with no date)
  // go to the review tray — never dumped at the timeline end.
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
                    href={`/deals/${deal.deal_id}/background`}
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
                  href={`/classic/${deal.deal_id}`}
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
    </div>
  );
}
