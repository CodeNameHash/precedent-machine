import React, { Fragment, useMemo } from "react";
import {
  LineChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
  ReferenceArea,
  ReferenceDot,
  ReferenceLine,
  ResponsiveContainer,
} from "recharts";
import { format, parseISO } from "date-fns";

// Price trajectory under the DATA-MODEL-V2.md §9 chart rules:
//  - contingent consideration (CVR / earnout / milestone) renders as a dotted
//    riser + hollow circle with the cap label, for EVERY bidder — never
//    summed into the firm cash line;
//  - a bidder exiting the process gets an X marker where its line ends;
//  - exclusivity shading is tinted in the HOLDER's line color and labelled.
// Reads deal.priceChart (v2 export). v1 objects without it degrade to the
// winner-only CVR reconstruction from bidHistory + cvrs.

const PALETTE = ["#0A2D6B", "#B4530A", "#0f6b5f", "#1f5fae", "#6e6e6e", "#9a9a9a"];

const short = (b) => {
  const toks = String(b || "").split(/\s+/);
  if (toks.length >= 2 && /^([0-9]+|[A-Z])$/.test(toks[1])) return `${toks[0]} ${toks[1]}`;
  return toks[0] || String(b || "");
};

function fmtLabel(date) {
  try {
    return format(parseISO(date), "MMM d");
  } catch (_) {
    return date;
  }
}

/** v1 deal objects: reconstruct a minimal priceChart (winner-only CVR). */
function pcFromV1(deal) {
  const bidHistory = deal.bidHistory || [];
  const bidders = deal.bidders || [];
  const cvr = deal.cvrs && deal.cvrs.present && deal.cvrs.maxValuePerShare != null ? deal.cvrs : null;
  const winner = bidders.includes(deal.acquirer) ? deal.acquirer : bidders[0];
  const series = bidders
    .map((b) => {
      const pts = bidHistory.filter((x) => x.bidder === b && x.date && x.price != null);
      return {
        bidder: b,
        isWinner: b === winner,
        points: pts.map((x, i) => ({
          date: x.date,
          kind: "priced",
          cash: x.price,
          ...(cvr && b === winner && i === pts.length - 1
            ? {
                cvrTop: Math.round((x.price + cvr.maxValuePerShare) * 100) / 100,
                cvrLabel: `+CVR up to $${cvr.maxValuePerShare}`,
              }
            : {}),
        })),
      };
    })
    .filter((s) => s.points.length);
  return series.length ? { series, exits: [], exclusivity: [] } : null;
}

function buildChart(pc) {
  const dateSet = new Set();
  for (const s of pc.series) for (const p of s.points) dateSet.add(p.date);
  for (const x of pc.exits || []) if (x.date) dateSet.add(x.date);
  for (const w of pc.exclusivity || []) {
    if (w.start) dateSet.add(w.start);
    if (w.end) dateSet.add(w.end);
  }
  const dates = [...dateSet].filter(Boolean).sort();
  const exitByBidder = Object.fromEntries((pc.exits || []).map((x) => [x.bidder, x.date]));
  const pointByKey = new Map();
  for (const s of pc.series) for (const p of s.points) pointByKey.set(`${s.bidder}|${p.date}`, p);

  const last = {};
  const rows = dates.map((date) => {
    const row = { date };
    for (const s of pc.series) {
      const p = pointByKey.get(`${s.bidder}|${date}`);
      if (p) last[s.bidder] = p.cash;
      const exited = exitByBidder[s.bidder] && date > exitByBidder[s.bidder];
      row[`${s.bidder}|cash`] = exited ? null : (last[s.bidder] ?? null);
    }
    return row;
  });

  // dotted risers: every contingent component, every bidder
  const risers = [];
  pc.series.forEach((s, si) => {
    const withCvr = s.points.filter((p) => p.cvrTop != null);
    withCvr.forEach((p, i) => {
      risers.push({
        bidder: s.bidder,
        seriesIndex: si,
        date: p.date,
        cash: p.cash,
        cvrTop: p.cvrTop,
        cvrLabel: p.cvrLabel,
        labelled: i === withCvr.length - 1,
      });
    });
  });

  // exit X markers at the carried line value
  const rowByDate = new Map(rows.map((r) => [r.date, r]));
  const exits = (pc.exits || [])
    .map((x) => {
      const row = rowByDate.get(x.date);
      const y = row ? row[`${x.bidder}|cash`] : null;
      return y != null ? { ...x, y } : null;
    })
    .filter(Boolean);

  const values = [];
  for (const r of rows) for (const k of Object.keys(r)) if (k !== "date" && r[k] != null) values.push(r[k]);
  for (const p of risers) values.push(p.cvrTop);
  const domain = values.length
    ? [Math.floor(Math.min(...values)) - 5, Math.ceil(Math.max(...values)) + 5]
    : ["dataMin - 5", "dataMax + 5"];

  const lastDate = dates[dates.length - 1] || null;
  const windows = (pc.exclusivity || [])
    .filter((w) => w.start)
    .map((w) => ({ ...w, end: w.end || lastDate }));

  return { rows, risers, exits, domain, windows, risersByDate: groupRisers(risers) };
}

