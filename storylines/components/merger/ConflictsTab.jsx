import React, { useState } from "react";
import { format, parseISO } from "date-fns";
import { ChevronDown } from "lucide-react";
import { usd } from "@/lib/ui/format";

const statusStyle = {
  Waived: "text-[#0f6b5f] border-[#0f6b5f]",
  Disclosed: "text-[#1f5fae] border-[#1f5fae]",
  Cleared: "text-[#0f6b5f] border-[#0f6b5f]",
  Recused: "text-brand border-brand",
  Unresolved: "text-brand border-brand",
};

const coverageStateLabel = {
  conflict_cleared: "Conflict disclosed & cleared",
  conflict_uncleared: "Conflict disclosed — no clearance on record",
  letter: "Relationship disclosure letter delivered",
  clearance: "Clearance on record",
  nothing_on_record: "Nothing on record",
};

function fmtDate(d) {
  try {
    if (d) return format(parseISO(d), "MMM d, yyyy");
  } catch (_) {}
  return "Undated";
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

function ConflictCard({ c }) {
  const [open, setOpen] = useState(false);
  const sources = c.sources || [];
  return (
    <div className="overflow-hidden border border-foreground/15 border-l-2 border-l-brand bg-background p-3.5">
      <div className="flex items-center justify-between gap-2">
        <span className="font-body text-[11px] tabular-nums text-muted-foreground">{fmtDate(c.date)}</span>
        <span
          className={`shrink-0 border px-1.5 py-0.5 font-body text-[10px] font-semibold uppercase tracking-wide ${statusStyle[c.status] ?? "border-foreground/25 text-muted-foreground"}`}
        >
          {c.status}
        </span>
      </div>
      <h4 className="mt-1.5 min-w-0 font-body text-[15px] font-bold text-foreground">{c.party}</h4>
      <div className="mt-1 flex flex-wrap items-center gap-1.5">
        {c.interestKindLabel && (
          <span className="border border-foreground/25 px-1.5 py-0.5 font-body text-[9px] font-bold uppercase tracking-wide text-muted-foreground">
            {c.interestKindLabel}
          </span>
        )}
        {c.counterparty && (
          <span className="font-body text-[11px] text-muted-foreground">
            vis-à-vis <span className="font-semibold text-foreground/80">{c.counterparty}</span>
          </span>
        )}
        {c.amountUsd != null && (
          <span className="font-body text-[11px] font-semibold tabular-nums text-foreground/80">
            {usd(c.amountUsd)}
          </span>
        )}
      </div>
      <p className="mt-1 font-heading text-[13.5px] leading-[1.55] text-foreground/80">{c.description}</p>
      {sources.length > 0 && (
        <div className="mt-1.5">
          <button
            type="button"
            onClick={() => setOpen((o) => !o)}
            className="inline-flex items-center gap-1 font-body text-[10px] font-bold uppercase tracking-[0.14em] text-brand hover:underline"
          >
            {open ? "Hide sources" : `Sources (${sources.length})`}
            <ChevronDown className={`h-3 w-3 transition-transform ${open ? "rotate-180" : ""}`} />
          </button>
          {open && (
            <div className="mt-1.5 space-y-1.5 border-l-2 border-brand/40 bg-muted/40 px-3 py-2">
              {sources.map((s, i) => (
                <div key={s.mentionId || i}>
                  <div className="flex items-center gap-2">
                    <span className="font-body text-[10px] tabular-nums text-muted-foreground">{fmtDate(s.date)}</span>
                    {s.deepLink && (
                      <a href={localHref(s.deepLink)} className="font-body text-[9px] font-bold uppercase tracking-wide text-brand hover:underline">
                        View span
                      </a>
                    )}
                  </div>
                  {s.quote && <p className="mt-0.5 font-heading text-[12px] leading-[1.45] text-foreground/75">“{s.quote}”</p>}
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/** Per-advisor coverage: absence is information — every engaged advisor gets a state. */
function AdvisorCoverage({ coverage }) {
  if (!coverage?.length) return null;
  return (
    <div className="border border-foreground/15 bg-background">
      <div className="border-b border-foreground/15 px-3.5 py-2">
        <h4 className="font-body text-[11px] font-bold uppercase tracking-[0.16em] text-foreground">Advisor coverage</h4>
        <p className="mt-0.5 font-body text-[10px] leading-snug text-muted-foreground">
          Every advisor and counsel engaged on the deal, with its conflict-disclosure state. “Nothing on record” is a
          named state, not a blank.
        </p>
      </div>
      <ul className="divide-y divide-foreground/10">
        {coverage.map((a) => (
          <li key={`${a.kind}:${a.fullName}`} className="flex items-baseline justify-between gap-3 px-3.5 py-2">
            <div className="min-w-0">
              <span className="font-body text-[12px] font-semibold text-foreground">{a.firm}</span>
              <span className="ml-2 font-body text-[9px] uppercase tracking-wide text-muted-foreground">
                {a.kind === "financial_advisor" ? "Financial advisor" : "Counsel"}
              </span>
            </div>
            <span
              className={`shrink-0 text-right font-body text-[10px] font-semibold ${
                a.state === "nothing_on_record" ? "text-muted-foreground" : a.state === "conflict_uncleared" ? "text-brand" : "text-[#0f6b5f]"
              }`}
            >
              {coverageStateLabel[a.state] || a.state}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

export default function ConflictsTab({ deal }) {
  const conflicts = deal.conflicts || [];
  return (
    <div className="space-y-3 p-5">
      <p className="font-body text-xs leading-relaxed text-muted-foreground">
        {deal.resolved
          ? "Divided-loyalty interests resolved from the background of the merger — each names its holder, kind, and status. Deal-mechanic contingencies and voting/support agreements are excluded by design."
          : "Conflicts of interest and related-party disclosures identified within the background of the merger section."}
      </p>
      {conflicts.map((c) => (
        <ConflictCard key={c.id} c={c} />
      ))}
      {!conflicts.length && deal.resolved && (
        <div className="border border-dashed border-foreground/30 bg-muted/20 px-3.5 py-3">
          <span className="font-body text-[10px] font-bold uppercase tracking-[0.16em] text-foreground">No divided-loyalty interests</span>
          <p className="mt-1 font-body text-[11px] leading-snug text-muted-foreground">
            The interests resolver found no conflict with an identified holder for this deal. CVR spend commitments and
            voting/support agreements are deal mechanics, not conflicts — they live under Documents and People.
          </p>
        </div>
      )}
      <AdvisorCoverage coverage={deal.advisorCoverage} />
    </div>
  );
}
