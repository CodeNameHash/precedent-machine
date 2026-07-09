import React from "react";
import { format, parseISO } from "date-fns";

function fmtDate(d) {
  try {
    if (d) return format(parseISO(d), "MMM d");
  } catch (_) {}
  return "";
}

export default function TermsTab({ deal }) {
  const t = deal.termsEvolution || { dates: [], drafts: [], terms: [] };
  const last = t.drafts.length - 1;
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
      <p className="mt-2 font-body text-[10px] text-muted-foreground">Definitive terms shown in blue.</p>
    </div>
  );
}
