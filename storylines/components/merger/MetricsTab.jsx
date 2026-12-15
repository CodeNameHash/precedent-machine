import React from "react";
import { format, parseISO } from "date-fns";
import PriceTrajectoryChart from "./PriceTrajectoryChart";
import BasisHover from "./BasisHover";
import { usd, usdDelta, usdMillions, pct } from "@/lib/ui/format";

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
    <div className="bg-surface px-4 py-4">
      <div className="font-ui text-[11px] leading-snug text-[#757575]">{label}</div>
      <div className="mt-2.5 font-ui text-[22px] font-bold tabular-nums leading-none text-ink">
        <BasisHover basis={basis} align={align}>{value}</BasisHover>
      </div>
    </div>
  );
}

function Row({ label, value, basis = null }) {
  return (
    <div className="flex items-center justify-between border-b border-ink/10 px-3 py-2 last:border-b-0">
      <dt className="font-ui text-xs text-inkLight">{label}</dt>
      <dd className="font-ui text-xs font-semibold tabular-nums text-ink">
        <BasisHover basis={basis}>{value}</BasisHover>
      </dd>
    </div>
  );
}

function terminationFeeLabel(m) {
  if (m.terminationFeePct != null && m.terminationFeeValue != null)
    return `${pct(m.terminationFeePct)} (~${usdMillions(m.terminationFeeValue)})`;
  if (m.terminationFeePct != null) return pct(m.terminationFeePct);
  if (m.terminationFeeValue != null) return `~${usdMillions(m.terminationFeeValue)}`;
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
    m.finalPrice != null ? `${usd(m.finalPrice)}${deal.cvrs && deal.cvrs.present ? " + CVR" : " (cash)"}` : "—";

  return (
    <div className="space-y-6 p-5">
      <div>
        <div className="border-t-2 border-ink" />
        <h4 className="mb-3 mt-2 font-ui text-[13px] font-bold uppercase tracking-[0.14em] text-ink">Key Metrics</h4>
        <div className="grid grid-cols-3 gap-px bg-ink/15">
          <MetricCell label="Days, first contact to signing" value={m.daysFirstContactToSigning ?? "—"} basis={basis.daysFirstContactToSigning} align="left" />
          <MetricCell label="Total price bumps" value={bidHistory.length ? totalBumps : "—"} />
          <MetricCell label="Bidders in process" value={m.bidders ?? (bidders.length || "—")} />
          <MetricCell label="Premium to unaffected" value={pct(m.premium)} basis={basis.premium} align="left" />
          <MetricCell label="Final price per share" value={usd(m.finalPrice)} basis={basis.perSharePrice} />
          <MetricCell label="Enterprise value" value={usd(m.enterpriseValue)} basis={basis.enterpriseValue} align="right" />
        </div>
      </div>

      {bidHistory.length > 0 && (
        <div>
          <h4 className="mb-3 font-ui text-[13px] font-bold uppercase tracking-[0.14em] text-ink">Price Trajectory</h4>
          <div className="border border-ink/15 bg-surface p-3">
            <PriceTrajectoryChart deal={deal} />
          </div>
        </div>
      )}

      <div>
        <h4 className="mb-3 font-ui text-[13px] font-bold uppercase tracking-[0.14em] text-ink">Deal Terms</h4>
        <dl className="border border-ink/15 bg-surface">
          <Row label="Termination fee" value={terminationFeeLabel(m)} basis={basis.terminationFeePct} />
          <Row label="Matching period" value={m.matchingPeriodDays != null ? `${m.matchingPeriodDays} business days` : "—"} basis={basis.matchingPeriodDays} />
          <Row label="Per-share consideration" value={consideration} basis={basis.perSharePrice} />
          <Row label="Financing" value={financing} />
        </dl>
      </div>

      {bidHistory.length > 0 ? (
        <div>
          <h4 className="mb-3 font-ui text-[13px] font-bold uppercase tracking-[0.14em] text-ink">Bid History by Bidder</h4>
          <div className="min-w-0 overflow-x-auto border border-ink/15 bg-surface">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-ink/15 bg-paper2/40 text-left">
                  <th className="px-3 py-2 font-ui text-[10px] font-semibold uppercase tracking-wide text-inkLight">Date</th>
                  <th className="px-3 py-2 font-ui text-[10px] font-semibold uppercase tracking-wide text-inkLight">Bidder</th>
                  <th className="px-3 py-2 text-right font-ui text-[10px] font-semibold uppercase tracking-wide text-inkLight">Bid</th>
                  <th className="px-3 py-2 text-right font-ui text-[10px] font-semibold uppercase tracking-wide text-inkLight">Δ</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-ink/10">
                {bidHistory.map((b, i) => {
                  const same = bidHistory.filter((x) => x.bidder === b.bidder);
                  const idx = same.findIndex((x) => x === b);
                  const delta = idx > 0 && b.price != null && same[idx - 1].price != null ? b.price - same[idx - 1].price : null;
                  return (
                    <tr key={i} className="hover:bg-paper2/30">
                      <td className="whitespace-nowrap px-3 py-2 font-ui text-xs tabular-nums text-inkLight">{fmt(b.date)}</td>
                      <td className="px-3 py-2 font-ui text-xs text-ink/90">{shortName(b.bidder)}</td>
                      <td className="px-3 py-2 text-right font-ui text-sm font-bold tabular-nums text-ink">
                        {usd(b.price)}
                      </td>
                      <td className="px-3 py-2 text-right font-ui text-xs tabular-nums">
                        {delta != null && delta > 0 ? (
                          <span className="font-semibold text-accent">{usdDelta(delta)}</span>
                        ) : delta != null && delta < 0 ? (
                          <span className="font-semibold text-inkLight">{usdDelta(delta)}</span>
                        ) : (
                          <span className="text-inkLight">—</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {!wide && (
            <p className="mt-2 font-ui text-[10px] leading-snug text-inkLight">
              Narrow view — expand the panel for full detail, or see the Terms tab for how deal terms evolved across drafts.
            </p>
          )}
        </div>
      ) : (
        <p className="font-ui text-[11px] leading-snug text-inkLight">
          No priced bid history narrated in the Background section for this deal.
        </p>
      )}
    </div>
  );
}
