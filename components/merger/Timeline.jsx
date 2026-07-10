import React, { useState } from "react";
import TimelineEvent from "./TimelineEvent";
import { categories } from "./categories";
import { ChevronDown, Inbox } from "lucide-react";

/**
 * Genuinely unresolved occurrences never dangle at the timeline end
 * (DATA-MODEL-V2.md §8 point 1): they live in a named review tray. The
 * resolver refused to guess these dates; a human review answer will date
 * them (corrections backend feeds eval fixtures).
 */
function UndatedTray({ events }) {
  const [open, setOpen] = useState(false);
  if (!events.length) return null;
  return (
    <div className="mx-5 mb-4 border border-dashed border-foreground/30 bg-muted/20">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="flex w-full items-center justify-between gap-2 px-3.5 py-2.5 text-left"
      >
        <span className="flex items-center gap-2">
          <Inbox className="h-3.5 w-3.5 text-brand" />
          <span className="font-body text-[10px] font-bold uppercase tracking-[0.18em] text-brand">Review tray</span>
          <span className="font-body text-[11px] text-muted-foreground">
            {events.length} occurrence{events.length === 1 ? "" : "s"} without a resolvable date
          </span>
        </span>
        <ChevronDown className={`h-3.5 w-3.5 text-muted-foreground transition-transform ${open ? "rotate-180" : ""}`} />
      </button>
      {!open && (
        <p className="px-3.5 pb-2.5 font-body text-[10px] leading-snug text-muted-foreground">
          The resolver found no anchor to date these against and will not guess. They are queued for human review, not
          hidden.
        </p>
      )}
      {open && (
        <ul className="divide-y divide-foreground/10 border-t border-dashed border-foreground/20">
          {events.map((e) => {
            const cat = categories[e.category] || categories.other;
            return (
              <li key={e.id} className="px-3.5 py-2">
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-start gap-2">
                    <span
                      className="mt-1 h-2 w-2 shrink-0 rounded-full border border-dashed bg-background"
                      style={{ borderColor: cat.color }}
                    />
                    <div>
                      <div className="font-body text-[12.5px] font-bold leading-snug text-foreground">{e.title}</div>
                      {e.description && (
                        <p className="mt-0.5 font-body text-[11px] leading-snug text-muted-foreground">{e.description}</p>
                      )}
                    </div>
                  </div>
                  <span className="mt-0.5 shrink-0 border border-foreground/25 px-1.5 py-0.5 font-body text-[8px] font-bold uppercase tracking-[0.14em] text-muted-foreground">
                    Undated
                  </span>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

export default function Timeline({ events, undatedEvents = [], unaffectedPrice = null }) {
  if (!events.length && !undatedEvents.length) {
    return (
      <div className="px-5 py-16 text-center font-body text-sm text-muted-foreground">
        No events match the current filters.
      </div>
    );
  }
  return (
    <div>
      {events.length > 0 && (
        <div className="px-5 py-3">
          <div className="relative">
            <div className="absolute left-[72px] top-1 bottom-1 w-px bg-foreground/20" aria-hidden />
            <ol className="space-y-0">
              {events.map((e) => (
                <TimelineEvent key={e.id} event={e} unaffectedPrice={unaffectedPrice} />
              ))}
            </ol>
          </div>
        </div>
      )}
      <UndatedTray events={undatedEvents} />
    </div>
  );
}
