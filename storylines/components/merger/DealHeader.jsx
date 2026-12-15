import React from "react";
import Link from "next/link";
import { ArrowRight } from "lucide-react";
import BasisHover from "./BasisHover";
import { usd, pct } from "@/lib/ui/format";

function Stat({ label, value, accent = null, basis = null }) {
  return (
    <div className="flex flex-col">
      <span className="font-ui text-[9px] font-medium uppercase tracking-[0.16em] text-inkLight">{label}</span>
      <span className={`font-ui text-[15px] font-bold tabular-nums leading-tight ${accent ?? "text-ink"}`}>
        <BasisHover basis={basis} align="left">{value}</BasisHover>
      </span>
    </div>
  );
}

export default function DealHeader({ deal }) {
  const d = deal || {};
  const basis = d._basis || {};
  const price = usd(d.perSharePrice);
  const ev = usd(d.enterpriseValue);
  const premium = pct(d.premium);
  const days = d.metrics?.daysFirstContactToSigning != null ? d.metrics.daysFirstContactToSigning : "—";
  const signed = d.signingDate ?? "—";
  const status = d.status ?? (d.announcementDate ? "Announced" : "—");

  return (
    <header className="sticky top-0 z-30 border-t-[3px] border-t-accent border-b border-b-ink/15 bg-surface">
      <div className="mx-auto max-w-[1400px] px-5 py-3">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex flex-col">
            <span className="font-ui text-[10px] font-bold uppercase tracking-[0.24em] text-accent">Merger Brief</span>
            <div className="mt-0.5 flex items-center gap-2 flex-wrap">
              <h1 className="font-serif text-[20px] font-bold leading-none tracking-tight text-ink">{d.target}</h1>
              {d.targetTicker && (
                <span className="font-ui text-[10px] uppercase tracking-wide text-inkLight">{d.targetTicker}</span>
              )}
            </div>
            <div className="mt-1.5 flex items-center gap-1.5 whitespace-nowrap font-ui text-xs text-inkLight">
              <span>Acquired by</span>
              <span className="font-semibold text-ink">{d.acquirer}</span>
              {d.acquirerTicker && (
                <span className="font-ui text-[10px] uppercase tracking-wide text-inkLight">{d.acquirerTicker}</span>
              )}
              <ArrowRight className="h-3 w-3 shrink-0" />
              <span className="shrink-0 border border-ink/25 px-1.5 py-px text-[10px] font-semibold uppercase tracking-wide text-ink">{status}</span>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
            <Stat label="Price / Share" value={price} accent="text-accent" basis={basis.perSharePrice} />
            <span className="hidden h-8 w-px bg-ink/15 sm:block" />
            <Stat label="Enterprise Value" value={ev} basis={basis.enterpriseValue} />
            <span className="hidden h-8 w-px bg-ink/15 sm:block" />
            <Stat label="Premium" value={premium} accent="text-accent" basis={basis.premium} />
            <span className="hidden h-8 w-px bg-ink/15 sm:block" />
            <Stat label="Days to Sign" value={days} basis={basis.daysFirstContactToSigning} />
            <span className="hidden h-8 w-px bg-ink/15 sm:block" />
            <Stat label="Signed" value={signed} />
            <span className="hidden h-8 w-px bg-ink/15 sm:block" />
            {d.pmDealUrl ? (
              <a
                href={d.pmDealUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1.5 border border-ink/25 px-2.5 py-1.5 font-ui text-[10px] font-bold uppercase tracking-wide text-ink transition-colors hover:bg-ink hover:text-surface"
              >
                Merger Agreement
              </a>
            ) : (
              <button
                type="button"
                title="No Precedent Machine deal page on record"
                className="inline-flex items-center gap-1.5 border border-ink/25 px-2.5 py-1.5 font-ui text-[10px] font-bold uppercase tracking-wide text-inkLight cursor-not-allowed"
              >
                Merger Agreement
              </button>
            )}
            <Link
              href="/storylines/legacy"
              className="inline-flex items-center gap-1.5 border border-ink/25 px-2.5 py-1.5 font-ui text-[10px] font-bold uppercase tracking-wide text-ink transition-colors hover:bg-ink hover:text-surface"
            >
              Deal Repo
            </Link>
          </div>
        </div>
      </div>
    </header>
  );
}
