// Category filter chips, in the brief chrome.
//
// PM's rule (MergertraceStyles.jsx): a chip never shouts — it sits at or below
// body size, sharp-cornered, and carries its colour as a small dot plus a 25%
// border, never as a saturated fill. The old solid-fill version read as six
// competing buttons above the timeline; this reads as a filter.

import React from "react";
import { categories } from "./categories";

export default function CategoryFilter({ activeTypes, onToggleType, shown, total }) {
  return (
    <div
      className="brf-scroll-row brf-scroll-thin"
      style={{
        display: "flex",
        alignItems: "center",
        gap: 6,
        overflowX: "auto",
        padding: "7px 20px",
        borderBottom: "1px solid var(--brf-line)",
      }}
    >
      {Object.entries(categories).map(([key, cat]) => {
        const active = activeTypes.includes(key);
        return (
          <button
            key={key}
            type="button"
            onClick={() => onToggleType(key)}
            aria-pressed={active}
            className="brf-pill"
            style={{
              flexShrink: 0,
              cursor: "pointer",
              fontSize: 10,
              fontWeight: 700,
              textTransform: "uppercase",
              letterSpacing: "0.08em",
              padding: "3px 8px",
              background: active ? "var(--brf-paper-2)" : "transparent",
              borderColor: active ? cat.color : "var(--brf-line)",
              color: active ? "var(--brf-ink)" : "var(--brf-ink-faint)",
            }}
          >
            <span
              aria-hidden="true"
              style={{
                width: 7,
                height: 7,
                display: "inline-block",
                background: active ? cat.color : "transparent",
                border: active ? "none" : `1px solid var(--brf-line-strong)`,
              }}
            />
            {cat.label}
          </button>
        );
      })}
      <span className="brf-num" style={{ marginLeft: "auto", flexShrink: 0, fontSize: 10, color: "var(--brf-ink-faint)" }}>
        {shown}/{total}
      </span>
    </div>
  );
}
