import React, { useState } from "react";
import { categories } from "./categories";
import { format, parseISO } from "date-fns";
import { ChevronDown, Repeat } from "lucide-react";
import { usd } from "@/lib/ui/format";

const RESOLUTION_LABELS = {
  stated_in_span: null, // exact date in the span itself — no note needed
  contained_in_dated_occasion: "Date inherited from the dated occasion containing this event",
  narrative_interval: "Bounded by the surrounding dated events in narrative order",
  stated_retrospectively: "Date stated in a later retelling",
};

const RETELLING_KIND_LABELS = {
  recap: "Recap",
  pluperfect_backstory: "Backstory",
  cross_reference: "Cross-reference",
  duplicate: "Duplicate narration",
};

function parseDay(iso) {
  try {
    if (iso) {
      const parsed = parseISO(iso);
      if (!isNaN(parsed.getTime())) return parsed;
    }
  } catch (_) {}
  return null;
}

function fmtRange(startIso, endIso) {
  const s = parseDay(startIso);
  const e = parseDay(endIso);
  if (!s || !e) return null;
  if (startIso === endIso) return format(s, "MMM d, yyyy");
  const sameYear = s.getFullYear() === e.getFullYear();
  const sameMonth = sameYear && s.getMonth() === e.getMonth();
  if (sameMonth) return `${format(s, "MMM d")}–${format(e, "d, yyyy")}`;
  if (sameYear) return `${format(s, "MMM d")} – ${format(e, "MMM d, yyyy")}`;
  return `${format(s, "MMM d, yyyy")} – ${format(e, "MMM d, yyyy")}`;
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

export default function TimelineEvent({ event, unaffectedPrice = null }) {
  const cat = categories[event.category] || categories.other;
  const [open, setOpen] = useState(false);
  const [retellingsOpen, setRetellingsOpen] = useState(false);

  const interval = event.dateKind === "interval" && event.dateStart && event.dateEnd;
  const d = parseDay(event.date);
  const day = d ? format(d, "d") : "—";
  const month = d ? format(d, "MMM") : "";
  const year = d ? format(d, "yyyy") : "";
  const rangeLabel = interval ? fmtRange(event.dateStart, event.dateEnd) : null;
  const resolutionNote = event.dateResolution ? RESOLUTION_LABELS[event.dateResolution.method] : null;
  const retellings = event.retellings || [];
  const pct =
    event.price != null && unaffectedPrice != null && unaffectedPrice > 0
      ? (((event.price - unaffectedPrice) / unaffectedPrice) * 100).toFixed(1)
      : null;

  return (
    <li className="relative pl-[88px] pb-4">
      <div className="absolute left-0 top-0 w-[64px] text-right pr-3" title={resolutionNote || undefined}>
        <div className="font-body text-[15px] font-bold tabular-nums leading-none text-foreground">
          {interval ? <span className="font-normal text-muted-foreground">≈&thinsp;</span> : null}
          {day}
        </div>
        <div className="mt-0.5 font-body text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">{month}</div>
        <div className="font-body text-[10px] tabular-nums text-muted-foreground">{year}</div>
      </div>
      {interval ? (
        // Approximate marker: hollow, dashed ring — visibly not an exact point.
        <span
          className="absolute left-[72px] top-[3px] -translate-x-1/2 h-2.5 w-2.5 rounded-full border-[1.5px] border-dashed bg-background ring-[3px] ring-background"
          style={{ borderColor: cat.color }}
        />
      ) : (
        <span
          className="absolute left-[72px] top-[3px] -translate-x-1/2 h-2.5 w-2.5 rounded-full ring-[3px] ring-background"
          style={{ backgroundColor: cat.color }}
        />
      )}
      <div className="flex items-start justify-between gap-2">
        <h3 className="font-body text-[13.5px] font-bold leading-snug text-foreground">{event.title}</h3>
        <span
          className="mt-0.5 shrink-0 border px-1.5 py-0.5 font-body text-[9px] font-bold uppercase tracking-[0.14em]"
          style={{ color: cat.color, borderColor: cat.color, backgroundColor: cat.color + "14" }}
        >
          {cat.label}
        </span>
      </div>
      {interval && rangeLabel && (
        <div className="mt-0.5 inline-flex items-center gap-1.5 border border-dashed border-foreground/30 px-1.5 py-0.5">
          <span className="font-body text-[9px] font-bold uppercase tracking-[0.14em] text-muted-foreground">Approximate</span>
          <span className="font-body text-[10px] tabular-nums text-foreground/80">{rangeLabel}</span>
        </div>
      )}
      {event.price != null && (
        <div className="mt-0.5 flex items-baseline gap-2">
          <span className="font-body text-[18px] font-bold tabular-nums leading-none text-brand">{usd(event.price)}</span>
          {pct != null && <span className="font-body text-[11px] font-semibold tabular-nums text-muted-foreground">+{pct}%</span>}
        </div>
      )}
      {event.description && <p className="mt-0.5 font-body text-[12px] leading-snug text-muted-foreground">{event.description}</p>}
      <div className="mt-1 flex flex-wrap items-center gap-3">
        {event.disclosure && (
          <button
            type="button"
            onClick={() => setOpen((o) => !o)}
            className="inline-flex items-center gap-1 font-body text-[10px] font-bold uppercase tracking-[0.14em] text-brand hover:underline"
          >
            {open ? "Hide disclosure" : "See disclosure"}
            <ChevronDown className={`h-3 w-3 transition-transform ${open ? "rotate-180" : ""}`} />
          </button>
        )}
        {retellings.length > 0 && (
          <button
            type="button"
            onClick={() => setRetellingsOpen((o) => !o)}
            className="inline-flex items-center gap-1 border border-foreground/25 px-1.5 py-0.5 font-body text-[9px] font-bold uppercase tracking-[0.14em] text-muted-foreground transition-colors hover:border-brand hover:text-brand"
            title="This happening is narrated more than once in the filings"
          >
            <Repeat className="h-2.5 w-2.5" />
            Narrated {retellings.length + 1}×
          </button>
        )}
      </div>
      {open && event.disclosure && (
        <div className="mt-1.5 border-l-2 border-brand/40 bg-muted/40 px-3 py-2">
          <p className="font-heading text-[13px] leading-[1.5] text-foreground/85">{event.disclosure}</p>
        </div>
      )}
      {retellingsOpen && retellings.length > 0 && (
        <div className="mt-1.5 space-y-1.5 border-l-2 border-foreground/25 bg-muted/30 px-3 py-2">
          <div className="font-body text-[9px] font-bold uppercase tracking-[0.18em] text-muted-foreground">
            Later retellings of this happening
          </div>
          {retellings.map((r, i) => (
            <div key={r.mentionId || i}>
              <div className="flex items-center gap-2">
                <span className="border border-foreground/25 px-1 py-px font-body text-[8px] font-bold uppercase tracking-wide text-muted-foreground">
                  {RETELLING_KIND_LABELS[r.kind] || r.kind}
                </span>
                {r.deepLink && (
                  <a href={localHref(r.deepLink)} className="font-body text-[9px] font-bold uppercase tracking-wide text-brand hover:underline">
                    View span
                  </a>
                )}
              </div>
              {r.quote && <p className="mt-0.5 font-heading text-[12px] leading-[1.45] text-foreground/75">“{r.quote}”</p>}
            </div>
          ))}
        </div>
      )}
    </li>
  );
}
