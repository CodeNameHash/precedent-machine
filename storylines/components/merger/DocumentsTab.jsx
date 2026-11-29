import React, { useState, useMemo } from "react";
import { format, parseISO } from "date-fns";
import { ArrowRight, FileText, Link2 } from "lucide-react";

function fmtDate(d) {
  try {
    if (d) return format(parseISO(d), "MMM d, yyyy");
  } catch (_) {}
  return "Undated";
}

const VERSION_KIND_STYLES = {
  initial_draft: "border-foreground/30 text-foreground/80",
  markup: "border-[#1f5fae] text-[#1f5fae]",
  revised_draft: "border-[#0f6b5f] text-[#0f6b5f]",
  execution: "border-brand bg-brand text-background",
  unknown: "border-dashed border-foreground/30 text-muted-foreground",
};

function localHref(deepLink) {
  if (!deepLink) return null;
  try {
    const u = new URL(deepLink);
    return `${u.pathname}${u.search}${u.hash}`;
  } catch (_) {
    return deepLink;
  }
}

/** One agreement lineage: the chain of versions, in version_seq order. */
function AgreementChain({ chain }) {
  return (
    <div className="border border-foreground/15 bg-background">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-foreground/15 px-3.5 py-2">
        <div className="flex items-center gap-2">
          <FileText className="h-3.5 w-3.5 text-muted-foreground" />
          <h4 className="font-body text-[13.5px] font-bold text-foreground">
            {chain.type}
            {chain.counterparty && <span className="font-semibold text-muted-foreground"> · {chain.counterparty}</span>}
          </h4>
        </div>
        <span className="font-body text-[10px] tabular-nums text-muted-foreground">
          {chain.versions.length} version{chain.versions.length === 1 ? "" : "s"}
        </span>
      </div>
      <ol className="relative">
        <div className="absolute left-[17px] top-3 bottom-3 w-px bg-foreground/15" aria-hidden />
        {chain.versions.map((v, i) => (
          <li key={i} className="relative flex items-start gap-3 px-3.5 py-2">
            <span className="relative z-10 mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center border border-foreground/30 bg-background font-body text-[8px] font-bold tabular-nums text-muted-foreground">
              {v.versionSeq}
            </span>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-1.5">
                <span
                  className={`border px-1.5 py-0.5 font-body text-[9px] font-bold uppercase tracking-wide ${VERSION_KIND_STYLES[v.versionKind] || VERSION_KIND_STYLES.unknown}`}
                >
                  {v.kindLabel}
                </span>
                <span className="font-body text-[10px] tabular-nums text-muted-foreground">
                  {fmtDate(v.date)}
                  {v.dateKind === "interval" ? " (approx.)" : ""}
                </span>
                {v.deepLink && (
                  <a
                    href={localHref(v.deepLink)}
                    className="inline-flex items-center gap-0.5 font-body text-[9px] font-bold uppercase tracking-wide text-brand hover:underline"
                  >
                    <Link2 className="h-2.5 w-2.5" /> Span
                  </a>
                )}
              </div>
              {(v.from || v.to) && (
                <div className="mt-0.5 flex items-center gap-1.5 font-body text-[11px] text-muted-foreground">
                  <span className="font-semibold text-foreground/80">{v.from || "—"}</span>
                  <ArrowRight className="h-3 w-3" />
                  <span>{v.to || "—"}</span>
                </div>
              )}
              {v.openTerms?.length > 0 && (
                <div className="mt-1 flex flex-wrap gap-1">
                  {v.openTerms.map((t) => (
                    <span key={t} className="border border-foreground/25 px-1.5 py-0.5 font-body text-[10px] text-foreground/70">{t}</span>
                  ))}
                </div>
              )}
            </div>
          </li>
        ))}
      </ol>
    </div>
  );
}

/** v1 flat rows (deal objects exported before the L2 lineage layer). */
function FlatDocuments({ docs }) {
  return (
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
  );
}

export default function DocumentsTab({ deal }) {
  const chains = useMemo(() => deal.agreements || [], [deal.agreements]);
  const documents = useMemo(() => deal.documents || [], [deal.documents]);
  const hasChains = chains.length > 0;

  const chainTypes = useMemo(() => [...new Set(chains.map((c) => c.type).filter(Boolean))], [chains]);
  const docTypes = useMemo(() => [...new Set(documents.map((d) => d.type).filter(Boolean))], [documents]);
  const types = hasChains ? chainTypes : docTypes;
  const [activeType, setActiveType] = useState("all");

  const shownChains = useMemo(
    () => (activeType === "all" ? chains : chains.filter((c) => c.type === activeType)),
    [chains, activeType]
  );
  const shownDocs = useMemo(
    () => (activeType === "all" ? documents : documents.filter((d) => d.type === activeType)),
    [documents, activeType]
  );

  // openTerms enrichment attaches to flat rows; surface any that match a chain
  const openTermsByAgreement = useMemo(() => {
    const m = new Map();
    for (const d of documents) {
      if (d.agreementId && d.openTerms?.length) m.set(`${d.agreementId}|${d.versionSeq}`, d.openTerms);
    }
    return m;
  }, [documents]);

  return (
    <div className="p-5">
      {hasChains && (
        <p className="mb-3 font-body text-xs leading-relaxed text-muted-foreground">
          Agreements as lineages: each document is a chain of versions (draft → mark-up → revised → execution), never a
          bare “draft”.
        </p>
      )}
      <div className="mb-3 flex items-center gap-1.5 overflow-x-auto">
        <span className="font-body text-[10px] font-semibold uppercase tracking-[0.2em] text-muted-foreground">Type</span>
        {["all", ...types].map((t) => {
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
      {hasChains ? (
        <div className="space-y-3">
          {shownChains.map((c) => (
            <AgreementChain
              key={c.agreementId || c.id}
              chain={{
                ...c,
                versions: c.versions.map((v) => ({
                  ...v,
                  openTerms: openTermsByAgreement.get(`${c.agreementId}|${v.versionSeq}`) || [],
                })),
              }}
            />
          ))}
        </div>
      ) : (
        <FlatDocuments docs={shownDocs} />
      )}
    </div>
  );
}
