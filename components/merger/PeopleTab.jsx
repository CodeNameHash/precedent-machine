import React from "react";

function AdvisorRow({ label, advisor }) {
  if (!advisor || !advisor.firm) return null;
  return (
    <div className="py-2">
      <div className="font-body text-[10px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">{label}</div>
      <div className="mt-1 font-body text-sm font-bold text-foreground">{advisor.firm}</div>
      {advisor.people?.length > 0 && (
        <div className="mt-1 flex flex-wrap gap-1">
          {advisor.people.map((p) => (
            <span key={p} className="border border-foreground/25 px-1.5 py-0.5 font-body text-[11px] text-muted-foreground">{p}</span>
          ))}
        </div>
      )}
    </div>
  );
}

export default function PeopleTab({ deal, wide = false }) {
  const parties = deal.parties || [];
  return (
    <div className="space-y-3 p-5">
      <p className="font-body text-xs leading-relaxed text-muted-foreground">Parties, advisors, and named individuals referenced in the background of the merger section.</p>
      {parties.map((p) => (
        <div key={p.name} className="overflow-hidden border border-foreground/15 bg-background">
          <div className="flex items-center justify-between gap-2 border-b border-foreground/15 px-3.5 py-2.5">
            <h4 className="min-w-0 font-body text-[15px] font-bold tracking-tight text-foreground">{p.name}</h4>
            <span className="shrink-0 bg-foreground px-1.5 py-0.5 font-body text-[10px] font-semibold uppercase tracking-wide text-background">{p.role}</span>
          </div>
          <div className={`grid grid-cols-1 gap-x-4 px-3.5 sm:grid-cols-2 ${wide ? "lg:grid-cols-3" : ""}`}>
            <AdvisorRow label="Financial Advisor" advisor={p.financialAdvisor} />
            <AdvisorRow label="Legal Counsel" advisor={p.legalCounsel} />
          </div>
          {p.financing?.length > 0 && (
            <div className="px-3.5 pb-2">
              <div className="font-body text-[10px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">Financing</div>
              <div className="mt-1 flex flex-wrap gap-1">
                {p.financing.map((f) => (
                  <span key={f} className="border border-foreground/25 px-1.5 py-0.5 font-body text-[11px] text-muted-foreground">{f}</span>
                ))}
              </div>
            </div>
          )}
          {p.individuals?.length > 0 && (
            <div className="px-3.5 pb-3">
              <div className="font-body text-[10px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">Named Individuals</div>
              <ul className="mt-1 divide-y divide-foreground/10">
                {p.individuals.map((ind) => (
                  <li key={ind.name} className="flex items-baseline justify-between gap-2 py-1.5 font-body text-xs">
                    <span className="min-w-0 font-semibold text-foreground">{ind.name}</span>
                    <span className="shrink-0 text-right text-muted-foreground">{ind.title}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      ))}
    </div>
  );
}
