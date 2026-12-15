import React from "react";
import { tabGaps, tabNullReasons } from "./handoff";
import { FileWarning } from "lucide-react";

export default function TabPlaceholder({ tabKey, deal }) {
  const g = tabGaps[tabKey] || {};
  const reasons = tabNullReasons(deal, tabKey);
  return (
    <div className="p-5">
      <div className="border-l-2 border-accent/40 bg-paper2/30 px-4 py-4">
        <div className="flex items-center gap-2">
          <FileWarning className="h-4 w-4 text-accent" />
          <span className="font-ui text-[11px] font-bold uppercase tracking-[0.16em] text-accent">Not extracted</span>
        </div>
        <h4 className="mt-2 font-serif text-[16px] font-bold text-ink">
          No {String(g.label || tabKey).toLowerCase()} data extracted for this deal
        </h4>
        {g.belongs && (
          <p className="mt-1.5 font-ui text-[12px] leading-snug text-ink/80">
            <span className="font-semibold">What belongs here: </span>{g.belongs}
          </p>
        )}
        {reasons.length > 0 ? (
          <p className="mt-1 font-ui text-[12px] leading-snug text-inkLight">
            <span className="font-semibold text-ink/70">Why: </span>{reasons.join(" · ")}
          </p>
        ) : (
          <p className="mt-1 font-ui text-[12px] leading-snug text-inkLight">
            <span className="font-semibold text-ink/70">Why: </span>
            Not narrated in the Background of the Merger section of the proxy for this deal.
          </p>
        )}
      </div>
    </div>
  );
}
