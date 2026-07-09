import React from "react";
import { format, parseISO } from "date-fns";

const statusStyle = {
  Waived: "text-[#0f6b5f] border-[#0f6b5f]",
  Disclosed: "text-[#1f5fae] border-[#1f5fae]",
  Recused: "text-brand border-brand",
};

function fmtDate(d) {
  try {
    if (d) return format(parseISO(d), "MMM d, yyyy");
  } catch (_) {}
  return "Undated";
}

export default function ConflictsTab({ deal }) {
  const conflicts = deal.conflicts || [];
  return (
    <div className="space-y-3 p-5">
      <p className="font-body text-xs leading-relaxed text-muted-foreground">
        Conflicts of interest and related-party disclosures identified within the background of the merger section.
      </p>
      {conflicts.map((c) => (
        <div key={c.id} className="overflow-hidden border border-foreground/15 border-l-2 border-l-brand bg-background p-3.5">
          <div className="flex items-center justify-between gap-2">
            <span className="font-body text-[11px] tabular-nums text-muted-foreground">{fmtDate(c.date)}</span>
            <span className={`shrink-0 border px-1.5 py-0.5 font-body text-[10px] font-semibold uppercase tracking-wide ${statusStyle[c.status] ?? "border-foreground/25 text-muted-foreground"}`}>
              {c.status}
            </span>
          </div>
          <h4 className="mt-1.5 min-w-0 font-body text-[15px] font-bold text-foreground">{c.party}</h4>
          <p className="mt-1 font-heading text-[13.5px] leading-[1.55] text-foreground/80">{c.description}</p>
        </div>
      ))}
    </div>
  );
}
