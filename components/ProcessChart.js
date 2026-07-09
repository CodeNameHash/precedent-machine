// WP6 process chart — definitive spec: per-bidder stepped price chart (hero) +
// tab-driven event strip + brush mini-map, one shared x-scale. Client
// component: brush zoom, clustering, layer pins, hover tooltip, click popover.

import { useMemo, useRef, useState, useCallback } from 'react';
import { useRouter } from 'next/router';

const W = 1200;
const L = 56; // left gutter: price axis
const R = 120; // right gutter: line-end labels
const PW = W - L - R;
const STRIP_H = 64;
const SUB_H = 28;
const BRUSH_H = 40;
const DAY = 24 * 3600 * 1000;

const PALETTE = ['#1B3FA0', '#2F8B7E', '#7459A6', '#B5862E', '#A8538C', '#2F8FA8', '#C0673A', '#3F8A6A'];

const TAB_CATS = {
  overview: ['milestone'],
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

/** Marker shape per category — one visual grammar app-wide. */
function shapeFor(tags) {
  if (tags.includes('milestone')) return 'diamond';
  if (tags.includes('doc')) return 'square';
  if (tags.includes('bid')) return 'triangle';
  if (tags.includes('conflict')) return 'ring';
  return 'circle';
}

function Marker({ x, y, shape, color, unverified, dim, r = 5 }) {
  const cls = `pcm${unverified ? ' pcm-unv' : ''}${dim ? ' pcm-dim' : ''}`;
  const common = { className: cls, style: color ? { fill: color } : undefined };
  if (shape === 'square') return <rect x={x - r + 0.5} y={y - r + 0.5} width={2 * r - 1} height={2 * r - 1} rx={1.5} {...common} />;
  if (shape === 'diamond')
    return <rect x={x - r} y={y - r} width={2 * r} height={2 * r} transform={`rotate(45 ${x} ${y})`} rx={1.5} {...common} />;
  if (shape === 'triangle')
    return <path d={`M ${x} ${y - r} L ${x + r} ${y + r - 1} L ${x - r} ${y + r - 1} Z`} {...common} />;
  if (shape === 'ring') return <circle cx={x} cy={y} r={r - 1} className={`${cls} pcm-ring`} style={color ? { stroke: color } : undefined} />;
  return <circle cx={x} cy={y} r={r - 1} {...common} />;
}

function fmtMs(ms) {
  return new Date(ms).toISOString().slice(0, 10);
}

/** Adaptive ticks: labeled month boundaries + weekly minors when < 4 months. */
function buildTicks(d0, d1) {
  const out = [];
  const span = d1 - d0;
  const start = new Date(d0);
  const SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const cursor = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth(), 1));
  if (cursor.getTime() < d0) cursor.setUTCMonth(cursor.getUTCMonth() + 1);
  const months = span / (30.44 * DAY);
  const every = months > 30 ? 3 : months > 14 ? 2 : 1;
  let i = 0;
  while (cursor.getTime() <= d1) {
    const m = cursor.getUTCMonth();
    out.push({
      ms: cursor.getTime(),
      label: i % every === 0 ? `${SHORT[m]}${m === 0 || i === 0 ? ` ${String(cursor.getUTCFullYear()).slice(2)}` : ''}` : null,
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
  const brushRef = useRef(null);
  const [domain, setDomain] = useState(null); // [ms, ms] | null -> process window
  const [layers, setLayers] = useState([]);
  const [layersOpen, setLayersOpen] = useState(false);
  const [tip, setTip] = useState(null); // {x, y, lines, pinned, links}
  const drag = useRef(null);

  const { domains, milestones, tints, priceSeries, bidders, strip, undated } = view;
  const full = domains ? domains.full : null;
  const proc = domains ? domains.process : null;
  const [d0, d1] = domain || proc || full || [0, 1];

  const selected = selectedBidders; // Set|null (null = all)
  const isDimBidder = useCallback((id) => Boolean(selected && !selected.has(id)), [selected]);

  /* ---------- x scales ---------- */
  const x = useCallback((ms) => L + ((ms - d0) / Math.max(d1 - d0, 1)) * PW, [d0, d1]);
  const inDomain = useCallback((ms) => ms >= d0 && ms <= d1, [d0, d1]);

  // brush scale: optional two-segment compression for long pre-process context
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

  /* ---------- price geometry ---------- */
  const priceData = useMemo(() => {
    const values = [];
    let pricedCount = 0;
    for (const s of priceSeries) {
      for (const p of s.points) {
        if (p.value !== null && p.value !== undefined) values.push(p.value);
        if (p.kind === 'priced') pricedCount += 1;
      }
    }
    const vMin = values.length ? Math.min(...values) : 0;
    const vMax = values.length ? Math.max(...values) : 1;
    return { values, pricedCount, vMin: vMin * 0.95, vMax: vMax * 1.05 };
  }, [priceSeries]);

  const hasAnyPrice = priceData.values.length > 0;
  const PRICE_H = !priceSeries.length ? 0 : !hasAnyPrice ? 96 : priceData.pricedCount > 1 ? 260 : 96;
  const priceTop = 30;
  const py = useCallback(
    (v) => {
      if (v === null || v === undefined || priceData.vMax === priceData.vMin) return priceTop + (PRICE_H - 40) / 2;
      return priceTop + 8 + (1 - (v - priceData.vMin) / (priceData.vMax - priceData.vMin)) * (PRICE_H - 52);
    },
    [priceData, PRICE_H]
  );

  /* ---------- strip content ---------- */
  const baseCats = TAB_CATS[activeTab] || TAB_CATS.background;
  const pinned = layers.filter((c) => !baseCats.includes(c)).slice(0, 3);
  const rows = [{ cats: baseCats, label: null }, ...pinned.map((c) => ({ cats: [c], label: (LAYER_OPTIONS.find(([k]) => k === c) || [c, c])[1] }))];

  const stripEvents = useCallback(
    (cats) => strip.filter((e) => e.tags.some((t) => cats.includes(t))),
    [strip]
  );

  const clusterRow = useCallback(
    (evts) => {
      const inView = evts.filter((e) => inDomain(Date.parse(e.date))).sort((a, b) => a.date.localeCompare(b.date));
      const clusters = [];
      for (const e of inView) {
        const px = x(Date.parse(e.date));
        const last = clusters[clusters.length - 1];
        if (last && px - last.x < 14) {
          last.items.push(e);
          last.x = (last.x * (last.items.length - 1) + px) / last.items.length;
        } else {
          clusters.push({ x: px, items: [e] });
        }
      }
      const before = evts.filter((e) => Date.parse(e.date) < d0).length;
      const after = evts.filter((e) => Date.parse(e.date) > d1).length;
      return { clusters, before, after };
    },
    [inDomain, x, d0, d1]
  );

  /* ---------- layout ---------- */
  const stripTop = PRICE_H + 16;
  const stripsH = STRIP_H + pinned.length * SUB_H;
  const brushTop = stripTop + stripsH + 8;
  const H = brushTop + BRUSH_H + 24;
  const plotBottom = stripTop + stripsH;

  const ticks = useMemo(() => buildTicks(d0, d1), [d0, d1]);

  /* ---------- interactions ---------- */
  const relPos = (evt) => {
    const rect = wrapRef.current.getBoundingClientRect();
    return { x: evt.clientX - rect.left, y: evt.clientY - rect.top };
  };
  const svgPx = (evt) => {
    const rect = brushRef.current.getBoundingClientRect();
    return ((evt.clientX - rect.left) / rect.width) * W;
  };

  const showTip = (evt, lines, links = null, pinnedTip = false) => {
    const p = relPos(evt);
    setTip((old) => {
      if (old && old.pinned && !pinnedTip) return old;
      return { x: p.x + 12, y: p.y + 12, lines, links, pinned: pinnedTip };
    });
  };
  const hideTip = () => setTip((old) => (old && old.pinned ? old : null));

  const eventTipLines = (e) => [
    `${e.date || 'undated'} — ${e.type.replace(/_/g, ' ')}`,
    e.summary,
    e.unverified ? 'UNVERIFIED extraction (guard failed) — flagged, never dropped' : 'verified',
  ];
  const eventLinks = (e) => {
    const links = [{ href: `/deals/${deal.deal_id}?tab=background&event=${e.id}#mk-${e.id}`, label: 'View in Background' }];
    for (const h of storylineByEvent[e.id] || []) links.push({ href: null, label: `storyline: ${h}` });
    return links;
  };

  const onBrushDown = (evt) => {
    const px = svgPx(evt);
    drag.current = { startPx: px, startDomain: [d0, d1], mode: 'select' };
    const b0 = brushX(d0);
    const b1 = brushX(d1);
    if (px > b0 && px < b1) drag.current.mode = 'move';
    evt.preventDefault();
  };
  const onBrushMove = (evt) => {
    if (!drag.current) return;
    const px = svgPx(evt);
    if (drag.current.mode === 'select') {
      const a = brushXInv(Math.min(drag.current.startPx, px));
      const b = brushXInv(Math.max(drag.current.startPx, px));
      if (b - a > DAY) setDomain([a, b]);
    } else {
      const dMs = brushXInv(px) - brushXInv(drag.current.startPx);
      const [s0, s1] = drag.current.startDomain;
      const span = s1 - s0;
      let n0 = s0 + dMs;
      if (full) n0 = Math.max(full[0], Math.min(n0, full[1] - span));
      setDomain([n0, n0 + span]);
    }
  };
  const onBrushUp = () => {
    drag.current = null;
  };

  const pan = (dir) => {
    const span = d1 - d0;
    const shift = span * 0.6 * dir;
    let n0 = d0 + shift;
    let n1 = d1 + shift;
    if (full) {
      if (n0 < full[0]) {
        n0 = full[0];
        n1 = n0 + span;
      }
      if (n1 > full[1]) {
        n1 = full[1];
        n0 = n1 - span;
      }
    }
    setDomain([n0, n1]);
  };

  const clusterClick = (evt, cluster) => {
    evt.stopPropagation();
    if (cluster.items.length === 1 || d1 - d0 < 21 * DAY) {
      const list = cluster.items.slice(0, 8);
      showTip(
        evt,
        list.map((e) => `${e.date} — ${e.type.replace(/_/g, ' ')}${e.unverified ? ' (UNVERIFIED)' : ''}`),
        cluster.items.length === 1 ? eventLinks(cluster.items[0]) : list.map((e) => ({
          href: `/deals/${deal.deal_id}?tab=background&event=${e.id}#mk-${e.id}`,
          label: `open: ${e.date} ${e.type.replace(/_/g, ' ').slice(0, 32)}`,
        })),
        true
      );
    } else {
      const msList = cluster.items.map((e) => Date.parse(e.date));
      setDomain([Math.min(...msList) - 2 * DAY, Math.max(...msList) + 2 * DAY]);
    }
  };

  const toggleBidder = (evt, id) => {
    evt.preventDefault();
    let next;
    if (evt.shiftKey) {
      next = new Set(selected || bidders.map((b) => b.id));
      if (next.has(id)) next.delete(id);
      else next.add(id);
      if (next.size === bidders.length || next.size === 0) next = null;
    } else {
      next = selected && selected.has(id) && selected.size === 1 ? null : new Set([id]);
    }
    const q = { ...router.query };
    if (next) q.bidders = [...next].join(',');
    else delete q.bidders;
    router.push({ pathname: router.pathname, query: q }, undefined, { scroll: false });
  };

  /* ---------- degenerate states ---------- */
  if (!domains) {
    return (
      <div className="empty">
        No dated events — no time axis can be drawn.
        <span className="why">Undated events remain fully visible in the tabs (never plotted on an invented axis).</span>
      </div>
    );
  }

  const colorOf = new Map(bidders.map((b, i) => [b.id, PALETTE[i % PALETTE.length]]));

  // priced labels: at low zoom show only first / max / final per series
  const visiblePriced = priceSeries.flatMap((s) => s.points.filter((p) => p.kind !== 'nonspec' && inDomain(p.ms)));
  const showAllLabels = visiblePriced.length <= 14;

  const undatedForView = undated.filter((e) => e.tags.some((t) => rows.some((r) => r.cats.includes(t))));

  return (
    <div className="pc-wrap" ref={wrapRef} onClick={() => setTip((o) => (o && o.pinned ? null : o))}>
      {/* legend chips = bidder filter */}
      <div className="pc-legend">
        {bidders.map((b) => (
          <button
            key={b.id}
            className={`pc-chip${isDimBidder(b.id) ? ' off' : ''}`}
            style={{ borderColor: colorOf.get(b.id), color: isDimBidder(b.id) ? undefined : colorOf.get(b.id) }}
            onClick={(evt) => toggleBidder(evt, b.id)}
            title={`${b.name}${b.isWinner ? ' (acquirer)' : ''} — click to isolate, shift-click to multi-select`}
          >
            <span className="dot" style={{ background: colorOf.get(b.id) }} />
            {b.name}
          </button>
        ))}
        <span className="pc-spacer" />
        <button className="pc-chip" onClick={(e) => { e.stopPropagation(); setLayersOpen(!layersOpen); }}>
          Layers {layersOpen ? '▴' : '▾'}
        </button>
        {layersOpen && (
          <span className="pc-layerbox" onClick={(e) => e.stopPropagation()}>
            {LAYER_OPTIONS.map(([cat, label]) => (
              <label key={cat}>
                <input
                  type="checkbox"
                  checked={layers.includes(cat)}
                  onChange={() =>
                    setLayers((cur) => (cur.includes(cat) ? cur.filter((c) => c !== cat) : [...cur, cat]))
                  }
                />
                {label}
              </label>
            ))}
          </span>
        )}
        {undatedForView.length > 0 && (
          <button
            className="pc-chip warn"
            onClick={(evt) => {
              evt.stopPropagation();
              showTip(
                evt,
                [`${undatedForView.length} undated events (never plotted on the axis):`],
                undatedForView.slice(0, 10).map((e) => ({
                  href: `/deals/${deal.deal_id}?tab=background&event=${e.id}#mk-${e.id}`,
                  label: `${e.type.replace(/_/g, ' ')} — ${e.summary.slice(0, 48)}`,
                })),
                true
              );
            }}
          >
            +{undatedForView.length} undated
          </button>
        )}
      </div>

      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="pc-svg"
        onMouseMove={onBrushMove}
        onMouseUp={onBrushUp}
        onMouseLeave={onBrushUp}
        ref={brushRef}
      >
        <defs>
          <clipPath id="pc-clip">
            <rect x={L} y={0} width={PW} height={plotBottom + 2} />
          </clipPath>
          <pattern id="pc-hatch" width="6" height="6" patternTransform="rotate(45)" patternUnits="userSpaceOnUse">
            <rect width="6" height="6" fill="transparent" />
            <line x1="0" y1="0" x2="0" y2="6" stroke="var(--neutral)" strokeOpacity="0.25" strokeWidth="2" />
          </pattern>
        </defs>

        {/* ticks + gridlines */}
        {ticks.map((t, i) =>
          inDomain(t.ms) ? (
            <g key={`t${i}`}>
              <line x1={x(t.ms)} y1={22} x2={x(t.ms)} y2={plotBottom} className={t.minor ? 'pc-grid-minor' : 'pc-grid'} />
              {t.label && (
                <text x={x(t.ms) + 3} y={14} className="pc-month">
                  {t.label}
                </text>
              )}
            </g>
          ) : null
        )}

        {/* background tints spanning price chart + strip */}
        <g clipPath="url(#pc-clip)">
          {tints.map((tv, i) => {
            const s = Math.max(x(Date.parse(tv.start)), L);
            const e = tv.end ? Math.min(x(Date.parse(tv.end)), L + PW) : L + PW;
            if (e < L || s > L + PW) return null;
            const w = Math.max(e - s, 2);
            return (
              <g key={`tint${i}`}>
                <rect
                  x={s}
                  y={22}
                  width={w}
                  height={plotBottom - 22}
                  className={tv.kind === 'exclusivity' ? 'pc-tint-excl' : 'pc-tint-pause'}
                  fill={tv.kind === 'pause' ? 'url(#pc-hatch)' : undefined}
                  onMouseEnter={(evt) =>
                    showTip(evt, [`${tv.label}: ${tv.start} → ${tv.end || 'no end event extracted'}`, tv.summary])
                  }
                  onMouseLeave={hideTip}
                />
                {w >= 60 && (
                  <text x={s + 4} y={32} className="pc-tint-label">
                    {tv.label}
                  </text>
                )}
              </g>
            );
          })}
        </g>

        {/* milestone verticals */}
        {milestones.map((m, i) => {
          const ms = Date.parse(m.date);
          if (!inDomain(ms)) return null;
          return (
            <g key={`ms${i}`}>
              <line x1={x(ms)} y1={20} x2={x(ms)} y2={plotBottom} className="pc-milestone" />
              <text x={x(ms) + 3} y={26 + (i % 2) * 9} className="pc-ms-label">
                {m.label} {m.date}
              </text>
            </g>
          );
        })}

        {/* ---------- price chart ---------- */}
        {PRICE_H > 0 && hasAnyPrice && (
          <g>
            {/* y gridlines + axis labels */}
            {[0, 0.5, 1].map((f) => {
              const v = priceData.vMin + f * (priceData.vMax - priceData.vMin);
              return (
                <g key={`py${f}`}>
                  <line x1={L} y1={py(v)} x2={L + PW} y2={py(v)} className="pc-grid-minor" />
                  <text x={L - 6} y={py(v) + 3} className="pc-axis" textAnchor="end">
                    ${v.toFixed(v >= 100 ? 0 : 2)}
                  </text>
                </g>
              );
            })}
            <g clipPath="url(#pc-clip)">
              {priceSeries.map((s) => {
                const color = colorOf.get(s.bidder.id);
                const dim = isDimBidder(s.bidder.id);
                let lastY = null;
                const pts = s.points.map((p) => {
                  const yv = p.value !== null && p.value !== undefined ? py(p.value) : lastY !== null ? lastY : py(null);
                  lastY = yv;
                  return { ...p, px: x(p.ms), pyv: yv };
                });
                if (!pts.length) return null;
                // stepAfter path
                let path = `M ${pts[0].px} ${pts[0].pyv}`;
                for (let i = 1; i < pts.length; i++) path += ` L ${pts[i].px} ${pts[i - 1].pyv} L ${pts[i].px} ${pts[i].pyv}`;
                const endMs = s.bidder.isWinner
                  ? Date.parse(s.bidder.end || s.points[s.points.length - 1].date)
                  : Date.parse(s.bidder.end || s.points[s.points.length - 1].date);
                const tail = Math.min(x(endMs), L + PW);
                const lastPt = pts[pts.length - 1];
                const maxVal = Math.max(...pts.filter((p) => p.value !== null).map((p) => p.value), -Infinity);
                return (
                  <g key={s.bidder.id} opacity={dim ? 0.15 : 1}>
                    <path d={path} className="pc-line" style={{ stroke: color }} />
                    {tail > lastPt.px && (
                      <line
                        x1={lastPt.px}
                        y1={lastPt.pyv}
                        x2={tail}
                        y2={lastPt.pyv}
                        className="pc-line"
                        style={{ stroke: color, opacity: s.bidder.isWinner ? 1 : 0.4 }}
                      />
                    )}
                    {pts.map((p, i) => {
                      const showLabel =
                        p.kind === 'final' ||
                        (p.label &&
                          (showAllLabels || i === 0 || p.value === maxVal));
                      return (
                        <g
                          key={`${p.eventId || 'f'}-${i}`}
                          onMouseEnter={(evt) =>
                            showTip(evt, [
                              `${p.date} — ${s.bidder.name}`,
                              p.kind === 'nonspec'
                                ? 'Non-specific indication: no number given; line holds its previous level.'
                                : `${p.label}${p.kind === 'final' ? ' (signed terms)' : ''}`,
                              p.summary,
                              p.unverified ? 'UNVERIFIED extraction' : 'verified',
                            ])
                          }
                          onMouseLeave={hideTip}
                          onClick={(evt) => {
                            evt.stopPropagation();
                            if (p.eventId)
                              showTip(evt, [`${p.date} — ${s.bidder.name}`, p.summary], eventLinks({ id: p.eventId }), true);
                          }}
                          style={{ cursor: 'pointer' }}
                        >
                          {p.kind === 'final' ? (
                            <rect
                              x={p.px - 6}
                              y={p.pyv - 6}
                              width={12}
                              height={12}
                              transform={`rotate(45 ${p.px} ${p.pyv})`}
                              className="pc-final"
                              style={{ fill: color }}
                            />
                          ) : p.kind === 'priced' ? (
                            <circle cx={p.px} cy={p.pyv} r={4.5} className={`pc-pt${p.unverified ? ' pcm-unv' : ''}`} style={{ fill: color }} />
                          ) : (
                            <circle cx={p.px} cy={p.pyv} r={4} className={`pc-pt-nonspec${p.unverified ? ' pcm-unv' : ''}`} style={{ stroke: color }} />
                          )}
                          {showLabel && p.label && (
                            <text x={p.px} y={p.pyv - 9} className="pc-price-label" textAnchor="middle" style={{ fill: color }}>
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
            {/* line-end labels in right gutter */}
            {priceSeries.map((s) => {
              const last = s.points[s.points.length - 1];
              let lastY = null;
              for (const p of s.points) lastY = p.value !== null && p.value !== undefined ? py(p.value) : lastY !== null ? lastY : py(null);
              return (
                <text
                  key={`lbl-${s.bidder.id}`}
                  x={L + PW + 6}
                  y={(lastY || py(null)) + 3}
                  className="pc-end-label"
                  style={{ fill: colorOf.get(s.bidder.id), opacity: isDimBidder(s.bidder.id) ? 0.25 : 1 }}
                >
                  {s.bidder.name.slice(0, 16)}
                  {s.bidder.isWinner ? ' ✱'.replace(' ✱', '') : ''}
                </text>
              );
            })}
          </g>
        )}
        {PRICE_H > 0 && !hasAnyPrice && (
          <text x={L + 8} y={priceTop + 30} className="pc-emptytext">
            No price figures extracted from any bid event — indications only. Non-specific markers appear on the strip below.
          </text>
        )}

        {/* ---------- event strip(s) ---------- */}
        {rows.map((row, ri) => {
          const yTop = stripTop + (ri === 0 ? 0 : STRIP_H + (ri - 1) * SUB_H);
          const h = ri === 0 ? STRIP_H : SUB_H;
          const yMid = yTop + h / 2;
          const { clusters, before, after } = clusterRow(stripEvents(row.cats));
          const perBidderRows = activeTab === 'parties' && ri === 0 && bidders.length > 1;
          return (
            <g key={`row${ri}`}>
              <line x1={L} y1={yTop} x2={L + PW} y2={yTop} className="pc-lane-rule" />
              <text x={L - 8} y={yMid + 3} className="pc-lane-label" textAnchor="end">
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
                            : eventTipLines(first)
                        )
                      }
                      onMouseLeave={hideTip}
                      onClick={(evt) => clusterClick(evt, c)}
                      style={{ cursor: 'pointer' }}
                    >
                      {many ? (
                        <g>
                          <rect x={c.x - 11} y={cy - 8} width={22} height={16} rx={8} className={`pc-pill${dim ? ' pcm-dim' : ''}`} />
                          <text x={c.x} y={cy + 3.5} className="pc-pill-n" textAnchor="middle">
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
              {/* edge affordances */}
              {before > 0 && (
                <g onClick={() => pan(-1)} style={{ cursor: 'pointer' }}>
                  <rect x={L} y={yTop} width={26} height={h} className="pc-fade-l" />
                  <text x={L + 3} y={yMid + 3} className="pc-more">
                    ← {before}
                  </text>
                </g>
              )}
              {after > 0 && (
                <g onClick={() => pan(1)} style={{ cursor: 'pointer' }}>
                  <rect x={L + PW - 26} y={yTop} width={26} height={h} className="pc-fade-r" />
                  <text x={L + PW - 3} y={yMid + 3} className="pc-more" textAnchor="end">
                    {after} →
                  </text>
                </g>
              )}
            </g>
          );
        })}

        {/* ---------- brush ---------- */}
        <g>
          <rect
            x={L}
            y={brushTop}
            width={PW}
            height={BRUSH_H}
            className="pc-brush-bg"
            onMouseDown={onBrushDown}
            onDoubleClick={() => setDomain(null)}
          />
          {domains.contextBreak && (
            <g>
              <line x1={L + PW * 0.15} y1={brushTop} x2={L + PW * 0.15} y2={brushTop + BRUSH_H} className="pc-break" />
              <text x={L + PW * 0.075} y={brushTop + BRUSH_H - 4} className="pc-axis" textAnchor="middle">
                earlier history (compressed)
              </text>
            </g>
          )}
          {/* density dots + faded price line */}
          {strip.map((e, i) => (
            <circle key={`bd${i}`} cx={brushX(Date.parse(e.date))} cy={brushTop + BRUSH_H - 8} r={1.4} className="pc-density" />
          ))}
          {priceSeries.map((s) => {
            const pts = s.points.filter((p) => p.value !== null);
            if (pts.length < 2) return null;
            const path = pts
              .map(
                (p, i) =>
                  `${i === 0 ? 'M' : 'L'} ${brushX(p.ms)} ${brushTop + 6 + (1 - (p.value - priceData.vMin) / Math.max(priceData.vMax - priceData.vMin, 0.01)) * (BRUSH_H - 18)}`
              )
              .join(' ');
            return <path key={`bp-${s.bidder.id}`} d={path} className="pc-brush-price" style={{ stroke: colorOf.get(s.bidder.id) }} />;
          })}
          {/* selection window */}
          <rect
            x={brushX(d0)}
            y={brushTop}
            width={Math.max(brushX(d1) - brushX(d0), 4)}
            height={BRUSH_H}
            className="pc-brush-sel"
            onMouseDown={onBrushDown}
            onDoubleClick={() => setDomain(null)}
          />
          <text x={L} y={brushTop + BRUSH_H + 14} className="pc-axis">
            {full ? fmtMs(full[0]) : ''}
          </text>
          <text x={L + PW} y={brushTop + BRUSH_H + 14} className="pc-axis" textAnchor="end">
            {full ? fmtMs(full[1]) : ''}
          </text>
          <text x={L + PW / 2} y={brushTop + BRUSH_H + 14} className="pc-axis pc-hint" textAnchor="middle">
            {fmtMs(d0)} → {fmtMs(d1)} · drag to zoom, double-click to reset
          </text>
        </g>
      </svg>

      {/* tooltip / popover */}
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
    </div>
  );
}
