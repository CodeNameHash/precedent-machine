// The disclosure panel under a timeline event, with progressive context.
//
// Ben, 2026-07-26: "When you hit show disclosure, have some buttons that appear
// to let you show more before / after the quote."
//
// The verbatim span is server-rendered and always present — opening the panel
// costs nothing. The buttons then widen the window in ~400-character steps by
// asking /api/storylines/span-context, which pulls a byte RANGE of the filing
// (never the whole document) and clamps the result through
// lib/storylines/context-clamp.js, so page furniture is never shown and the
// span is never truncated. Context renders quieter than the span so the quoted
// sentence keeps its edges.

import React from 'react';
import { ChevronDown, ChevronLeft, ChevronRight } from 'lucide-react';

const STEP = 400;
const MAX = 3000;

export default function SpanDisclosure({ actionId, span }) {
  const [open, setOpen] = React.useState(false);
  const [before, setBefore] = React.useState(0);
  const [after, setAfter] = React.useState(0);
  const [ctx, setCtx] = React.useState(null);
  const [busy, setBusy] = React.useState(false);
  const [failed, setFailed] = React.useState(null);

  React.useEffect(() => {
    if (!open || (before === 0 && after === 0)) return undefined;
    let live = true;
    setBusy(true);
    setFailed(null);
    fetch(`/api/storylines/span-context?action=${encodeURIComponent(actionId)}&before=${before}&after=${after}`)
      .then((r) => (r.ok ? r.json() : r.json().then((j) => Promise.reject(new Error(j.error || `HTTP ${r.status}`)))))
      .then((j) => {
        if (live) setCtx(j);
      })
      .catch((err) => {
        if (live) setFailed(err.message || String(err));
      })
      .finally(() => {
        if (live) setBusy(false);
      });
    return () => {
      live = false;
    };
  }, [open, before, after, actionId]);

  if (!span) return null;

  const atStartOfDoc = ctx && ctx.at_start && before > 0;
  const atEndOfDoc = ctx && ctx.at_end && after > 0;
  const moreBeforeDisabled = busy || before >= MAX || atStartOfDoc;
  const moreAfterDisabled = busy || after >= MAX || atEndOfDoc;
  const shownBefore = ctx ? ctx.before : '';
  const shownAfter = ctx ? ctx.after : '';
  const widened = before > 0 || after > 0;

  return (
    <>
      <button type="button" className="brf-seetext" onClick={() => setOpen((o) => !o)}>
        {open ? 'Hide disclosure' : 'See disclosure'}
        <ChevronDown
          style={{ width: 11, height: 11, transform: open ? 'rotate(180deg)' : 'none', transition: 'transform 120ms ease' }}
          aria-hidden="true"
        />
      </button>
      {open ? (
        <div className="brf-event-disclosure">
          <p className="brf-quote">
            {shownBefore ? <span className="brf-quote-context">{shownBefore}</span> : null}
            <span className={widened ? 'brf-quote-span' : undefined}>{ctx ? ctx.span : span}</span>
            {shownAfter ? <span className="brf-quote-context">{shownAfter}</span> : null}
          </p>
          <div className="brf-context-bar">
            <button
              type="button"
              className="brf-context-btn"
              disabled={moreBeforeDisabled}
              onClick={() => setBefore((b) => Math.min(MAX, b + STEP))}
            >
              <ChevronLeft style={{ width: 10, height: 10 }} aria-hidden="true" />
              {atStartOfDoc ? 'Start of filing' : 'More before'}
            </button>
            <button
              type="button"
              className="brf-context-btn"
              disabled={moreAfterDisabled}
              onClick={() => setAfter((a) => Math.min(MAX, a + STEP))}
            >
              {atEndOfDoc ? 'End of filing' : 'More after'}
              <ChevronRight style={{ width: 10, height: 10 }} aria-hidden="true" />
            </button>
            {widened ? (
              <button
                type="button"
                className="brf-context-btn"
                disabled={busy}
                onClick={() => {
                  setBefore(0);
                  setAfter(0);
                  setCtx(null);
                }}
              >
                Just the quote
              </button>
            ) : null}
            {busy ? <span className="brf-context-note">reading the filing…</span> : null}
            {!busy && ctx && ctx.truncated_for_furniture ? (
              <span className="brf-context-note">stopped at a page break</span>
            ) : null}
            {failed ? <span className="brf-context-note">context unavailable — {failed.replace(/_/g, ' ')}</span> : null}
          </div>
        </div>
      ) : null}
    </>
  );
}
