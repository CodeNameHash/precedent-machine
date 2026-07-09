import React from "react";
import TimelineEvent from "./TimelineEvent";

export default function Timeline({ events, unaffectedPrice = null }) {
  if (!events.length) {
    return (
      <div className="px-5 py-16 text-center font-body text-sm text-muted-foreground">
        No events match the current filters.
      </div>
    );
  }
  return (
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
  );
}
