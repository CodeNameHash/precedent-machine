// The Background-of-the-Merger rail, grouped by day.
//
// Ben, 2026-07-26, verbatim: "When things happen all on one day (e.g. Nov 7 on
// metsera) - just have Nov 7 appear once." So the date is a DAY HEADER, printed
// once, and that day's events hang under it in narrative (source-offset) order.
// Metsera's 7 November alone previously printed "7 NOV 2025" seven times down
// the gutter.
//
// And: "undated events must stop cluttering the timeline — render them attached
// to their narrative position but visually quiet". The adapter anchors each
// dateless row to the day of the nearest preceding dated row in its own
// filing's narrative order (lib/server/merger-brief-adapter.js), so each day
// can carry a discreet, collapsed "also narrated here, undated" run. They keep
// their place in the story; they stop competing with dated events for the eye.

import React, { useMemo, useState } from "react";
import { format, parseISO } from "date-fns";
import { ChevronDown } from "lucide-react";
import TimelineEvent from "./TimelineEvent";
import { groupByDay } from "@/lib/storylines/timeline-days";

function parseDay(iso) {
  try {
    if (iso) {
      const parsed = parseISO(iso);
      if (!isNaN(parsed.getTime())) return parsed;
    }
  } catch (_) {}
  return null;
}

function UndatedRun({ events }) {
  const [open, setOpen] = useState(false);
  if (!events.length) return null;
  return (
    <div className="brf-undated-list" data-testid="undated-run">
      <button type="button" className="brf-undated-toggle" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
        <ChevronDown
          style={{ width: 11, height: 11, transform: open ? "rotate(180deg)" : "rotate(-90deg)", transition: "transform 120ms ease" }}
          aria-hidden="true"
        />
        {events.length} undated {events.length === 1 ? "entry" : "entries"} narrated here
      </button>
      {open ? (
        <>
          <p className="brf-undated-why">
            The filing narrates these alongside the events above but never gives them a date of their own. They are placed
            by where they appear in the text, not by a guess at when they happened.
          </p>
          <ul style={{ listStyle: "none", margin: "8px 0 0", padding: 0 }}>
            {events.map((e) => (
              <TimelineEvent key={e.id} event={e} quiet />
            ))}
          </ul>
        </>
      ) : null}
    </div>
  );
}

function DayGroup({ day, unaffectedPrice }) {
  const d = parseDay(day.date);
  const count = day.events.length + day.undated.length;
  return (
    <div className="brf-day" data-testid="timeline-day" data-date={day.date}>
      <div className="brf-day-head">
        <div className="brf-day-date">{d ? format(d, "d") : "—"}</div>
        <div className="brf-day-month">{d ? format(d, "MMM") : ""}</div>
        <div className="brf-day-year">{d ? format(d, "yyyy") : ""}</div>
        {count > 1 ? <div className="brf-day-count">{count} events</div> : null}
      </div>
      <ul style={{ listStyle: "none", margin: 0, padding: 0 }}>
        {day.events.map((e) => (
          <TimelineEvent key={e.id} event={e} unaffectedPrice={unaffectedPrice} />
        ))}
      </ul>
      <UndatedRun events={day.undated} />
    </div>
  );
}

export default function Timeline({ events, undatedEvents = [], unaffectedPrice = null }) {
  const { days, orphans } = useMemo(() => groupByDay(events || []), [events]);

  if (!days.length && !orphans.length && !undatedEvents.length) {
    return (
      <div style={{ padding: "56px 20px", textAlign: "center", fontSize: 13, color: "var(--brf-ink-faint)" }}>
        No events match the current filters.
      </div>
    );
  }

  return (
    <div className="brf-timeline">
      {days.map((day) => (
        <DayGroup key={day.date} day={day} unaffectedPrice={unaffectedPrice} />
      ))}

      {orphans.length ? (
        <div className="brf-undated" data-testid="undated-orphans">
          <div className="brf-undated-head">
            <span className="brf-undated-mark">—</span>
          </div>
          <UndatedRun events={orphans} />
        </div>
      ) : null}

      {/* The v5 ledger's own pending-work queue (unverified_reason
          'pending_adjudication:…'), which is a different thing from an undated
          row: an unresolved date is a recorded finding, this is work owed.
          0 rows in the current release, so the block disappears. */}
      {undatedEvents.length ? (
        <div className="brf-undated" data-testid="review-tray">
          <div className="brf-undated-head">
            <span className="brf-undated-mark">?</span>
          </div>
          <div className="brf-undated-list">
            <p className="brf-label brf-label-9">Queued for review</p>
            <p className="brf-undated-why">
              {undatedEvents.length} {undatedEvents.length === 1 ? "entry is" : "entries are"} flagged for human
              adjudication in the ledger. They are shown, not hidden.
            </p>
            <ul style={{ listStyle: "none", margin: "8px 0 0", padding: 0 }}>
              {undatedEvents.map((e) => (
                <TimelineEvent key={e.id} event={e} quiet />
              ))}
            </ul>
          </div>
        </div>
      ) : null}
    </div>
  );
}
