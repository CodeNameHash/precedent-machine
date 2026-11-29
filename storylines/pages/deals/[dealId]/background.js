import React, { useState, useEffect } from "react";
import Head from "next/head";
import Link from "next/link";
import { useRouter } from "next/router";
import { format, parseISO } from "date-fns";
import { Maximize2, Minimize2, X, Sparkles, ArrowLeft } from "lucide-react";
import DealHeader from "@/components/merger/DealHeader";

export async function getServerSideProps({ params }) {
  const { getDealObject } = require("../../../lib/ui/deal-objects");
  const { getDealBundle, getSectionView } = require("../../../lib/ui/data");
  const { sectionMarks } = require("../../../lib/ui/timeline");

  const deal = getDealObject(params.dealId);
  const bundle = await getDealBundle(params.dealId);
  if (!deal && !bundle) return { notFound: true };

  let sectionView = null;
  let marks = [];
  if (bundle) {
    const sv = await getSectionView(params.dealId, "background", bundle);
    if (sv.found) {
      const fvEvents = bundle.events.filter((e) => e.filing_version_id === sv.filingVersionId);
      marks = sectionMarks(fvEvents, sv.range[0], sv.range[1]).map((m) => ({
        id: m.id,
        start: m.start,
        end: m.end,
        unverified: !m.event.hallucination_check_passed,
        date: m.event.date_start || null,
        dateExpression: m.event.date_expression || null,
        eventType: m.event.event_type,
        span: m.event.verbatim_span || "",
      }));
      sectionView = {
        found: true,
        text: sv.text,
        range: sv.range,
        filing: {
          form_type: sv.filing.form_type,
          filing_date: sv.filing.filing_date,
          filing_scope: sv.filing.filing_scope || null,
          primary_document_url: sv.filing.primary_document_url || null,
        },
      };
    } else {
      sectionView = { found: false, reason: sv.reason };
    }
  } else {
    sectionView = { found: false, reason: "This deal has not been ingested into the storylines corpus." };
  }

  const headerDeal =
    deal ||
    (bundle
      ? {
          deal_id: bundle.deal.deal_id,
          target: bundle.deal.pm_target,
          acquirer: bundle.deal.pm_acquirer,
          sector: bundle.deal.pm_sector || null,
          announcementDate: bundle.deal.pm_announce_date || null,
        }
      : null);

  return {
    props: JSON.parse(
      JSON.stringify({ deal: headerDeal, dealId: params.dealId, sectionView, marks })
    ),
  };
}

/* ---------- normalized-text rendering (WP6 machinery, IQ styling) ---------- */

function renderNormalizedText(text, keyPrefix) {
  const parts = text.split(/(<h_synth level=\d>[\s\S]*?<\/h_synth>)/g);
  return parts.map((part, i) => {
    const m = /^<h_synth level=\d>([\s\S]*?)<\/h_synth>$/.exec(part);
    if (m) {
      return (
        <span key={`${keyPrefix}-${i}`} className="hsynth">
          {m[1]}
        </span>
      );
    }
    return part;
  });
}

function SectionText({ text, marks, selectedId, onSelect }) {
  const out = [];
  let cursor = 0;
  marks.forEach((mark, i) => {
    if (mark.start > cursor) out.push(renderNormalizedText(text.slice(cursor, mark.start), `t${i}`));
    out.push(
      <mark
        key={`m${i}`}
        id={`mk-${mark.id}`}
        className={[mark.unverified ? "unverified" : null, selectedId === mark.id ? "selected" : null]
          .filter(Boolean)
          .join(" ") || undefined}
        title={`${mark.date || mark.dateExpression || "undated"} — ${mark.eventType}${mark.unverified ? " (UNVERIFIED extraction)" : ""}`}
        onClick={() => onSelect(mark.id)}
      >
        {renderNormalizedText(text.slice(mark.start, mark.end), `mt${i}`)}
      </mark>
    );
    cursor = mark.end;
  });
  if (cursor < text.length) out.push(renderNormalizedText(text.slice(cursor), "tail"));
  return <div className="iq-section-text">{out}</div>;
}

/* ---------- insights panel ---------- */

function fmtDate(d) {
  try {
    if (d) {
      const p = parseISO(d);
      if (!isNaN(p.getTime())) return format(p, "MMMM d, yyyy");
    }
  } catch (_) {}
  return "Date not specified";
}

function humanType(t) {
  return String(t || "").replace(/_/g, " ");
}

function Stat({ label, value }) {
  return (
    <div className="flex items-baseline justify-between gap-3 border-b border-foreground/10 py-2 last:border-b-0">
      <dt className="shrink-0 font-body text-[11px] text-muted-foreground">{label}</dt>
      <dd className="min-w-0 text-right font-body text-[13px] font-bold tabular-nums text-foreground break-words">{value}</dd>
    </div>
  );
}

