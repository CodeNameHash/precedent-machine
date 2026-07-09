import React from "react";
import Link from "next/link";
import { ArrowRight } from "lucide-react";

function Stat({ label, value, accent = null }) {
  return (
    <div className="flex flex-col">
      <span className="font-body text-[9px] font-medium uppercase tracking-[0.16em] text-muted-foreground">{label}</span>
      <span className={`font-body text-[15px] font-bold tabular-nums leading-tight ${accent ?? "text-foreground"}`}>{value}</span>
    </div>
  );
}

export default function DealHeader({ deal }) {
  const d = deal || {};
  const price = d.perSharePrice != null ? `$${d.perSharePrice}` : "—";
  const ev = d.enterpriseValue != null ? `$${d.enterpriseValue}` : "—";
  const premium = d.premium != null ? `${d.premium}%` : "—";
  const days = d.metrics?.daysFirstContactToSigning != null ? d.metrics.daysFirstContactToSigning : "—";
  const signed = d.signingDate ?? "—";
  const status = d.status ?? (d.announcementDate ? "Announced" : "—");

  return (
    <header className="sticky top-0 z-30 border-t-[3px] border-t-brand border-b border-b-foreground/15 bg-background">
      <div className="mx-auto max-w-[1400px] px-5 py-3">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex flex-col">
            <span className="font-body text-[10px] font-bold uppercase tracking-[0.24em] text-brand">Merger Brief</span>
            <div className="mt-0.5 flex items-center gap-2 flex-wrap">
              <h1 className="font-heading text-[20px] font-bold leading-none tracking-tight text-foreground">{d.target}</h1>
              {d.targetTicker && (
                <span className="font-body text-[10px] uppercase tracking-wide text-muted-foreground">{d.targetTicker}</span>
              )}
            </div>
            <div className="mt-1.5 flex items-center gap-1.5 whitespace-nowrap font-body text-xs text-muted-foreground">
              <span>Acquired by</span>
              <span className="font-semibold text-foreground">{d.acquirer}</span>
              {d.acquirerTicker && (
                <span className="font-body text-[10px] uppercase tracking-wide text-muted-foreground">{d.acquirerTicker}</span>
              )}
              <ArrowRight className="h-3 w-3 shrink-0" />
              <span className="shrink-0 border border-foreground/25 px-1.5 py-px text-[10px] font-semibold uppercase tracking-wide text-foreground">{status}</span>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
            <Stat label="Price / Share" value={price} accent="text-brand" />
            <span className="hidden h-8 w-px bg-foreground/15 sm:block" />
            <Stat label="Enterprise Value" value={ev} />
            <span className="hidden h-8 w-px bg-foreground/15 sm:block" />
            <Stat label="Premium" value={premium} accent="text-brand" />
            <span className="hidden h-8 w-px bg-foreground/15 sm:block" />
            <Stat label="Days to Sign" value={days} />
            <span className="hidden h-8 w-px bg-foreground/15 sm:block" />
            <Stat label="Signed" value={signed} />
            <span className="hidden h-8 w-px bg-foreground/15 sm:block" />
            {d.pmDealUrl ? (
              <a
                href={d.pmDealUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1.5 border border-foreground/25 px-2.5 py-1.5 font-body text-[10px] font-bold uppercase tracking-wide text-foreground transition-colors hover:bg-foreground hover:text-background"
              >
                Merger Agreement
              </a>
            ) : (
              <button
                type="button"
                title="No Precedent Machine deal page on record"
                className="inline-flex items-center gap-1.5 border border-foreground/25 px-2.5 py-1.5 font-body text-[10px] font-bold uppercase tracking-wide text-muted-foreground cursor-not-allowed"
              >
                Merger Agreement
              </button>
            )}
            <Link
              href="/"
              className="inline-flex items-center gap-1.5 border border-foreground/25 px-2.5 py-1.5 font-body text-[10px] font-bold uppercase tracking-wide text-foreground transition-colors hover:bg-foreground hover:text-background"
            >
              Deal Repo
            </Link>
            <Link
              href={d.deal_id ? `/deals/${d.deal_id}/background` : "/"}
              className="inline-flex items-center gap-1.5 border border-brand px-2.5 py-1.5 font-body text-[10px] font-bold uppercase tracking-wide text-brand transition-colors hover:bg-brand hover:text-background"
            >
              Full background <ArrowRight className="h-3 w-3" />
            </Link>
          </div>
        </div>
      </div>
    </header>
  );
}
