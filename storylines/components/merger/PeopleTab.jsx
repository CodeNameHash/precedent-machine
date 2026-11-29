import React from "react";

function AdvisorRow({ label, advisor }) {
  if (!advisor || !advisor.firm) return null;
  return (
    <div className="py-2">
      <div className="font-ui text-[10px] font-semibold uppercase tracking-[0.14em] text-inkLight">{label}</div>
      <div className="mt-1 font-ui text-sm font-bold text-ink">{advisor.firm}</div>
      {advisor.people?.length > 0 && (
        <div className="mt-1 flex flex-wrap gap-1">
          {advisor.people.map((p) => (
            <span key={p} className="border border-ink/25 px-1.5 py-0.5 font-ui text-[11px] text-inkLight">{p}</span>
          ))}
        </div>
      )}
    </div>
  );
}

const HOLDER_KIND_LABELS = {
  institutional: "Institutional",
  founder: "Founder",
  activist: "Activist",
  sponsor: "Sponsor",
  insider: "Insider",
  other: "Holder",
};

/** Significant shareholders (holdings, D7). Stake shown only when stated. */
function ShareholdersBlock({ shareholders }) {
  if (!shareholders?.length) return null;
  return (
    <div className="px-3.5 pb-2">
      <div className="font-ui text-[10px] font-semibold uppercase tracking-[0.14em] text-inkLight">Significant Shareholders</div>
      <ul className="mt-1 divide-y divide-ink/10">
        {shareholders.map((s) => (
          <li key={s.name} className="flex items-baseline justify-between gap-2 py-1.5 font-ui text-xs">
            <span className="min-w-0">
              <span className="font-semibold text-ink">{s.name}</span>
              {s.kind && (
                <span className="ml-1.5 border border-ink/25 px-1 py-px text-[9px] font-semibold uppercase tracking-wide text-inkLight">
                  {HOLDER_KIND_LABELS[s.kind] || s.kind}
                </span>
              )}
            </span>
            <span className="shrink-0 text-right tabular-nums text-inkLight" title={s.stakeText || undefined}>
              {s.stakePct != null ? `${s.stakePct}%` : s.stakeText || "stake not stated"}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function PartyCard({ p, roleAccent }) {
  return (
    <div className="overflow-hidden border border-ink/15 bg-surface">
      <div className="flex items-center justify-between gap-2 border-b border-ink/15 px-3.5 py-2.5">
        <h4 className="min-w-0 font-ui text-[15px] font-bold tracking-tight text-ink">{p.name}</h4>
        <span className={`shrink-0 px-1.5 py-0.5 font-ui text-[10px] font-semibold uppercase tracking-wide ${roleAccent}`}>
          {p.role}
        </span>
      </div>
      <div className="grid grid-cols-1 gap-x-4 px-3.5">
        <AdvisorRow label="Financial Advisor" advisor={p.financialAdvisor} />
        <AdvisorRow label="Legal Counsel" advisor={p.legalCounsel} />
      </div>
      {p.financing?.length > 0 && (
        <div className="px-3.5 pb-2">
          <div className="font-ui text-[10px] font-semibold uppercase tracking-[0.14em] text-inkLight">Financing</div>
          <div className="mt-1 flex flex-wrap gap-1">
            {p.financing.map((f) => (
              <span key={f} className="border border-ink/25 px-1.5 py-0.5 font-ui text-[11px] text-inkLight">{f}</span>
            ))}
          </div>
        </div>
      )}
      <ShareholdersBlock shareholders={p.shareholders} />
      {p.individuals?.length > 0 && (
        <div className="px-3.5 pb-3">
          <div className="font-ui text-[10px] font-semibold uppercase tracking-[0.14em] text-inkLight">Named Individuals</div>
          <ul className="mt-1 divide-y divide-ink/10">
            {p.individuals.map((ind) => (
              <li key={ind.name} className="flex items-baseline justify-between gap-2 py-1.5 font-ui text-xs">
                <span className="min-w-0 font-semibold text-ink">{ind.name}</span>
                <span className="shrink-0 text-right text-inkLight">{ind.title}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

export default function PeopleTab({ deal, wide = false }) {
  const parties = deal.parties || [];
  const targetParties = parties.filter((p) => /target/i.test(p.role || ""));
  const buyerParties = parties.filter((p) => !/target/i.test(p.role || ""));

  return (
    <div className="p-5">
      <p className="font-ui text-xs leading-relaxed text-inkLight">
        Parties, advisors, shareholders, and named individuals referenced in the background of the merger section.
      </p>
      <div className={`mt-3 grid grid-cols-1 gap-3 ${wide ? "lg:grid-cols-2" : "xl:grid-cols-2"}`}>
        <div className="space-y-3">
          <div className="border-b-2 border-ink pb-1 font-ui text-[10px] font-bold uppercase tracking-[0.2em] text-ink">
            Target side
          </div>
          {targetParties.map((p) => (
            <PartyCard key={p.name} p={p} roleAccent="bg-ink text-surface" />
          ))}
        </div>
        <div className="space-y-3">
          <div className="border-b-2 border-accent pb-1 font-ui text-[10px] font-bold uppercase tracking-[0.2em] text-accent">
            Buyer side
          </div>
          {buyerParties.map((p) => (
            <PartyCard
              key={p.name}
              p={p}
              roleAccent={/selected/i.test(p.role || "") ? "bg-accent text-surface" : "border border-ink/25 text-inkLight"}
            />
          ))}
        </div>
      </div>
    </div>
  );
}
