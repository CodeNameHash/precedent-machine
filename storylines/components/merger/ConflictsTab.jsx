import React, { useState } from "react";
import { format, parseISO } from "date-fns";
import { ChevronDown } from "lucide-react";
import { usd } from "@/lib/ui/format";

const statusStyle = {
  Waived: "text-[#0f6b5f] border-[#0f6b5f]",
  Disclosed: "text-[#1f5fae] border-[#1f5fae]",
  Cleared: "text-[#0f6b5f] border-[#0f6b5f]",
  Recused: "text-accent border-accent",
  Unresolved: "text-accent border-accent",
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
    <div className="overflow-hidden border border-ink/15 border-l-2 border-l-accent bg-surface p-3.5">
      <div className="flex items-center justify-between gap-2">
        <span className="font-ui text-[11px] tabular-nums text-inkLight">{fmtDate(c.date)}</span>
        <span
          className={`shrink-0 border px-1.5 py-0.5 font-ui text-[10px] font-semibold uppercase tracking-wide ${statusStyle[c.status] ?? "border-ink/25 text-inkLight"}`}
        >
          {c.status}
        </span>
      </div>
      <h4 className="mt-1.5 min-w-0 font-ui text-[15px] font-bold text-ink">{c.party}</h4>
      <div className="mt-1 flex flex-wrap items-center gap-1.5">
        {c.interestKindLabel && (
          <span className="border border-ink/25 px-1.5 py-0.5 font-ui text-[9px] font-bold uppercase tracking-wide text-inkLight">
            {c.interestKindLabel}
          </span>
        )}
        {c.counterparty && (
          <span className="font-ui text-[11px] text-inkLight">
            vis-à-vis <span className="font-semibold text-ink/80">{c.counterparty}</span>
          </span>
        )}
        {c.amountUsd != null && (
          <span className="font-ui text-[11px] font-semibold tabular-nums text-ink/80">
            {usd(c.amountUsd)}
          </span>
        )}
      </div>
      <p className="mt-1 font-serif text-[13.5px] leading-[1.55] text-ink/80">{c.description}</p>
      {sources.length > 0 && (
        <div className="mt-1.5">
          <button
            type="button"
            onClick={() => setOpen((o) => !o)}
            className="inline-flex items-center gap-1 font-ui text-[10px] font-bold uppercase tracking-[0.14em] text-accent hover:underline"
          >
            {open ? "Hide sources" : `Sources (${sources.length})`}
            <ChevronDown className={`h-3 w-3 transition-transform ${open ? "rotate-180" : ""}`} />
          </button>
          {open && (
            <div className="mt-1.5 space-y-1.5 border-l-2 border-accent/40 bg-paper2/40 px-3 py-2">
              {sources.map((s, i) => (
                <div key={s.mentionId || i}>
                  <div className="flex items-center gap-2">
                    <span className="font-ui text-[10px] tabular-nums text-inkLight">{fmtDate(s.date)}</span>
                    {s.deepLink && (
                      <a href={localHref(s.deepLink)} className="font-ui text-[9px] font-bold uppercase tracking-wide text-accent hover:underline">
                        View span
                      </a>
                    )}
                  </div>
                  {s.quote && <p className="mt-0.5 font-serif text-[12px] leading-[1.45] text-ink/75">“{s.quote}”</p>}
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
    <div className="border border-ink/15 bg-surface">
      <div className="border-b border-ink/15 px-3.5 py-2">
        <h4 className="font-ui text-[11px] font-bold uppercase tracking-[0.16em] text-ink">Advisor coverage</h4>
        <p className="mt-0.5 font-ui text-[10px] leading-snug text-inkLight">
          Every advisor and counsel engaged on the deal, with its conflict-disclosure state. “Nothing on record” is a
          named state, not a blank.
        </p>
      </div>
      <ul className="divide-y divide-ink/10">
        {coverage.map((a) => (
          <li key={`${a.kind}:${a.fullName}`} className="flex items-baseline justify-between gap-3 px-3.5 py-2">
            <div className="min-w-0">
              <span className="font-ui text-[12px] font-semibold text-ink">{a.firm}</span>
              <span className="ml-2 font-ui text-[9px] uppercase tracking-wide text-inkLight">
                {a.kind === "financial_advisor" ? "Financial advisor" : "Counsel"}
              </span>
            </div>
            <span
              className={`shrink-0 text-right font-ui text-[10px] font-semibold ${
                a.state === "nothing_on_record" ? "text-inkLight" : a.state === "conflict_uncleared" ? "text-accent" : "text-[#0f6b5f]"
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
      <p className="font-ui text-xs leading-relaxed text-inkLight">
        {deal.resolved
          ? "Divided-loyalty interests resolved from the background of the merger — each names its holder, kind, and status. Deal-mechanic contingencies and voting/support agreements are excluded by design."
          : "Conflicts of interest and related-party disclosures identified within the background of the merger section."}
      </p>
      {conflicts.map((c) => (
        <ConflictCard key={c.id} c={c} />
      ))}
      {!conflicts.length && deal.resolved && (
        <div className="border border-dashed border-ink/30 bg-paper2/20 px-3.5 py-3">
          <span className="font-ui text-[10px] font-bold uppercase tracking-[0.16em] text-ink">No divided-loyalty interests</span>
          <p className="mt-1 font-ui text-[11px] leading-snug text-inkLight">
            The interests resolver found no conflict with an identified holder for this deal. CVR spend commitments and
            voting/support agreements are deal mechanics, not conflicts — they live under Documents and People.
          </p>
        </div>
      )}
      <AdvisorCoverage coverage={deal.advisorCoverage} />
    </div>
  );
}
