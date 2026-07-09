import React from "react";

function Row({ label, value }) {
  return (
    <div className="flex items-baseline justify-between gap-3 border-b border-foreground/10 py-2 last:border-b-0">
      <dt className="min-w-0 font-body text-[11px] text-muted-foreground">{label}</dt>
      <dd className="shrink-0 font-body text-[13px] font-bold tabular-nums text-foreground">{value}</dd>
    </div>
  );
}

export default function ProcessTab({ deal }) {
  const funnel = (deal.funnel || []).filter((f) => f.count != null);
  const max = Math.max(1, ...funnel.map((f) => f.count));
  return (
    <div className="p-5">
      <p className="font-body text-xs leading-relaxed text-muted-foreground">How the field narrowed from initial outreach to a signed agreement.</p>
      <div className="mt-4 space-y-3">
        {funnel.map((f) => (
          <div key={f.stage}>
            <div className="flex items-baseline justify-between gap-2">
              <span className="font-body text-[11px] leading-snug text-foreground/80">{f.stage}</span>
              <span className="font-body text-[15px] font-bold tabular-nums text-foreground">{f.count}</span>
            </div>
            <div className="mt-1 h-3 w-full bg-muted">
              <div className="h-full bg-brand" style={{ width: `${(f.count / max) * 100}%` }} />
            </div>
          </div>
        ))}
      </div>
      {funnel.length > 1 && (
        <div className="mt-5">
          <div className="font-body text-[10px] font-bold uppercase tracking-[0.14em] text-brand">Stage-to-stage conversion</div>
          <dl className="mt-1">
            {funnel.slice(0, -1).map((f, i) => {
              const next = funnel[i + 1];
              const rate = f.count > 0 ? Math.round((next.count / f.count) * 100) : null;
              return <Row key={next.stage} label={`→ ${next.stage}`} value={rate != null ? `${rate}%` : "—"} />;
            })}
          </dl>
        </div>
      )}
    </div>
  );
}
