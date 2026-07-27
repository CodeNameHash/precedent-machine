// One event on the Background-of-the-Merger rail.
//
// Ben, 2026-07-26: "When things happen all on one day... just have Nov 7 appear
// once." The date gutter moved OUT of this component and up into
// components/merger/Timeline.jsx's day header — an event now renders only what
// distinguishes it from its neighbours on the same day. It is skinned in the
// brief chrome (styles/brief.css), which is the precedent machine's review-page
// design language.

import React, { useState } from "react";
import { categories } from "./categories";
import { format, parseISO } from "date-fns";
import { Repeat } from "lucide-react";
import { usd } from "@/lib/ui/format";
import SpanDisclosure from "./SpanDisclosure";

const RESOLUTION_LABELS = {
  stated_in_span: null, // exact date in the span itself — no note needed
  contained_in_dated_occasion: "Date inherited from the dated occasion containing this event",
  narrative_interval: "Bounded by the surrounding dated events in narrative order",
  stated_retrospectively: "Date stated in a later retelling",
};

const RETELLING_KIND_LABELS = {
  recap: "Recap",
  pluperfect_backstory: "Backstory",
  cross_reference: "Cross-reference",
  duplicate: "Duplicate narration",
};

function parseDay(iso) {
  try {
    if (iso) {
      const parsed = parseISO(iso);
      if (!isNaN(parsed.getTime())) return parsed;
    }
  } catch (_) {}
  return null;
}

export function fmtRange(startIso, endIso) {
  const s = parseDay(startIso);
  const e = parseDay(endIso);
  if (!s || !e) return null;
  if (startIso === endIso) return format(s, "MMM d, yyyy");
  const sameYear = s.getFullYear() === e.getFullYear();
  const sameMonth = sameYear && s.getMonth() === e.getMonth();
  if (sameMonth) return `${format(s, "MMM d")}–${format(e, "d, yyyy")}`;
  if (sameYear) return `${format(s, "MMM d")} – ${format(e, "MMM d, yyyy")}`;
  return `${format(s, "MMM d, yyyy")} – ${format(e, "MMM d, yyyy")}`;
}

function localHref(deepLink) {
  if (!deepLink) return null;
  try {
    const u = new URL(deepLink);
    return `${u.pathname}${u.search}${u.hash}`;
  } catch (_) {
    return deepLink;
  }
}

export default function TimelineEvent({ event, unaffectedPrice = null, quiet = false }) {
  const cat = categories[event.category] || categories.other;
  const [retellingsOpen, setRetellingsOpen] = useState(false);

  const approximate = Boolean(event.approximate);
  const rangeLabel = approximate ? fmtRange(event.dateStart, event.dateEnd) : null;
  const resolutionNote = event.dateResolution ? RESOLUTION_LABELS[event.dateResolution.method] : null;
  const retellings = event.retellings || [];
  const pct =
    event.price != null && unaffectedPrice != null && unaffectedPrice > 0
      ? (((event.price - unaffectedPrice) / unaffectedPrice) * 100).toFixed(1)
      : null;

  return (
    <li className="brf-event" title={resolutionNote || undefined}>
      <span
        className={`brf-event-dot${approximate || quiet ? " brf-event-dot-hollow" : ""}`}
        style={approximate || quiet ? { color: cat.color } : { backgroundColor: cat.color }}
        aria-hidden="true"
      />
      <div className="brf-event-head">
        <h3 className="brf-event-title">{event.title}</h3>
        <span
          className="brf-event-cat"
          style={{ color: cat.color, borderColor: cat.color, backgroundColor: `${cat.color}12` }}
        >
          {cat.label}
        </span>
      </div>
      {approximate && rangeLabel ? (
        <div style={{ marginTop: 3 }}>
          <span className="brf-chip brf-chip-quiet" title="The ledger records a range for this event, not a single day">
            Approximate · {rangeLabel}
          </span>
        </div>
      ) : null}
      {/* One announcement line per priced event (Ben, 2026-07-27): either the
          full typed package mix, or a bare price — never both. */}
      {event.announcement ? (
        <div className="brf-event-price">
          <span className="brf-event-price-value">{event.announcement}</span>
        </div>
      ) : event.price != null ? (
        <div className="brf-event-price">
          <span className="brf-event-price-value">{usd(event.price)}</span>
          {pct != null ? <span className="brf-event-price-delta">+{pct}%</span> : null}
        </div>
      ) : null}
      {event.description ? <p className="brf-event-desc">{event.description}</p> : null}
      <div className="brf-event-tools">
        <SpanDisclosure actionId={event.id} span={event.disclosure} />
        {retellings.length > 0 ? (
          <button
            type="button"
            className="brf-seetext brf-seetext-quiet"
            onClick={() => setRetellingsOpen((o) => !o)}
            title="This happening is narrated more than once in the filings"
          >
            <Repeat style={{ width: 9, height: 9 }} aria-hidden="true" />
            Narrated {retellings.length + 1}&times;
          </button>
        ) : null}
      </div>
      {retellingsOpen && retellings.length > 0 ? (
        <div className="brf-event-disclosure">
          <p className="brf-label brf-label-8" style={{ marginBottom: 6 }}>
            Later retellings of this happening
          </p>
          {retellings.map((r, i) => (
            <div key={r.mentionId || i} style={{ marginTop: i ? 8 : 0 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <span className="brf-chip brf-chip-quiet">{RETELLING_KIND_LABELS[r.kind] || r.kind}</span>
                {r.deepLink ? (
                  <a href={localHref(r.deepLink)} className="brf-seetext">
                    View span
                  </a>
                ) : null}
              </div>
              {r.quote ? (
                <p className="brf-quote brf-quote-corpus" style={{ marginTop: 5 }}>
                  {r.quote}
                </p>
              ) : null}
            </div>
          ))}
        </div>
      ) : null}
    </li>
  );
}
