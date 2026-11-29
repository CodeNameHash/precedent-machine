// WP6 process chart — editorial unit in the Economist/Bloomberg idiom:
// takeaway headline + subtitle, gridline-only axes (no frame, no ticks),
// direct labeling, annotation callouts, restrained palette (one accent for
// the winner), source line from the filings table. Client component: brush +
// on-chart drag zoom, clustering, layer pins, tooltip/popover.

import { useMemo, useRef, useState, useCallback } from 'react';
import { useRouter } from 'next/router';

const W = 1200;
const L = 64; // left gutter (y labels sit ON gridlines, right-aligned into plot)
const R = 150; // right gutter: direct line-end labels
const PW = W - L - R;
const STRIP_H = 54;
const SUB_H = 26;
const BRUSH_H = 26;
const DAY = 24 * 3600 * 1000;

// Winner = the app accent. Losers = muted, desaturated. Neutral events = warm gray.
const WINNER_COLOR = 'var(--accent)';
const LOSER_COLORS = ['#8a8782', '#9b8d76', '#7d8a99', '#a08d9b', '#8fa08f', '#a6a39d', '#b0a08a', '#93a3a8'];

const TAB_CATS = {
  overview: ['milestone', 'doc', 'bid'],
  'key-terms': ['term'],
  conflicts: ['conflict'],
  documentation: ['doc'],
  parties: ['meeting', 'bid'],
  background: ['milestone', 'doc', 'conflict', 'term', 'meeting', 'board', 'bid', 'pressure', 'other'],
};
const LAYER_OPTIONS = [
  ['doc', 'Documentation'],
  ['bid', 'Bids'],
  ['conflict', 'Conflicts'],
  ['board', 'Board'],
  ['meeting', 'Meetings'],
  ['pressure', 'Outside pressure'],
];

function shapeFor(tags) {
  if (tags.includes('milestone')) return 'diamond';
  if (tags.includes('exclusivity-request')) return 'ring';
  if (tags.includes('doc')) return 'square';
  if (tags.includes('bid')) return 'triangle';
  if (tags.includes('conflict')) return 'ring';
  return 'circle';
}

function Marker({ x, y, shape, color, unverified, dim, r = 3.6 }) {
  const cls = `pcm${unverified ? ' pcm-unv' : ''}${dim ? ' pcm-dim' : ''}`;
  const common = { className: cls, style: color ? { fill: color } : undefined };
  if (shape === 'square') return <rect x={x - r + 0.5} y={y - r + 0.5} width={2 * r - 1} height={2 * r - 1} rx={1} {...common} />;
  if (shape === 'diamond')
    return <rect x={x - r} y={y - r} width={2 * r} height={2 * r} transform={`rotate(45 ${x} ${y})`} rx={1} {...common} />;
  if (shape === 'triangle') return <path d={`M ${x} ${y - r} L ${x + r} ${y + r - 1} L ${x - r} ${y + r - 1} Z`} {...common} />;
  if (shape === 'ring')
    return <circle cx={x} cy={y} r={r - 0.6} className={`${cls} pcm-ring`} style={color ? { stroke: color } : undefined} />;
  return <circle cx={x} cy={y} r={r - 0.8} {...common} />;
}

function fmtMs(ms) {
  return new Date(ms).toISOString().slice(0, 10);
}
const SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** Nice round y ticks (1/2/2.5/5 steps), ~4 lines. */
function niceTicks(lo, hi, count = 4) {
  if (!(hi > lo)) return [lo];
  const raw = (hi - lo) / count;
  const mag = Math.pow(10, Math.floor(Math.log10(raw)));
  const norm = raw / mag;
  const step = (norm >= 5 ? 10 : norm >= 2.5 ? 5 : norm >= 2 ? 2.5 : norm >= 1 ? 2 : 1) * mag;
  const start = Math.ceil(lo / step) * step;
  const out = [];
  for (let v = start; v <= hi + 1e-9; v += step) out.push(Number(v.toFixed(4)));
  return out;
}

/** Sparse month ticks: first/last labels anchored, months between. */
function buildTicks(d0, d1) {
  const out = [];
  const span = d1 - d0;
  const start = new Date(d0);
  const cursor = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth(), 1));
  if (cursor.getTime() < d0) cursor.setUTCMonth(cursor.getUTCMonth() + 1);
  const months = span / (30.44 * DAY);
  const every = months > 30 ? 3 : months > 14 ? 2 : 1;
  let i = 0;
  while (cursor.getTime() <= d1) {
    const m = cursor.getUTCMonth();
    out.push({
      ms: cursor.getTime(),
      label: i % every === 0 ? `${SHORT[m]}${m === 0 ? ` ’${String(cursor.getUTCFullYear()).slice(2)}` : ''}` : null,
      minor: false,
    });
    cursor.setUTCMonth(m + 1);
    i += 1;
  }
  if (span < 120 * DAY) {
    const wk = new Date(d0);
    wk.setUTCDate(wk.getUTCDate() + ((8 - wk.getUTCDay()) % 7));
    for (let t = wk.getTime(); t <= d1; t += 7 * DAY) out.push({ ms: t, label: null, minor: true });
  }
  return out;
}

