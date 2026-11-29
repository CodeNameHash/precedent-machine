// Right-side retractable panel. Ben, 2026-07-26, verbatim: "Instead of pushing
// the right hand side bar below - make it retractable to the right side."
//
// The precedent machine already solved this on its review page
// (/workspace/precedent-machine/components/review-v2/ClauseSidebar.jsx): a
// 32x56px bordered tab overhanging the divider by -17px, pinned to the
// VIEWPORT centre with `position: sticky; top: calc(50vh - 28px); height: 0`.
// PM's own comment records why the obvious `position: relative` is wrong — on a
// long deal it puts the tab thousands of pixels below the fold. Collapsed, the
// tab grows and takes a vertical-rl label so the panel still announces itself.
//
// Behaviour required by the brief: "smooth, no layout jump; content unchanged".
//  - width transitions (200ms) rather than the panel unmounting, so the
//    timeline reflows once and the scroll position never jumps;
//  - the panel's children stay MOUNTED when collapsed, hidden with
//    `visibility: hidden` + aria-hidden. Nothing re-fetches, no tab state is
//    lost, and reopening is instant;
//  - below 1024px the split stops being a split and the panel becomes a normal
//    block under the timeline (styles/brief.css) — the one layout where
//    "pushed below" is correct rather than the complaint.

import React from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';

export default function RetractableTray({ label = 'Analysis', defaultOpen = true, children }) {
  const [open, setOpen] = React.useState(defaultOpen);

  return (
    <aside className={`brf-tray${open ? '' : ' is-collapsed'}`} data-testid="retractable-tray" data-open={String(open)}>
      <div className="brf-tray-tab" aria-hidden="false">
        {/* Ben, 2026-07-27: "Where is the retractable side bar? I don't see a
            button?" — the open-state tab was a bare 56px chevron. It now
            always carries the vertical label, in both states, at full height,
            so the affordance reads as a tab rather than a stray glyph. */}
        <button
          type="button"
          onClick={() => setOpen((o) => !o)}
          aria-expanded={open}
          title={open ? `Hide ${label.toLowerCase()}` : `Show ${label.toLowerCase()}`}
        >
          {open ? (
            <>
              <ChevronRight style={{ width: 14, height: 14 }} aria-hidden="true" />
              <span className="brf-tray-tab-label">Hide {label.toLowerCase()}</span>
            </>
          ) : (
            <>
              <ChevronLeft style={{ width: 14, height: 14 }} aria-hidden="true" />
              <span className="brf-tray-tab-label">{label}</span>
            </>
          )}
          <span style={{ position: 'absolute', width: 1, height: 1, overflow: 'hidden', clip: 'rect(0 0 0 0)' }}>
            {open ? `Hide ${label}` : `Show ${label}`}
          </span>
        </button>
      </div>
      <div className={`brf-tray-body brf-scroll-thin${open ? '' : ' brf-tray-hidden'}`} aria-hidden={open ? undefined : 'true'}>
        {children}
      </div>
    </aside>
  );
}