function groupRisers(risers) {
  const m = {};
  for (const r of risers) (m[r.date] = m[r.date] || []).push(r);
  return m;
}

function bidderColors(series) {
  const map = {};
  series.forEach((s, i) => {
    map[s.bidder] = PALETTE[i % PALETTE.length];
  });
  return map;
}

function ExitX({ cx = null, cy = null, color }) {
  if (cx == null || cy == null) return null;
  return (
    <g stroke={color} strokeWidth={2} strokeLinecap="round">
      <line x1={cx - 4.5} y1={cy - 4.5} x2={cx + 4.5} y2={cy + 4.5} />
      <line x1={cx - 4.5} y1={cy + 4.5} x2={cx + 4.5} y2={cy - 4.5} />
    </g>
  );
}

function HollowCircle({ cx = null, cy = null, color }) {
  if (cx == null || cy == null) return null;
  return <circle cx={cx} cy={cy} r={4} fill="#ffffff" stroke={color} strokeWidth={1.5} />;
}

function ChartTooltip({ active = false, payload = null, label = "", risersByDate = {}, exits = [], colors = {} }) {
  if (!active || !payload?.length) return null;
  const byBidder = {};
  for (const p of payload) {
    const [bidder] = String(p.dataKey).split("|");
    if (p.value == null) continue;
    byBidder[bidder] = { color: p.color, cash: p.value };
  }
  const risers = risersByDate[label] || [];
  const dayExits = exits.filter((x) => x.date === label);
  return (
    <div className="border border-foreground/20 bg-background px-3 py-2 shadow-sm">
      <div className="font-body text-[10px] font-bold uppercase tracking-[0.14em] text-muted-foreground">{fmtLabel(label)}</div>
      <div className="mt-1.5 space-y-2">
        {Object.entries(byBidder).map(([bidder, d]) => {
          const riser = risers.find((r) => r.bidder === bidder);
          return (
            <div key={bidder} className="font-body text-[11px] leading-snug">
              <div className="flex items-center gap-1.5">
                <span className="inline-block h-2 w-2" style={{ backgroundColor: d.color }} />
                <span className="font-bold text-foreground">{short(bidder)}</span>
              </div>
              <div className="pl-3.5 text-muted-foreground">
                Firm cash: <span className="font-semibold tabular-nums text-foreground">${d.cash}</span>
              </div>
              {riser && (
                <div className="pl-3.5 text-muted-foreground">
                  Contingent ceiling: <span className="font-semibold tabular-nums text-foreground">${riser.cvrTop}</span>
                  {riser.cvrLabel && <span className="ml-1 text-[10px]">({riser.cvrLabel})</span>}
                  <div className="mt-0.5 text-[10px] font-bold uppercase tracking-wide text-brand">
                    Not guaranteed, not valued at face.
                  </div>
                </div>
              )}
            </div>
          );
        })}
        {dayExits.map((x) => (
          <div key={x.bidder} className="font-body text-[10px] font-bold uppercase tracking-wide" style={{ color: colors[x.bidder] }}>
            ✕ {x.label}
          </div>
        ))}
      </div>
    </div>
  );
}

