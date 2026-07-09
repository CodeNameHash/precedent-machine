import React, { Fragment, useMemo } from "react";
import { LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, Legend, ResponsiveContainer } from "recharts";
import { format, parseISO } from "date-fns";

const PALETTE = ["#0A2D6B", "#B4530A", "#0f6b5f", "#1f5fae", "#6e6e6e", "#9a9a9a"];

const short = (b) => String(b || "").split(" ")[0];

function bidderColors(bidders) {
  const map = {};
  bidders.forEach((b, i) => {
    map[b] = PALETTE[i % PALETTE.length];
  });
  return map;
}

function fmtLabel(date) {
  try {
    return format(parseISO(date), "MMM d");
  } catch (_) {
    return date;
  }
}

/**
 * Real deal objects carry a flat cvrs shape ({present, maxValuePerShare,
 * triggerDescription}) with no per-bidder introduction date, so the CVR
 * ceiling (cash + max CVR) is drawn for the winning bidder from its final
 * bid onward — the point where the CVR entered the signed consideration.
 */
function buildChartData(deal) {
  const bidHistory = deal.bidHistory || [];
  const bidders = deal.bidders || [];
  const cvr = deal.cvrs && deal.cvrs.present && deal.cvrs.maxValuePerShare != null ? deal.cvrs : null;
  const winner = bidders.includes(deal.acquirer) ? deal.acquirer : bidders[0];
  const winnerBids = bidHistory.filter((b) => b.bidder === winner && b.date);
  const cvrFrom = cvr && winnerBids.length ? winnerBids[winnerBids.length - 1].date : null;

  const dates = [...new Set(bidHistory.map((b) => b.date).filter(Boolean))].sort();
  const last = {};
  const data = dates.map((date) => {
    const point = { date, label: fmtLabel(date) };
    for (const bidder of bidders) {
      const bid = bidHistory.find((b) => b.bidder === bidder && b.date === date);
      if (bid && bid.price != null) last[bidder] = bid.price;
      const cash = last[bidder] ?? null;
      point[`${bidder}|cash`] = cash;
      point[`${bidder}|cvr`] =
        cash != null && cvr && bidder === winner && cvrFrom && date >= cvrFrom
          ? Math.round((cash + cvr.maxValuePerShare) * 100) / 100
          : null;
    }
    return point;
  });
  return { data, winner, cvr };
}

function ChartTooltip({ active = false, payload = null, label = "", cvr = null }) {
  if (!active || !payload?.length) return null;
  const byBidder = {};
  for (const p of payload) {
    const [bidder, type] = p.dataKey.split("|");
    byBidder[bidder] = byBidder[bidder] || { color: p.color, cash: null, cvr: null };
    if (type === "cash") byBidder[bidder].cash = p.value;
    if (type === "cvr") byBidder[bidder].cvr = p.value;
  }
  return (
    <div className="border border-foreground/20 bg-background px-3 py-2 shadow-sm">
      <div className="font-body text-[10px] font-bold uppercase tracking-[0.14em] text-muted-foreground">{label}</div>
      <div className="mt-1.5 space-y-2">
        {Object.entries(byBidder).map(([bidder, d]) => (
          <div key={bidder} className="font-body text-[11px] leading-snug">
            <div className="flex items-center gap-1.5">
              <span className="inline-block h-2 w-2" style={{ backgroundColor: d.color }} />
              <span className="font-bold text-foreground">{short(bidder)}</span>
            </div>
            <div className="pl-3.5 text-muted-foreground">
              Cash: <span className="font-semibold tabular-nums text-foreground">${d.cash}</span>
            </div>
            {d.cvr != null && cvr && (
              <div className="pl-3.5 text-muted-foreground">
                CVR ceiling: <span className="font-semibold tabular-nums text-foreground">${d.cvr}</span>
                {cvr.triggerDescription && (
                  <div className="mt-0.5 max-w-[230px] text-[10px] leading-snug text-foreground/80">
                    Trigger: {cvr.triggerDescription}.
                  </div>
                )}
                <div className="mt-0.5 text-[10px] font-bold uppercase tracking-wide text-brand">
                  Not guaranteed and not valued at 100% of face value.
                </div>
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

export default function PriceTrajectoryChart({ deal }) {
  const { data, winner, cvr } = useMemo(() => buildChartData(deal), [deal]);
  const bidders = useMemo(() => deal.bidders || [], [deal.bidders]);
  const colors = useMemo(() => bidderColors(bidders), [bidders]);
  return (
    <div>
      <ResponsiveContainer width="100%" height={250}>
        <LineChart data={data} margin={{ top: 10, right: 16, left: 0, bottom: 0 }}>
          <CartesianGrid stroke="#e8e8e8" vertical={false} />
          <XAxis dataKey="label" tick={{ fontSize: 10, fill: "#6e6e6e" }} tickLine={false} axisLine={{ stroke: "#d9d9d9" }} />
          <YAxis width={40} tick={{ fontSize: 10, fill: "#6e6e6e" }} tickLine={false} axisLine={{ stroke: "#d9d9d9" }} tickFormatter={(v) => `$${v}`} domain={["dataMin - 5", "dataMax + 5"]} />
          <Tooltip content={<ChartTooltip cvr={cvr} />} cursor={{ stroke: "#0A2D6B", strokeDasharray: "3 3" }} />
          <Legend wrapperStyle={{ fontSize: 10, paddingTop: 8 }} iconType="plainline" />
          {bidders.map((bidder) => (
            <Fragment key={bidder}>
              <Line dataKey={`${bidder}|cash`} name={`${short(bidder)} (cash)`} stroke={colors[bidder]} strokeWidth={2} dot={{ r: 3 }} connectNulls={false} type="stepAfter" />
              {cvr && bidder === winner && (
                <Line dataKey={`${bidder}|cvr`} name={`${short(bidder)} CVR (upside)`} stroke={colors[bidder]} strokeWidth={1.5} strokeDasharray="4 3" dot={{ r: 2 }} connectNulls={false} type="stepAfter" />
              )}
            </Fragment>
          ))}
        </LineChart>
      </ResponsiveContainer>
      <p className="mt-2 font-body text-[10px] leading-snug text-muted-foreground">
        Solid lines: cash consideration.
        {cvr ? " Dotted line: contingent value right (CVR) ceiling (cash + max CVR) — not guaranteed and not valued at 100% of face. Hover for the CVR trigger and terms." : ""}
      </p>
    </div>
  );
}
