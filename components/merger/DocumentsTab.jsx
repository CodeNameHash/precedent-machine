import React, { useState, useMemo } from "react";
import { format, parseISO } from "date-fns";
import { ArrowRight, FileText } from "lucide-react";

function fmtDate(d) {
  try {
    if (d) return format(parseISO(d), "MMM d, yyyy");
  } catch (_) {}
  return "Undated";
}

export default function DocumentsTab({ deal }) {
  const documents = useMemo(() => deal.documents || [], [deal.documents]);
  const docTypes = useMemo(() => [...new Set(documents.map((d) => d.type).filter(Boolean))], [documents]);
  const [activeType, setActiveType] = useState("all");
  const docs = useMemo(
    () => (activeType === "all" ? documents : documents.filter((d) => d.type === activeType)),
    [documents, activeType]
  );

  return (
    <div className="p-5">
      <div className="mb-3 flex items-center gap-1.5 overflow-x-auto">
        <span className="font-body text-[10px] font-semibold uppercase tracking-[0.2em] text-muted-foreground">Type</span>
        {["all", ...docTypes].map((t) => {
          const active = activeType === t;
          return (
            <button
              key={t}
              type="button"
              onClick={() => setActiveType(t)}
              className={`shrink-0 border px-2 py-1 font-body text-[11px] font-semibold uppercase tracking-wide transition-colors ${
                active ? "border-brand bg-brand text-background" : "border-foreground/25 bg-background text-muted-foreground hover:text-foreground"
              }`}
            >
              {t === "all" ? "All" : t}
            </button>
          );
        })}
      </div>
      <div className="relative">
        <div className="absolute left-[7px] top-1 bottom-1 w-px bg-foreground/20" aria-hidden />
        <ol className="space-y-4">
          {docs.map((d) => (
            <li key={d.id} className="relative pl-10">
              <span className="absolute left-[7px] top-1 -translate-x-1/2 flex h-4 w-4 items-center justify-center border border-foreground/30 bg-background ring-[3px] ring-background">
                <FileText className="h-2.5 w-2.5 text-muted-foreground" />
              </span>
              <div className="border border-foreground/15 bg-background p-3.5">
                <div className="flex items-center justify-between gap-2">
                  <h4 className="font-body text-[14px] font-bold text-foreground">{d.name}</h4>
                  <span className="font-body text-[11px] tabular-nums text-muted-foreground">{fmtDate(d.date)}</span>
                </div>
                <div className="mt-1.5 flex flex-wrap items-center gap-1.5 font-body text-[11px] text-muted-foreground">
                  {d.type && <span className="border border-brand px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wide text-brand">{d.type}</span>}
                  {(d.from || d.to) && (
                    <>
                      <span className="font-semibold text-foreground/80">{d.from || "—"}</span>
                      <ArrowRight className="h-3 w-3" />
                      <span>{d.to || "—"}</span>
                    </>
                  )}
                </div>
                {d.openTerms?.length > 0 && (
                  <div className="mt-2.5">
                    <div className="font-body text-[10px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">Open Terms</div>
                    <div className="mt-1 flex flex-wrap gap-1">
                      {d.openTerms.map((t) => (
                        <span key={t} className="border border-foreground/25 px-1.5 py-0.5 font-body text-[11px] text-foreground/70">{t}</span>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </li>
          ))}
        </ol>
      </div>
    </div>
  );
}