export default function PriceTrajectoryChart({ deal }) {
  const pc = useMemo(() => deal.priceChart || pcFromV1(deal), [deal]);
  const chart = useMemo(() => (pc ? buildChart(pc) : null), [pc]);
  const colors = useMemo(() => (pc ? bidderColors(pc.series) : {}), [pc]);
  if (!pc || !chart || !chart.rows.length) return null;

  const cvrTrigger = deal.cvrs && deal.cvrs.present ? deal.cvrs.triggerDescription : null;
  const hasRisers = chart.risers.length > 0;

  return (
    <div>
      <ResponsiveContainer width="100%" height={260}>
        <LineChart data={chart.rows} margin={{ top: 18, right: 16, left: 0, bottom: 0 }}>
          <CartesianGrid stroke="#e8e8e8" vertical={false} />
          <XAxis
            dataKey="date"
            tickFormatter={fmtLabel}
            tick={{ fontSize: 10, fill: "#6e6e6e" }}
            tickLine={false}
            axisLine={{ stroke: "#d9d9d9" }}
          />
          <YAxis
            width={40}
            tick={{ fontSize: 10, fill: "#6e6e6e" }}
            tickLine={false}
            axisLine={{ stroke: "#d9d9d9" }}
            tickFormatter={(v) => `$${v}`}
            domain={chart.domain}
            allowDataOverflow={false}
          />
          {/* exclusivity shading: tinted in the HOLDER's line color + label (§9) */}
          {chart.windows.map((w, i) => {
            const color = (w.holder && colors[w.holder]) || "#9a9a9a";
            return (
              <ReferenceArea
                key={`excl-${i}`}
                x1={w.start}
                x2={w.end}
                fill={color}
                fillOpacity={0.08}
                stroke={color}
                strokeOpacity={0.25}
                strokeDasharray="2 3"
                label={{
                  value: `${w.label}, ${fmtLabel(w.start)}–${w.end && !w.openEnded ? fmtLabel(w.end) : "…"}`,
                  position: i % 2 === 0 ? "insideTopLeft" : "insideBottomLeft",
                  fontSize: 9,
                  fill: color,
                  fontWeight: 700,
                }}
              />
            );
          })}
          <Tooltip
            content={<ChartTooltip risersByDate={chart.risersByDate} exits={chart.exits} colors={colors} />}
            cursor={{ stroke: "#0A2D6B", strokeDasharray: "3 3" }}
          />
          <Legend wrapperStyle={{ fontSize: 10, paddingTop: 8 }} iconType="plainline" />
          {pc.series.map((s) => (
            <Line
              key={s.bidder}
              dataKey={`${s.bidder}|cash`}
              name={`${short(s.bidder)} (firm cash)`}
              stroke={colors[s.bidder]}
              strokeWidth={2}
              dot={{ r: 3 }}
              connectNulls={false}
              type="stepAfter"
              isAnimationActive={false}
            />
          ))}
          {/* contingent consideration: dotted riser + hollow circle + cap label, every bidder (§9) */}
          {chart.risers.map((r, i) => (
            <Fragment key={`riser-${i}`}>
              <ReferenceLine
                segment={[
                  { x: r.date, y: r.cash },
                  { x: r.date, y: r.cvrTop },
                ]}
                stroke={colors[r.bidder]}
                strokeDasharray="3 3"
                strokeWidth={1.5}
                ifOverflow="extendDomain"
              />
              <ReferenceDot
                x={r.date}
                y={r.cvrTop}
                shape={<HollowCircle color={colors[r.bidder]} />}
                ifOverflow="extendDomain"
                label={
                  r.labelled
                    ? {
                        value: `up to $${r.cvrTop}`,
                        position: r.seriesIndex % 2 === 0 ? "top" : "left",
                        fontSize: 9,
                        fill: colors[r.bidder],
                        fontWeight: 700,
                      }
                    : undefined
                }
              />
            </Fragment>
          ))}
          {/* bidder exits: X marker where the party drops out (§9) */}
          {chart.exits.map((x, i) => (
            <ReferenceDot
              key={`exit-${i}`}
              x={x.date}
              y={x.y}
              shape={<ExitX color={colors[x.bidder]} />}
              label={{ value: x.label, position: "left", fontSize: 9, fill: colors[x.bidder], fontWeight: 700 }}
            />
          ))}
        </LineChart>
      </ResponsiveContainer>
      <p className="mt-2 font-body text-[10px] leading-snug text-muted-foreground">
        Solid step lines: firm cash consideration.
        {hasRisers
          ? " Dotted risers with hollow circles: contingent consideration ceiling (CVR / milestone cap) — shown for every bidder, never summed into the firm line."
          : ""}
        {chart.exits.length ? " ✕ marks a bidder leaving the process." : ""}
        {chart.windows.length ? " Shaded bands: exclusivity, tinted in the holder's color." : ""}
        {cvrTrigger ? ` CVR trigger: ${cvrTrigger}.` : ""}
      </p>
    </div>
  );
}