function Section({ title, children }) {
  return (
    <div className="mb-4">
      <div className="font-body text-[10px] font-bold uppercase tracking-[0.14em] text-brand">{title}</div>
      <div className="mt-1.5">{children}</div>
    </div>
  );
}

function AtAGlance({ deal }) {
  if (!deal) return null;
  const m = deal.metrics || {};
  const cvr = deal.cvrs && deal.cvrs.present ? deal.cvrs : null;
  const feeLabel =
    m.terminationFeePct != null && m.terminationFeeValue != null
      ? `${m.terminationFeePct}% (~$${m.terminationFeeValue}M)`
      : m.terminationFeePct != null
        ? `${m.terminationFeePct}%`
        : m.terminationFeeValue != null
          ? `~$${m.terminationFeeValue}M`
          : "—";
  return (
    <div className="mt-4">
      <Section title="At a glance">
        <dl>
          <Stat label="Final price / share" value={deal.perSharePrice != null ? `$${deal.perSharePrice}` : "—"} />
          <Stat label="Premium to unaffected" value={deal.premium != null ? `${deal.premium}%` : "—"} />
          <Stat label="Days, contact → sign" value={m.daysFirstContactToSigning ?? "—"} />
          <Stat label="Bidders in process" value={m.bidders ?? (deal.bidders?.length || "—")} />
          <Stat label="Enterprise value" value={deal.enterpriseValue != null ? `$${deal.enterpriseValue}` : "—"} />
          {cvr && cvr.maxValuePerShare != null && <Stat label="CVR (max)" value={`+$${cvr.maxValuePerShare}`} />}
        </dl>
      </Section>
      <Section title="Key terms">
        <dl>
          <Stat label="Termination fee" value={feeLabel} />
          <Stat label="Matching period" value={m.matchingPeriodDays != null ? `${m.matchingPeriodDays} days` : "—"} />
          <Stat label="Signed" value={deal.signingDate ?? "—"} />
        </dl>
      </Section>
    </div>
  );
}

function Insights({ deal, dealId, selected }) {
  return (
    <div className="p-5 space-y-5">
      <div>
        <h4 className="font-body text-[13px] font-bold uppercase tracking-[0.14em] text-foreground">Selected Passage</h4>
        {selected ? (
          <div className="mt-2 border-l-2 border-brand/40 bg-muted/30 px-3 py-2">
            <div className="font-body text-[10px] font-bold uppercase tracking-wide text-brand">
              {fmtDate(selected.date || selected.dateExpression)}
            </div>
            <div className="mt-0.5 font-body text-[9px] font-semibold uppercase tracking-wide text-muted-foreground">
              {humanType(selected.eventType)}
              {selected.unverified ? " · unverified extraction" : ""}
            </div>
            <p className="mt-1.5 font-heading text-[13px] leading-[1.6] text-foreground/85">{selected.span}</p>
          </div>
        ) : (
          <p className="mt-2 font-body text-[12px] text-muted-foreground">
            Click any highlighted passage on the left to see the extraction tied to that moment.
          </p>
        )}
      </div>
      <AtAGlance deal={deal} />
      <Link
        href={`/classic/${dealId}?tab=background`}
        className="inline-flex items-center gap-1.5 border border-foreground/25 px-2 py-1 font-body text-[10px] font-semibold uppercase tracking-wide text-muted-foreground transition-colors hover:text-foreground"
      >
        Classic view
      </Link>
    </div>
  );
}

/* ---------- page ---------- */

