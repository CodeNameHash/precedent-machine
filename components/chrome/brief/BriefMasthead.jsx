// The shared masthead — one header for the deal page AND the phrasebook, both
// matched to the precedent machine's review-page banner
// (/workspace/precedent-machine/components/review-v2/DealHeader.jsx).
//
// Ben, 2026-07-26, verbatim: "Deal REPO should be up next to METsera Inc.
// Metsera Inc should be in same font as Pfizer Inc. Also make them equally
// prominent - e.g. Metsera / Pfizer."
//
// So, versus PM: PM keeps its wordmark one tier up in a separate 56px TopBar.
// Here the wordmark sits INSIDE the masthead row, immediately left of the deal
// identity and separated by the same 1px hairline PM uses between its metric
// columns. Everything else is PM's geometry unchanged — 108px fixed at >=768px
// (auto below), 20/32px gutters, full-height column dividers, the outlined
// action button that inverts on hover, and PM's priority-based responsive
// shedding so the party names are the last thing to survive.
//
// `title` and `subtitle` let non-deal surfaces (the phrasebook) carry the same
// bar with their own identity in the same slot, per Ben's "same header + banner
// as the deal page (identical geometry/typography, content differs)".

import React from 'react';
import Link from 'next/link';

/** PM's self-measuring sticky offset: publish the live height as a CSS var so
 *  nothing sticking under the masthead has to hardcode 108px (PM does exactly
 *  this in pages/review/[id].js with a ResizeObserver). */
export function useMastheadHeight(ref) {
  React.useEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === 'undefined') return undefined;
    const apply = () => {
      document.documentElement.style.setProperty('--brf-head-h', `${el.offsetHeight}px`);
    };
    apply();
    const ro = new ResizeObserver(apply);
    ro.observe(el);
    return () => {
      ro.disconnect();
      document.documentElement.style.removeProperty('--brf-head-h');
    };
  }, [ref]);
}

function Metric({ label, value, priority }) {
  if (value === null || value === undefined || value === '') return null;
  const cls = ['brf-metric', priority === 3 ? 'brf-metric-p3' : priority === 2 ? 'brf-metric-p2' : '']
    .filter(Boolean)
    .join(' ');
  return (
    <div className={cls}>
      <div className="brf-label brf-label-9" style={{ whiteSpace: 'nowrap' }}>
        {label}
      </div>
      <div className="brf-metric-value" title={typeof value === 'string' ? value : undefined}>
        {value}
      </div>
    </div>
  );
}

export default function BriefMasthead({
  /** The two parties, rendered at identical size/weight/family with a slash between. */
  target = null,
  acquirer = null,
  /** A non-deal identity (phrasebook) — occupies the same slot as `target`. */
  title = null,
  subtitle = null,
  status = null,
  metrics = [],
  actions = null,
  innerRef = null,
}) {
  const localRef = React.useRef(null);
  const ref = innerRef || localRef;
  useMastheadHeight(ref);

  const shown = (metrics || []).filter((m) => m && m.value !== null && m.value !== undefined && m.value !== '');

  return (
    <header className="brf-masthead" ref={ref}>
      <div className="brf-masthead-row">
        {/* Ben, 2026-07-27: the wordmark goes HOME — /storylines (phrasebook +
            deal index), not the legacy /storylines/deals table he rejected. */}
        <Link href="/storylines" className="brf-wordmark">
          <span className="brf-wordmark-mark" aria-hidden="true" />
          Deal Repo
        </Link>

        <span className="brf-masthead-rule" aria-hidden="true" />

        <div className="brf-identity">
          <div className="brf-parties">
            {target ? <h1 className="brf-party">{target}</h1> : null}
            {target && acquirer ? (
              <span className="brf-party-sep" aria-label="acquired by">
                /
              </span>
            ) : null}
            {acquirer ? <p className="brf-party">{acquirer}</p> : null}
            {!target && !acquirer && title ? <h1 className="brf-party">{title}</h1> : null}
          </div>
          {status || subtitle ? (
            <div className="brf-identity-meta">
              {status ? <span className="brf-chip">{status}</span> : null}
              {subtitle ? (
                <span className="brf-label brf-label-9" style={{ fontWeight: 700 }}>
                  {subtitle}
                </span>
              ) : null}
            </div>
          ) : null}
        </div>

        {shown.length ? (
          <div className="brf-metrics">
            <div className="brf-metrics-inner">
              {shown.map((m) => (
                <Metric key={m.label} label={m.label} value={m.value} priority={m.priority} />
              ))}
            </div>
          </div>
        ) : null}

        {actions ? <div className="brf-masthead-actions">{actions}</div> : null}
      </div>
    </header>
  );
}
