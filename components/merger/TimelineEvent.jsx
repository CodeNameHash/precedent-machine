import React, { useState } from "react";
import { categories } from "./categories";
import { format, parseISO } from "date-fns";
import { ChevronDown } from "lucide-react";

export default function TimelineEvent({ event, unaffectedPrice = null }) {
  const cat = categories[event.category] || categories.other;
  const [open, setOpen] = useState(false);
  let d = null;
  try {
    if (event.date) {
      const parsed = parseISO(event.date);
      if (!isNaN(parsed.getTime())) d = parsed;
    }
  } catch (_) {}
  const day = d ? format(d, "d") : "—";
  const month = d ? format(d, "MMM") : "";
  const year = d ? format(d, "yyyy") : "";
  const pct =
    event.price != null && unaffectedPrice != null && unaffectedPrice > 0
      ? (((event.price - unaffectedPrice) / unaffectedPrice) * 100).toFixed(1)
      : null;

  return (
    <li className="relative pl-[88px] pb-4">
      <div className="absolute left-0 top-0 w-[64px] text-right pr-3">
        <div className="font-body text-[15px] font-bold tabular-nums leading-none text-foreground">{day}</div>
        <div className="mt-0.5 font-body text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">{month}</div>
        <div className="font-body text-[10px] tabular-nums text-muted-foreground">{year}</div>
      </div>
      <span
        className="absolute left-[72px] top-[3px] -translate-x-1/2 h-2.5 w-2.5 rounded-full ring-[3px] ring-background"
        style={{ backgroundColor: cat.color }}
      />
      <div className="flex items-start justify-between gap-2">
        <h3 className="font-body text-[13.5px] font-bold leading-snug text-foreground">{event.title}</h3>
        <span
          className="mt-0.5 shrink-0 border px-1.5 py-0.5 font-body text-[9px] font-bold uppercase tracking-[0.14em]"
          style={{ color: cat.color, borderColor: cat.color, backgroundColor: cat.color + "14" }}
        >
          {cat.label}
        </span>
      </div>
      {event.price != null && (
        <div className="mt-0.5 flex items-baseline gap-2">
          <span className="font-body text-[18px] font-bold tabular-nums leading-none text-brand">${event.price}</span>
          {pct != null && <span className="font-body text-[11px] font-semibold tabular-nums text-muted-foreground">+{pct}%</span>}
        </div>
      )}
      {event.description && <p className="mt-0.5 font-body text-[12px] leading-snug text-muted-foreground">{event.description}</p>}
      {event.disclosure && (
        <div className="mt-1">
          <button
            type="button"
            onClick={() => setOpen((o) => !o)}
            className="inline-flex items-center gap-1 font-body text-[10px] font-bold uppercase tracking-[0.14em] text-brand hover:underline"
          >
            {open ? "Hide disclosure" : "See disclosure"}
            <ChevronDown className={`h-3 w-3 transition-transform ${open ? "rotate-180" : ""}`} />
          </button>
          {open && (
            <div className="mt-1.5 border-l-2 border-brand/40 bg-muted/40 px-3 py-2">
              <p className="font-heading text-[13px] leading-[1.5] text-foreground/85">{event.disclosure}</p>
            </div>
          )}
        </div>
      )}
    </li>
  );
}
