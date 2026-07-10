import React from "react";
import { format, parseISO } from "date-fns";
import PriceTrajectoryChart from "./PriceTrajectoryChart";
import BasisHover from "./BasisHover";

function fmt(d) {
  try {
    if (d) return format(parseISO(d), "MMM d, yyyy");
  } catch (_) {}
  return "—";
}

function shortName(bidder) {
  return String(bidder || "").split(" ")[0];
}

function bumpsByBidder(bidHistory) {
  const map = {};
  for (const b of bidHistory) {
    (map[b.bidder] = map[b.bidder] || []).push(b.price);
  }
  const res = {};
  for (const [k, arr] of Object.entries(map)) {
    let bumps = 0;
    for (let i = 1; i < arr.length; i++) if (arr[i] > arr[i - 1]) bumps++;
    res[k] = bumps;
  }
  return res;
}

function MetricCell({ label, value, basis = null, align = "left" }) {
  return (
    <div className="bg-background px-4 py-4">
      <div className="font-body text-[11px] leading-snug text-[#757575]">{label}</div>
      <div className="mt-2.5 font-body text-[22px] font-bold tabular-nums leading-none text-foreground">
        <BasisHover basis={basis} align={align}>{value}</BasisHover>
      </div>
    </div>
  );
}

function Row({ label, value, basis = null }) {
  return (
    <div className="flex items-center justify-between border-b border-foreground/10 px-3 py-2 last:border-b-0">
      <dt className="font-body text-xs text-muted-foreground">{label}</dt>
      <dd className="font-body text-xs font-semibold tabular-nums text-foreground">
        <BasisHover basis={basis}>{value}</BasisHover>
      </dd>
    </div>
  );
}

function terminationFeeLabel(m) {
  if (m.terminationFeePct != null && m.terminationFeeValue != null)
    return `${m.terminationFeePct}% (~$${m.terminationFeeValue}M)`;
  if (m.terminationFeePct != null) return `${m.terminationFeePct}%`;
  if (m.terminationFeeValue != null) return `~$${m.terminationFeeValue}M`;
  return "—";
}

export default function MetricsTab({ deal, wide = false }) {
  const m = deal.metrics || {};
  const basis = deal._basis || {};
  const bidHistory = deal.bidHistory || [];
  const bidders = deal.bidders || [];
  const bumps = bumpsByBidder(bidHistory);
  const totalBumps = Object.values(bumps).reduce((a, b) => a + b, 0);
  const acquirerParty = (deal.parties || []).find((p) => /acquirer/i.test(p.role || ""));
  const financing = acquirerParty && acquirerParty.financing?.length ? `Committed (${acquirerParty.financing.join(", ")})` : "—";
  const consideration =
    m.finalPrice != null ? `$${m.finalPrice}${deal.cvrs && deal.cvrs.present ? " + CVR" : " (cash)"}` : "—";

  return (
    <div className="space-y-6 p-5">
      <div>
        <div className="border-t-2 border-foreground" />
        <h4 className="mb-3 mt-2 font-body text-[13px] font-bold uppercase tracking-[0.14em] text-foreground">Key Metrics</h4>
        <div className="grid grid-cols-3 gap-px bg-foreground/15">
          <MetricCell label="Days, first contact to signing" value={m.daysFirstContactToSigning ?? "—"} basis={basis.daysFirstContactToSigning} align="left" />
          <MetricCell label="Total price bumps" value={bidHistory.length ? totalBumps : "—"} />
          <MetricCell label="Bidders in process" value={m.bidders ?? (bidders.length || "—")} />
          <MetricCell label="Premium to unaffected" value={m.premium != null ? `${m.premium}%` : "—"} basis={basis.premium} align="left" />
          <MetricCell label="Final price per share" value={m.finalPrice != null ? `$${Number(m.finalPrice).toFixed(2)}` : "—"} basis={basis.perSharePrice} />
          <MetricCell label="Enterprise value" value={m.enterpriseValue != null ? `$${m.enterpriseValue}` : "—"} basis={basis.enterpriseValue} align="right" />
        </div>
      </div>

      {bidHistory.length > 0 && (
        <div>
          <h4 className="mb-3 font-body text-[13px] font-bold uppercase tracking-[0.14em] text-foreground">Price Trajectory</h4>
          <div className="border border-foreground/15 bg-background p-3">
            <PriceTrajectoryChart deal={deal} />
          </div>
        </div>
      )}

      <div>
        <h4 className="mb-3 font-body text-[13px] font-bold uppercase tracking-[0.14em] text-foreground">Deal Terms</h4>
        <dl className="border border-foreground/15 bg-background">
          <Row label="Termination fee" value={terminationFeeLabel(m)} basis={basis.terminationFeePct} />
          <Row label="Matching period" value={m.matchingPeriodDays != null ? `${m.matchingPeriodDays} business days` : "—"} basis={basis.matchingPeriodDays} />
          <Row label="Per-share consideration" value={consideration} basis={basis.perSharePrice} />
          <Row label="Financing" value={financing} />
        </dl>
      </div>

      {bidHistory.length > 0 ? (
        <div>
          <h4 className="mb-3 font-body text-[13px] font-bold uppercase tracking-[0.14em] text-foreground">Bid History by Bidder</h4>
          <div className="min-w-0 overflow-x-auto border border-foreground/15 bg-background">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-foreground/15 bg-muted/40 text-left">
                  <th className="px-3 py-2 font-body text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">Date</th>
                  <th className="px-3 py-2 font-body text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">Bidder</th>
                  <th className="px-3 py-2 text-right font-body text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">Bid</th>
                  <th className="px-3 py-2 text-right font-body text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">Δ</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-foreground/10">
                {bidHistory.map((b, i) => {
                  const same = bidHistory.filter((x) => x.bidder === b.bidder);
                  const idx = same.findIndex((x) => x === b);
                  const delta = idx > 0 && b.price != null && same[idx - 1].price != null ? b.price - same[idx - 1].price : null;
                  return (
                    <tr key={i} className="hover:bg-muted/30">
                      <td className="whitespace-nowrap px-3 py-2 font-body text-xs tabular-nums text-muted-foreground">{fmt(b.date)}</td>
                      <td className="px-3 py-2 font-body text-xs text-foreground/90">{shortName(b.bidder)}</td>
                      <td className="px-3 py-2 text-right font-body text-sm font-bold tabular-nums text-foreground">
                        {b.price != null ? `$${b.price}` : "—"}
                      </td>
                      <td className="px-3 py-2 text-right font-body text-xs tabular-nums">
                        {delta != null && delta > 0 ? (
                          <span className="font-semibold text-brand">+{Math.round(delta * 100) / 100}</span>
                        ) : delta != null && delta < 0 ? (
                          <span className="font-semibold text-muted-foreground">{Math.round(delta * 100) / 100}</span>
                        ) : (
                          <span className="text-muted-foreground">—</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {!wide && (
            <p className="mt-2 font-body text-[10px] leading-snug text-muted-foreground">
              Narrow view — expand the panel for full detail, or see the Terms tab for how deal terms evolved across drafts.
            </p>
          )}
        </div>
      ) : (
        <p className="font-body text-[11px] leading-snug text-muted-foreground">
          No priced bid history narrated in the Background section for this deal.
        </p>
      )}
    </div>
  );
}