export default function ProcessChart({ view, deal, activeTab, selectedBidders, storylineByEvent }) {
  const router = useRouter();
  const wrapRef = useRef(null);
  const svgRef = useRef(null);
  const [domain, setDomain] = useState(null);
  const [layers, setLayers] = useState([]);
  const [layersOpen, setLayersOpen] = useState(false);
  const [tip, setTip] = useState(null);
  const [zoomSel, setZoomSel] = useState(null); // {x0,x1} during on-chart drag
  const drag = useRef(null);

  const { domains, milestones, tints, priceSeries, bidders, strip, undated, story } = view;
  const full = domains ? domains.full : null;
  const proc = domains ? domains.process : null;
  const [d0, d1] = domain || proc || full || [0, 1];

  const selected = selectedBidders; // Set | null
  const isDimBidder = useCallback((id) => Boolean(selected && !selected.has(id)), [selected]);

  const x = useCallback((ms) => L + ((ms - d0) / Math.max(d1 - d0, 1)) * PW, [d0, d1]);
  const inDomain = useCallback((ms) => ms >= d0 && ms <= d1, [d0, d1]);

  const brushX = useCallback(
    (ms) => {
      if (!full) return L;
      if (domains.contextBreak && proc) {
        const split = proc[0];
        if (ms <= split) return L + ((ms - full[0]) / Math.max(split - full[0], 1)) * (PW * 0.15);
        return L + PW * 0.15 + ((ms - split) / Math.max(full[1] - split, 1)) * (PW * 0.85);
      }
      return L + ((ms - full[0]) / Math.max(full[1] - full[0], 1)) * PW;
    },
    [full, proc, domains]
  );
  const brushXInv = useCallback(
    (px) => {
      const t = (px - L) / PW;
      if (domains && domains.contextBreak && proc && full) {
        if (t <= 0.15) return full[0] + (t / 0.15) * (proc[0] - full[0]);
        return proc[0] + ((t - 0.15) / 0.85) * (full[1] - proc[0]);
      }
      return full ? full[0] + t * (full[1] - full[0]) : 0;
    },
    [full, proc, domains]
  );
  const mainXInv = useCallback((px) => d0 + ((px - L) / PW) * (d1 - d0), [d0, d1]);

  /* ---------- price geometry (offscale-aware) ---------- */
  const priceData = useMemo(() => {
    const values = [];
    let pricedCount = 0;
    for (const s of priceSeries) {
      for (const p of s.points) {
        if (p.offscale) continue;
        if (p.value !== null && p.value !== undefined) values.push(p.value);
        if (p.cvrTop) values.push(p.cvrTop);
        if (p.kind === 'priced') pricedCount += 1;
      }
    }
    const vMin = values.length ? Math.min(...values) : 0;
    const vMax = values.length ? Math.max(...values) : 1;
    const pad = (vMax - vMin) * 0.06 || vMax * 0.05 || 1;
    return { values, pricedCount, lo: Math.max(0, vMin - pad), hi: vMax + pad };
  }, [priceSeries]);

  const hasAnyPrice = priceData.values.length > 0;
  const PRICE_H = !priceSeries.length ? 0 : !hasAnyPrice ? 84 : priceData.pricedCount > 1 ? 280 : 110;
  const priceTop = 40; // room for callout labels
  const yTicks = hasAnyPrice ? niceTicks(priceData.lo, priceData.hi, 4) : [];
  const py = useCallback(
    (v) => {
      if (v === null || v === undefined || priceData.hi === priceData.lo) return priceTop + (PRICE_H - 40) / 2;
      return priceTop + 6 + (1 - (v - priceData.lo) / (priceData.hi - priceData.lo)) * (PRICE_H - 40);
    },
    [priceData, PRICE_H]
  );

  /* ---------- strip rows ---------- */
  const baseCats = TAB_CATS[activeTab] || TAB_CATS.background;
  const pinned = layers.filter((c) => !baseCats.includes(c)).slice(0, 3);
  const rows = [
    { cats: baseCats, label: null },
    ...pinned.map((c) => ({ cats: [c], label: (LAYER_OPTIONS.find(([k]) => k === c) || [c, c])[1] })),
  ];
  const stripEvents = useCallback((cats) => strip.filter((e) => e.tags.some((t) => cats.includes(t))), [strip]);
  const clusterRow = useCallback(
    (evts) => {
      const inView = evts.filter((e) => inDomain(Date.parse(e.date))).sort((a, b) => a.date.localeCompare(b.date));
      const clusters = [];
      for (const e of inView) {
        const px = x(Date.parse(e.date));
        const last = clusters[clusters.length - 1];
        if (last && px - last.x < 13) {
          last.items.push(e);
          last.x = (last.x * (last.items.length - 1) + px) / last.items.length;
        } else clusters.push({ x: px, items: [e] });
      }
      return {
        clusters,
        before: evts.filter((e) => Date.parse(e.date) < d0).length,
        after: evts.filter((e) => Date.parse(e.date) > d1).length,
      };
    },
    [inDomain, x, d0, d1]
  );

  /* ---------- layout ---------- */
  const stripTop = PRICE_H + 26;
  const stripsH = STRIP_H + pinned.length * SUB_H;
  const brushTop = stripTop + stripsH + 12;
  const H = brushTop + BRUSH_H + 20;
  const plotBottom = stripTop + stripsH;
  const ticks = useMemo(() => buildTicks(d0, d1), [d0, d1]);

  /* ---------- interactions ---------- */
  const relPos = (evt) => {
    const rect = wrapRef.current.getBoundingClientRect();
    return { x: evt.clientX - rect.left, y: evt.clientY - rect.top };
  };
  const svgPx = (evt) => {
    const rect = svgRef.current.getBoundingClientRect();
    return { x: ((evt.clientX - rect.left) / rect.width) * W, y: ((evt.clientY - rect.top) / rect.height) * H };
  };
  const showTip = (evt, lines, links = null, pinnedTip = false) => {
    const p = relPos(evt);
    setTip((old) => {
      if (old && old.pinned && !pinnedTip) return old;
      return { x: Math.min(p.x + 12, 760), y: p.y + 12, lines, links, pinned: pinnedTip };
    });
  };
  const hideTip = () => setTip((old) => (old && old.pinned ? old : null));

  const eventLinks = (e) => {
    const links = [{ href: `/storylines/legacy/classic/${deal.deal_id}?tab=background&event=${e.id}#mk-${e.id}`, label: 'View in Background' }];
    for (const h of storylineByEvent[e.id] || []) links.push({ href: null, label: h });
    return links;
  };

  const setDomainClamped = (a, b) => {
    if (b - a < DAY) return;
    setDomain([a, b]);
  };
  const onSvgMouseDown = (evt) => {
    const p = svgPx(evt);
    if (p.y >= brushTop && p.y <= brushTop + BRUSH_H) {
      const b0 = brushX(d0);
      const b1 = brushX(d1);
      drag.current = { kind: 'brush', startPx: p.x, startDomain: [d0, d1], mode: p.x > b0 && p.x < b1 ? 'move' : 'select' };
      evt.preventDefault();
    } else if (p.y < plotBottom && p.x >= L && p.x <= L + PW) {
      drag.current = { kind: 'zoom', startPx: p.x };
      setZoomSel({ x0: p.x, x1: p.x });
      evt.preventDefault();
    }
  };
  const onSvgMouseMove = (evt) => {
    if (!drag.current) return;
    const p = svgPx(evt);
    if (drag.current.kind === 'zoom') {
      setZoomSel({ x0: Math.min(drag.current.startPx, p.x), x1: Math.max(drag.current.startPx, p.x) });
      return;
    }
    if (drag.current.mode === 'select') {
      setDomainClamped(brushXInv(Math.min(drag.current.startPx, p.x)), brushXInv(Math.max(drag.current.startPx, p.x)));
    } else {
      const dMs = brushXInv(p.x) - brushXInv(drag.current.startPx);
      const [s0, s1] = drag.current.startDomain;
      const span = s1 - s0;
      let n0 = s0 + dMs;
      if (full) n0 = Math.max(full[0], Math.min(n0, full[1] - span));
      setDomain([n0, n0 + span]);
    }
  };
  const onSvgMouseUp = () => {
    if (drag.current && drag.current.kind === 'zoom' && zoomSel) {
      if (zoomSel.x1 - zoomSel.x0 > 14) setDomainClamped(mainXInv(zoomSel.x0), mainXInv(zoomSel.x1));
      setZoomSel(null);
    }
    drag.current = null;
  };
  const zoomBy = (factor) => {
    const mid = (d0 + d1) / 2;
    let span = (d1 - d0) * factor;
    if (full) span = Math.min(span, full[1] - full[0]);
    let a = mid - span / 2;
    let b = mid + span / 2;
    if (full) {
      if (a < full[0]) {
        a = full[0];
        b = a + span;
      }
      if (b > full[1]) {
        b = full[1];
        a = b - span;
      }
    }
    setDomainClamped(a, b);
  };
  const pan = (dir) => {
    const span = d1 - d0;
    let a = d0 + span * 0.6 * dir;
    let b = d1 + span * 0.6 * dir;
    if (full) {
      if (a < full[0]) {
        a = full[0];
        b = a + span;
      }
      if (b > full[1]) {
        b = full[1];
        a = b - span;
      }
    }
    setDomain([a, b]);
  };
  const clusterClick = (evt, cluster) => {
    evt.stopPropagation();
    if (cluster.items.length === 1 || d1 - d0 < 21 * DAY) {
      const list = cluster.items.slice(0, 9);
      showTip(
        evt,
        cluster.items.length === 1
          ? [`${list[0].date} — ${list[0].type.replace(/_/g, ' ')}`, list[0].summary, list[0].unverified ? 'UNVERIFIED extraction' : null]
          : [`${cluster.items.length} events`],
        cluster.items.length === 1
          ? eventLinks(list[0])
          : list.map((e) => ({
              href: `/storylines/legacy/classic/${deal.deal_id}?tab=background&event=${e.id}#mk-${e.id}`,
              label: `${e.date} · ${e.type.replace(/_/g, ' ').slice(0, 36)}`,
            })),
        true
      );
    } else {
      const msList = cluster.items.map((e) => Date.parse(e.date));
      setDomainClamped(Math.min(...msList) - 2 * DAY, Math.max(...msList) + 2 * DAY);
    }
  };
  const setBidderFilter = (next) => {
    const q = { ...router.query };
    if (next && next.size && next.size < bidders.length) q.bidders = [...next].join(',');
    else delete q.bidders;
    if (next && next.size === 0) q.bidders = 'none';
    router.push({ pathname: router.pathname, query: q }, undefined, { scroll: false });
  };
  const toggleBidder = (evt, id) => {
    evt.preventDefault();
    let next;
    if (evt.shiftKey) {
      next = new Set(selected || bidders.map((b) => b.id));
      if (next.has(id)) next.delete(id);
      else next.add(id);
    } else {
      next = selected && selected.has(id) && selected.size === 1 ? null : new Set([id]);
    }
    setBidderFilter(next);
  };

  if (!domains) {
    return (
      <div className="empty">
        No dated events — no time axis can be drawn.
        <span className="why">Undated events remain fully visible in the tabs (never plotted on an invented axis).</span>
      </div>
    );
  }

  let loserIdx = 0;
  const colorOf = new Map(bidders.map((b) => [b.id, b.isWinner ? WINNER_COLOR : LOSER_COLORS[loserIdx++ % LOSER_COLORS.length]]));

  const visiblePriced = priceSeries.flatMap((s) => s.points.filter((p) => p.kind !== 'nonspec' && !p.offscale && inDomain(p.ms)));
  const showAllLabels = visiblePriced.length <= 12;
  const offscalePts = priceSeries.flatMap((s) =>
    s.points.filter((p) => p.offscale).map((p) => ({ ...p, bidderName: s.bidder.name }))
  );
  const undatedForView = undated.filter((e) => e.tags.some((t) => rows.some((r) => r.cats.includes(t))));

  // callout label stagger
  const callouts = (story ? story.callouts : []).filter((c) => inDomain(Date.parse(c.date)));
  const calloutRows = [];
  {
    const lastEnd = [];
    for (const c of callouts) {
      const cx = x(Date.parse(c.date));
      let row = 0;
      while (row < 3 && lastEnd[row] !== undefined && cx - lastEnd[row] < 200) row += 1;
      if (row === 3) row = 0;
      lastEnd[row] = cx + 190;
      calloutRows.push(row);
    }
  }

  return (
    <figure className="pc-fig" ref={wrapRef} onClick={() => setTip((o) => (o && o.pinned ? null : o))}>
      {/* editorial header */}
      <div className="pc-head">
        <div className="pc-head-left">
          <span className="pc-kicker" />
          <h2 className="pc-headline">{story ? story.headline : 'Deal process'}</h2>
          <div className="pc-subtitle">{story ? story.subtitle : ''}</div>
        </div>
        <div className="pc-controls">
          <span className="pc-ctl-group">
            {bidders.map((b) => (
              <button
                key={b.id}
                className={`pc-txtbtn${isDimBidder(b.id) ? ' off' : ''}`}
                style={{ color: isDimBidder(b.id) ? undefined : colorOf.get(b.id) === WINNER_COLOR ? 'var(--accent)' : colorOf.get(b.id) }}
                onClick={(evt) => toggleBidder(evt, b.id)}
                title={`${b.name}${b.isWinner ? ' (acquirer)' : ''}${b.madeBid ? '' : ' — contacted, no bid'} · click to isolate, shift-click to multi-select`}
              >
                {b.name}
              </button>
            ))}
            <button className="pc-txtbtn quiet" onClick={(e) => { e.preventDefault(); setBidderFilter(null); }}>
              All
            </button>
            <button className="pc-txtbtn quiet" onClick={(e) => { e.preventDefault(); setBidderFilter(new Set()); }}>
              None
            </button>
          </span>
          <span className="pc-ctl-group">
            <button className="pc-txtbtn quiet" onClick={() => zoomBy(0.5)} title="zoom in">
              +
            </button>
            <button className="pc-txtbtn quiet" onClick={() => zoomBy(2)} title="zoom out">
              −
            </button>
            <button className="pc-txtbtn quiet" onClick={() => setDomain(null)} title="reset to process window">
              Reset
            </button>
            <button className="pc-txtbtn quiet" onClick={(e) => { e.stopPropagation(); setLayersOpen(!layersOpen); }}>
              Layers
            </button>
          </span>
          {layersOpen && (
            <span className="pc-layerbox" onClick={(e) => e.stopPropagation()}>
              {LAYER_OPTIONS.map(([cat, label]) => (
                <label key={cat}>
                  <input
                    type="checkbox"
                    checked={layers.includes(cat)}
                    onChange={() => setLayers((cur) => (cur.includes(cat) ? cur.filter((c) => c !== cat) : [...cur, cat]))}
                  />
                  {label}
                </label>
              ))}
            </span>
          )}
        </div>
      </div>

      {/* offscale / undated notices */}
      {(offscalePts.length > 0 || undatedForView.length > 0) && (
        <div className="pc-notices">
          {offscalePts.map((p, i) => (
            <button
              key={`os${i}`}
              className="pc-notice"
              onClick={(evt) => {
                evt.stopPropagation();
                showTip(evt, [`${p.date} — ${p.bidderName}`, p.summary, 'Amount is far outside the per-share range — type unclear, not plotted as a price.'], p.eventId ? eventLinks({ id: p.eventId }) : null, true);
              }}
            >
              {p.label} — amount type unclear, view citation
            </button>
          ))}
          {undatedForView.length > 0 && (
            <button
              className="pc-notice"
              onClick={(evt) => {
                evt.stopPropagation();
                showTip(
                  evt,
                  [`${undatedForView.length} undated events (never plotted on the axis):`],
                  undatedForView.slice(0, 10).map((e) => ({
                    href: `/storylines/legacy/classic/${deal.deal_id}?tab=background&event=${e.id}#mk-${e.id}`,
                    label: `${e.type.replace(/_/g, ' ')} — ${e.summary.slice(0, 46)}`,
                  })),
                  true
                );
              }}
            >
              +{undatedForView.length} undated
            </button>
          )}
        </div>
      )}

      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="pc-svg"
        ref={svgRef}
        onMouseDown={onSvgMouseDown}
        onMouseMove={onSvgMouseMove}
        onMouseUp={onSvgMouseUp}
        onMouseLeave={onSvgMouseUp}
        onDoubleClick={() => setDomain(null)}
      >
        <defs>
          <clipPath id="pc-clip">
            <rect x={L} y={0} width={PW} height={plotBottom + 2} />
          </clipPath>
        </defs>

        {/* month labels along the top; first/last anchored */}
        <text x={L} y={12} className="pc-month">
          {fmtMs(d0)}
        </text>
        <text x={L + PW} y={12} className="pc-month" textAnchor="end">
          {fmtMs(d1)}
        </text>
        {ticks.map((t, i) =>
          inDomain(t.ms) && t.label && x(t.ms) > L + 70 && x(t.ms) < L + PW - 70 ? (
            <text key={`ml${i}`} x={x(t.ms)} y={12} className="pc-month" textAnchor="middle">
              {t.label}
            </text>
          ) : null
        )}

        {/* background tints — barely there */}
        <g clipPath="url(#pc-clip)">
          {tints.map((tv, i) => {
            const s = Math.max(x(Date.parse(tv.start)), L);
            const e = tv.end ? Math.min(x(Date.parse(tv.end)), L + PW) : L + PW;
            if (e < L || s > L + PW) return null;
            return (
              <g key={`tint${i}`}>
                <rect
                  x={s}
                  y={18}
                  width={Math.max(e - s, 2)}
                  height={plotBottom - 18}
                  className={tv.kind === 'exclusivity' ? 'pc-tint-excl' : 'pc-tint-pause'}
                  onMouseEnter={(evt) => showTip(evt, [`${tv.label}: ${tv.start} → ${tv.end || 'no end event extracted'}`, tv.summary])}
                  onMouseLeave={hideTip}
                />
                {e - s >= 70 && (
                  <text x={s + 5} y={28} className="pc-tint-label">
                    {tv.label}
                  </text>
                )}
              </g>
            );
          })}
        </g>

        {/* ---------- price chart: gridlines only, labels on the lines ---------- */}
        {PRICE_H > 0 && hasAnyPrice && (
          <g>
            {yTicks.map((v) => (
              <g key={`y${v}`}>
                <line x1={L} y1={py(v)} x2={L + PW} y2={py(v)} className="pc-grid" />
                <text x={L} y={py(v) - 4} className="pc-ylabel">
                  {v >= 1000 ? `$${(v / 1000).toFixed(1)}k` : `$${v % 1 === 0 ? v : v.toFixed(2)}`}
                </text>
              </g>
            ))}
            <g clipPath="url(#pc-clip)">
              {priceSeries.map((s) => {
                const color = colorOf.get(s.bidder.id);
                const dim = isDimBidder(s.bidder.id);
                let lastY = null;
                const pts = s.points
                  .filter((p) => !p.offscale)
                  .map((p) => {
                    const yv = p.value !== null && p.value !== undefined ? py(p.value) : lastY !== null ? lastY : py(null);
                    lastY = yv;
                    return { ...p, px: x(p.ms), pyv: yv };
                  });
                if (!pts.length) return null;
                let path = `M ${pts[0].px} ${pts[0].pyv}`;
                for (let i = 1; i < pts.length; i++) path += ` L ${pts[i].px} ${pts[i - 1].pyv} L ${pts[i].px} ${pts[i].pyv}`;
                const endMs = Date.parse(s.bidder.end || s.points[s.points.length - 1].date);
                const tail = Math.min(x(endMs), L + PW);
                const lastPt = pts[pts.length - 1];
                const maxVal = Math.max(...pts.filter((p) => p.value !== null).map((p) => p.value), -Infinity);
                let prevLabel = null;
                return (
                  <g key={s.bidder.id} opacity={dim ? 0.13 : 1}>
                    <path d={path} className={`pc-line${s.bidder.isWinner ? ' win' : ''}`} style={{ stroke: color }} />
                    {tail > lastPt.px && (
                      <line
                        x1={lastPt.px}
                        y1={lastPt.pyv}
                        x2={tail}
                        y2={lastPt.pyv}
                        className="pc-line"
                        style={{ stroke: color, opacity: s.bidder.isWinner ? 1 : 0.35 }}
                      />
                    )}
                    {pts.map((p, i) => {
                      // direct labels only on CHANGE points (and first/max/final at low zoom)
                      const isChange = p.label && p.label !== prevLabel;
                      if (p.label) prevLabel = p.label;
                      const showLabel =
                        p.kind === 'final' || (isChange && (showAllLabels || i === 0 || p.value === maxVal));
                      return (
                        <g
                          key={`${p.eventId || 'f'}-${i}`}
                          onMouseEnter={(evt) =>
                            showTip(evt, [
                              `${p.date} — ${s.bidder.name}`,
                              p.kind === 'nonspec'
                                ? 'Non-specific indication: no number given; line holds its previous level.'
                                : `${p.label}${p.kind === 'final' ? ' — signed terms' : ''}`,
                              p.cvrTop
                                ? `Contingent CVR upside to $${p.cvrTop % 1 === 0 ? p.cvrTop : p.cvrTop.toFixed(2)} if milestones hit — firm component plotted, upside dotted.`
                                : null,
                              p.cvrUnsplit ? 'Headline includes a CVR; cash split not stated in the span.' : null,
                              p.summary,
                              p.unverified ? 'UNVERIFIED extraction' : null,
                            ])
                          }
                          onMouseLeave={hideTip}
                          onClick={(evt) => {
                            evt.stopPropagation();
                            if (p.eventId) showTip(evt, [`${p.date} — ${s.bidder.name}`, p.summary], eventLinks({ id: p.eventId }), true);
                          }}
                          style={{ cursor: 'pointer' }}
                        >
                          {/* CVR dotted riser: firm value solid, contingent upside dotted */}
                          {p.cvrTop && (
                            <g>
                              <line x1={p.px} y1={p.pyv} x2={p.px} y2={py(p.cvrTop)} className="pc-cvr-riser" style={{ stroke: color }} />
                              <circle cx={p.px} cy={py(p.cvrTop)} r={3.6} className="pc-cvr-top" style={{ stroke: color }} />
                              {showLabel && (
                                <text x={p.px + 6} y={py(p.cvrTop) + 3} className="pc-cvr-label">
                                  {p.cvrLabel}
                                </text>
                              )}
                            </g>
                          )}
                          {p.kind === 'final' ? (
                            <rect x={p.px - 5} y={p.pyv - 5} width={10} height={10} transform={`rotate(45 ${p.px} ${p.pyv})`} className="pc-final" style={{ fill: color }} />
                          ) : p.kind === 'priced' ? (
                            <circle cx={p.px} cy={p.pyv} r={4} className={`pc-pt${p.unverified ? ' pcm-unv' : ''}`} style={{ fill: color }} />
                          ) : (
                            <circle cx={p.px} cy={p.pyv} r={3.6} className={`pc-pt-nonspec${p.unverified ? ' pcm-unv' : ''}`} style={{ stroke: color }} />
                          )}
                          {showLabel && p.label && (
                            <text x={p.px} y={p.pyv + (p.cvrTop ? 14 : -8)} className="pc-price-label" textAnchor="middle" style={{ fill: color === WINNER_COLOR ? 'var(--accent-deep)' : color }}>
                              {p.label}
                            </text>
                          )}
                        </g>
                      );
                    })}
                  </g>
                );
              })}
            </g>
            {/* direct line-end labels, right gutter — collision-staggered */}
            {(() => {
              const labels = priceSeries.map((s) => {
                let lastY = null;
                for (const p of s.points) {
                  if (p.offscale) continue;
                  lastY = p.value !== null && p.value !== undefined ? py(p.value) : lastY !== null ? lastY : py(null);
                }
                return { s, y: (lastY || py(null)) + 3 };
              });
              labels.sort((a, b) => a.y - b.y);
              for (let i = 1; i < labels.length; i++) {
                if (labels[i].y - labels[i - 1].y < 12) labels[i].y = labels[i - 1].y + 12;
              }
              return labels.map(({ s, y }) => {
                const nm = s.bidder.name.length > 19 ? `${s.bidder.name.slice(0, 18)}…` : s.bidder.name;
                return (
                  <text
                    key={`lbl-${s.bidder.id}`}
                    x={L + PW + 8}
                    y={y}
                    className={`pc-end-label${s.bidder.isWinner ? ' win' : ''}`}
                    style={{ fill: colorOf.get(s.bidder.id), opacity: isDimBidder(s.bidder.id) ? 0.25 : 1 }}
                    aria-label={s.bidder.name}
                  >
                    {nm}
                  </text>
                );
              });
            })()}
          </g>
        )}
        {PRICE_H > 0 && !hasAnyPrice && (
          <text x={L} y={priceTop + 24} className="pc-emptytext">
            No price figures extracted from any bid event — indications only. Bid markers appear on the strip below.
          </text>
        )}

        {/* annotation callouts: thin leader + 2-line label */}
        {callouts.map((c, i) => {
          const cx = x(Date.parse(c.date));
          const rowY = 18 + calloutRows[i] * 12;
          const anchorEnd = cx > L + PW - 180;
          return (
            <g key={`co${i}`} className="pc-callout" onClick={(evt) => { evt.stopPropagation(); if (c.eventId) showTip(evt, [c.text], eventLinks({ id: c.eventId }), true); }} style={{ cursor: c.eventId ? 'pointer' : 'default' }}>
              <line x1={cx} y1={rowY + 4} x2={cx} y2={plotBottom} className="pc-callout-line" />
              <text x={anchorEnd ? cx - 5 : cx + 5} y={rowY} className="pc-callout-text" textAnchor={anchorEnd ? 'end' : 'start'}>
                {c.text}
              </text>
            </g>
          );
        })}

        {/* on-chart zoom selection band */}
        {zoomSel && <rect x={zoomSel.x0} y={16} width={zoomSel.x1 - zoomSel.x0} height={plotBottom - 16} className="pc-zoomsel" />}

        {/* ---------- event strip ---------- */}
        {rows.map((row, ri) => {
          const yTop = stripTop + (ri === 0 ? 0 : STRIP_H + (ri - 1) * SUB_H);
          const h = ri === 0 ? STRIP_H : SUB_H;
          const yMid = yTop + h / 2;
          const { clusters, before, after } = clusterRow(stripEvents(row.cats));
          const perBidderRows = activeTab === 'parties' && ri === 0 && bidders.length > 1;
          return (
            <g key={`row${ri}`}>
              <line x1={L} y1={yTop} x2={L + PW} y2={yTop} className="pc-grid" />
              <text x={L - 10} y={yMid + 3} className="pc-lane-label" textAnchor="end">
                {row.label || (activeTab === 'background' ? 'all events' : activeTab.replace('-', ' '))}
              </text>
              <g clipPath="url(#pc-clip)">
                {clusters.map((c, ci) => {
                  const many = c.items.length > 1;
                  const first = c.items[0];
                  const bid = first.bidderIds[0];
                  let cy = yMid;
                  if (perBidderRows && bid) {
                    const bi = bidders.findIndex((b) => b.id === bid);
                    if (bi >= 0) cy = yTop + 8 + (bi * (h - 16)) / Math.max(bidders.length - 1, 1);
                  }
                  const dim = selected && first.bidderIds.length > 0 && !first.bidderIds.some((id) => selected.has(id));
                  return (
                    <g
                      key={ci}
                      onMouseEnter={(evt) =>
                        showTip(
                          evt,
                          many
                            ? [`${c.items.length} events — click to ${d1 - d0 < 21 * DAY ? 'list' : 'zoom'}`, ...c.items.slice(0, 4).map((e) => `${e.date} ${e.type.replace(/_/g, ' ')}`)]
                            : [`${first.date} — ${first.type.replace(/_/g, ' ')}`, first.summary, first.unverified ? 'UNVERIFIED extraction' : null]
                        )
                      }
                      onMouseLeave={hideTip}
                      onClick={(evt) => clusterClick(evt, c)}
                      style={{ cursor: 'pointer' }}
                    >
                      {many ? (
                        <g>
                          <rect x={c.x - 10} y={cy - 7} width={20} height={14} rx={7} className={`pc-pill${dim ? ' pcm-dim' : ''}`} />
                          <text x={c.x} y={cy + 3} className="pc-pill-n" textAnchor="middle">
                            {c.items.length}
                          </text>
                        </g>
                      ) : (
                        <Marker
                          x={c.x}
                          y={cy}
                          shape={shapeFor(first.tags)}
                          color={bid && (activeTab === 'parties' || first.tags.includes('bid')) ? colorOf.get(bid) : null}
                          unverified={first.unverified}
                          dim={dim}
                        />
                      )}
                    </g>
                  );
                })}
              </g>
              {before > 0 && (
                <g onClick={(e) => { e.stopPropagation(); pan(-1); }} style={{ cursor: 'pointer' }}>
                  <text x={L + 4} y={yMid + 3} className="pc-more">
                    ← {before}
                  </text>
                </g>
              )}
              {after > 0 && (
                <g onClick={(e) => { e.stopPropagation(); pan(1); }} style={{ cursor: 'pointer' }}>
                  <text x={L + PW - 4} y={yMid + 3} className="pc-more" textAnchor="end">
                    {after} →
                  </text>
                </g>
              )}
            </g>
          );
        })}

        {/* ---------- brush: thin, unobtrusive ---------- */}
        <g>
          <rect x={L} y={brushTop} width={PW} height={BRUSH_H} className="pc-brush-bg" />
          {domains.contextBreak && <line x1={L + PW * 0.15} y1={brushTop} x2={L + PW * 0.15} y2={brushTop + BRUSH_H} className="pc-break" />}
          {strip.map((e, i) => (
            <circle key={`bd${i}`} cx={brushX(Date.parse(e.date))} cy={brushTop + BRUSH_H - 6} r={1.1} className="pc-density" />
          ))}
          {priceSeries.map((s) => {
            const pts = s.points.filter((p) => p.value !== null && !p.offscale);
            if (pts.length < 2) return null;
            const path = pts
              .map((p, i) => `${i === 0 ? 'M' : 'L'} ${brushX(p.ms)} ${brushTop + 4 + (1 - (p.value - priceData.lo) / Math.max(priceData.hi - priceData.lo, 0.01)) * (BRUSH_H - 12)}`)
              .join(' ');
            return <path key={`bp-${s.bidder.id}`} d={path} className="pc-brush-price" style={{ stroke: colorOf.get(s.bidder.id) }} />;
          })}
          <rect x={brushX(d0)} y={brushTop} width={Math.max(brushX(d1) - brushX(d0), 4)} height={BRUSH_H} className="pc-brush-sel" />
        </g>
      </svg>

      {/* source line — provenance as the caption */}
      <figcaption className="pc-source">
        {story && story.source.url ? (
          <a href={story.source.url} target="_blank" rel="noreferrer">
            {story.source.text}
          </a>
        ) : (
          story && story.source.text
        )}
        <span className="pc-hint">drag on chart to zoom · drag the band below to navigate · double-click resets</span>
      </figcaption>

      {tip && (
        <div className={`pc-tip${tip.pinned ? ' pinned' : ''}`} style={{ left: tip.x, top: tip.y }} onClick={(e) => e.stopPropagation()}>
          {tip.pinned && (
            <button className="pc-tip-x" onClick={() => setTip(null)}>
              ×
            </button>
          )}
          {tip.lines.filter(Boolean).map((l, i) => (
            <div key={i} className={i === 0 ? 'l0' : 'ln'}>
              {l}
            </div>
          ))}
          {tip.links && (
            <div className="pc-tip-links">
              {tip.links.map((lnk, i) =>
                lnk.href ? (
                  <a key={i} href={lnk.href}>
                    {lnk.label}
                  </a>
                ) : (
                  <span key={i} className="chip">
                    {lnk.label}
                  </span>
                )
              )}
            </div>
          )}
        </div>
      )}
    </figure>
  );
}