export default function BackgroundSection({ deal, dealId, sectionView, marks }) {
  const router = useRouter();
  const [selectedId, setSelectedId] = useState(null);
  const [expanded, setExpanded] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);

  // ?event=<id> deep link: select and scroll to the span.
  useEffect(() => {
    const target = typeof router.query.event === "string" ? router.query.event : null;
    if (!target) return;
    setSelectedId(target);
    const el = document.getElementById(`mk-${target}`);
    if (el) el.scrollIntoView({ block: "center" });
  }, [router.query.event]);

  const selected = marks.find((m) => m.id === selectedId) ?? null;

  const select = (id) => {
    setSelectedId(id);
    setMobileOpen(true);
  };

  const insights = (mobile) => (
    <section className={mobile ? "flex h-full flex-col" : expanded ? "min-w-0" : "min-w-0 lg:sticky lg:top-[88px] lg:h-[calc(100vh-88px)] lg:overflow-hidden"}>
      <div className="flex h-9 items-center justify-between border-b border-foreground/15 px-5">
        <span className="font-body text-[10px] font-bold uppercase tracking-[0.2em] text-brand">Insights</span>
        <div className="flex items-center gap-2">
          {!mobile && (
            <button
              type="button"
              onClick={() => setExpanded((e) => !e)}
              className="inline-flex items-center gap-1.5 border border-foreground/25 px-2 py-1 font-body text-[10px] font-semibold uppercase tracking-wide text-foreground transition-colors hover:bg-foreground hover:text-background"
            >
              {expanded ? <Minimize2 className="h-3 w-3" /> : <Maximize2 className="h-3 w-3" />}
              {expanded ? "Collapse" : "Expand"}
            </button>
          )}
          {mobile && (
            <button
              type="button"
              onClick={() => setMobileOpen(false)}
              className="inline-flex items-center gap-1.5 border border-foreground/25 px-2 py-1 font-body text-[10px] font-semibold uppercase tracking-wide text-foreground"
            >
              <X className="h-3 w-3" /> Close
            </button>
          )}
        </div>
      </div>
      <div className={mobile ? "overflow-y-auto pb-6 flex-1" : expanded ? "pb-6" : "overflow-y-auto overflow-x-hidden pb-6 lg:flex-1"}>
        <Insights deal={deal} dealId={dealId} selected={selected} />
      </div>
    </section>
  );

  return (
    <div className="min-h-screen bg-background">
      <Head>
        <title>{`${deal?.target || "Background"} — Background of the Merger`}</title>
      </Head>
      <DealHeader deal={deal} />
      <div className="mx-auto max-w-[1400px]">
        <div className="flex h-9 items-center justify-between border-b border-foreground/15 px-5">
          <span className="flex items-center gap-3">
            <span className="font-body text-[10px] font-bold uppercase tracking-[0.2em] text-brand">Background of the Merger</span>
            <Link
              href={`/deals/${dealId}`}
              className="inline-flex items-center gap-1 font-body text-[10px] font-bold uppercase tracking-wide text-muted-foreground transition-colors hover:text-brand"
            >
              <ArrowLeft className="h-3 w-3" /> Back to analysis
            </Link>
          </span>
          <span className="font-body text-[10px] tabular-nums text-muted-foreground">{marks.length} extraction spans</span>
        </div>

        {!sectionView.found ? (
          <div className="px-5 py-12">
            <div className="border-l-2 border-brand/40 bg-muted/30 px-4 py-4">
              <span className="font-body text-[11px] font-bold uppercase tracking-[0.16em] text-brand">Section unavailable</span>
              <p className="mt-1.5 font-body text-[12px] leading-snug text-foreground/80">{sectionView.reason}</p>
            </div>
          </div>
        ) : (
          <div className={expanded ? "block" : "lg:grid lg:grid-cols-[1.35fr_1fr]"}>
            {!expanded && (
              <section className="min-w-0 border-b border-foreground/15 lg:border-b-0 lg:border-r">
                <div className="overflow-y-auto pb-8 lg:h-[calc(100vh-124px)]">
                  <div className="px-5 py-5">
                    <div className="mb-4 font-body text-[11px] text-muted-foreground">
                      {sectionView.filing.form_type} filed {sectionView.filing.filing_date}
                      {sectionView.filing.filing_scope === "acquirer" ? " (acquirer filing)" : ""} · chars{" "}
                      {sectionView.range[0].toLocaleString()}–{sectionView.range[1].toLocaleString()} · {marks.length}{" "}
                      extraction spans highlighted
                      {sectionView.filing.primary_document_url && (
                        <>
                          {" · "}
                          <a
                            href={sectionView.filing.primary_document_url}
                            target="_blank"
                            rel="noreferrer"
                            className="font-semibold text-brand hover:underline"
                          >
                            source filing on EDGAR
                          </a>
                        </>
                      )}
                    </div>
                    {marks.length === 0 && (
                      <div className="mb-4 border-l-2 border-brand/40 bg-muted/30 px-3 py-2 font-body text-[12px] text-foreground/80">
                        Section located, but no extraction spans fall inside it — stored events may cite a different
                        filing version.
                      </div>
                    )}
                    <SectionText text={sectionView.text} marks={marks} selectedId={selectedId} onSelect={select} />
                  </div>
                </div>
              </section>
            )}
            <div className="hidden lg:block">{insights(false)}</div>
          </div>
        )}
      </div>

      <button
        type="button"
        onClick={() => setMobileOpen(true)}
        className="fixed bottom-4 right-4 z-30 inline-flex items-center gap-1.5 bg-foreground px-3 py-2 font-body text-[10px] font-bold uppercase tracking-wide text-background shadow-lg lg:hidden"
      >
        <Sparkles className="h-3.5 w-3.5" /> Insights
      </button>
      {mobileOpen && (
        <div className="fixed inset-0 z-40 lg:hidden">
          <div className="absolute inset-0 bg-foreground/30" onClick={() => setMobileOpen(false)} />
          <div className="absolute right-0 top-0 flex h-full w-[88%] max-w-[420px] flex-col border-l border-foreground/15 bg-background shadow-xl">
            {insights(true)}
          </div>
        </div>
      )}
    </div>
  );
}
