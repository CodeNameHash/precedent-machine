import React from "react";
import { format, parseISO } from "date-fns";

function fmtDate(d) {
  try {
    if (d) return format(parseISO(d), "MMM d");
  } catch (_) {}
  return "";
}

function localHref(deepLink) {
  if (!deepLink) return null;
  try {
    const u = new URL(deepLink);
    return `${u.pathname}${u.search}${u.hash}`;
  } catch (_) {
    return deepLink;
  }
}

/**
 * Per-counterparty negotiation threads from the positions ledger (D8): every
 * position names WHO proposed it. Rendered only when the ledger has landed
 * (deal.termsSource === 'positions').
 */
function TermThreads({ threads }) {
  const byCounterparty = new Map();
  for (const t of threads) {
    if (!byCounterparty.has(t.counterparty)) byCounterparty.set(t.counterparty, []);
    byCounterparty.get(t.counterparty).push(t);
  }
  return (
    <div className="mt-4 space-y-3">
      {[...byCounterparty.entries()].map(([counterparty, ts]) => (
        <div key={counterparty} className="border border-foreground/15 bg-background">
          <div className="border-b border-foreground/15 px-3.5 py-2 font-body text-[11px] font-bold uppercase tracking-[0.16em] text-foreground">
            {counterparty} thread
          </div>
          {ts.map((t) => (
            <div key={t.termKey} className="border-b border-foreground/10 px-3.5 py-2 last:border-b-0">
              <div className="font-body text-[10px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
                {t.termKey.replace(/_/g, " ")}
              </div>
              <ol className="mt-1 space-y-1">
                {t.positions.map((p, i) => (
                  <li key={i} className="flex flex-wrap items-baseline gap-x-2 font-body text-[11.5px]">
                    <span className="tabular-nums text-muted-foreground">{fmtDate(p.date) || "undated"}</span>
                    <span className={`font-semibold ${p.isFinal ? "text-brand" : "text-foreground/90"}`}>{p.value}</span>
                    {p.proposedBy && (
                      <span className="text-muted-foreground">
                        proposed by <span className="font-semibold text-foreground/80">{p.proposedBy}</span>
                      </span>
                    )}
                    {p.deepLink && (
                      <a href={localHref(p.deepLink)} className="font-body text-[9px] font-bold uppercase tracking-wide text-brand hover:underline">
                        Span
                      </a>
                    )}
                  </li>
                ))}
              </ol>
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}

export default function TermsTab({ deal }) {
  const t = deal.termsEvolution || { dates: [], drafts: [], terms: [] };
  const last = t.drafts.length - 1;
  const threads = deal.termsSource === "positions" && deal.termThreads?.length ? deal.termThreads : null;

  if (threads) {
    return (
      <div className="p-5">
        <p className="font-body text-xs leading-relaxed text-muted-foreground">
          Negotiation positions per term, per counterparty thread — each position attributed to the party that proposed
          it. Final agreed positions shown in blue.
        </p>
        <TermThreads threads={threads} />
      </div>
    );
  }

  return (
    <div className="p-5">
      <p className="font-body text-xs leading-relaxed text-muted-foreground">How the principal deal terms moved across successive drafts of the merger agreement.</p>
      <div className="mt-4 min-w-0 overflow-x-auto border border-foreground/15 bg-background">
        <table className="w-full border-collapse text-sm">
          <thead>
            <tr className="border-b border-foreground/15 bg-muted/40 text-left">
              <th className="whitespace-nowrap px-3 py-2 font-body text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">Term</th>
              {t.drafts.map((d, i) => (
                <th key={i} className="px-3 py-2 font-body text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                  <div>{d}</div>
                  <div className="font-normal normal-case text-muted-foreground/70">{fmtDate(t.dates[i])}</div>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {t.terms.map((row) => (
              <tr key={row.term} className="border-b border-foreground/10 last:border-b-0">
                <td className="whitespace-nowrap px-3 py-2 font-body text-[11px] font-semibold text-foreground">{row.term}</td>
                {row.values.map((v, i) => (
                  <td key={i} className={`whitespace-nowrap px-3 py-2 font-body text-[11px] tabular-nums ${i === last ? "font-bold text-brand" : "text-foreground/80"}`}>{v ?? "—"}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="mt-2 font-body text-[10px] text-muted-foreground">
        Definitive terms shown in blue.
        {deal.termsSource === "fallback"
          ? " Projected from price terms and termination-fee extractions; the per-counterparty positions ledger will replace this view when it lands."
          : ""}
      </p>
    </div>
  );
}
