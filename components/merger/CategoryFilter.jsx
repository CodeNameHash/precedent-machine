import React from "react";
import { categories } from "./categories";

export default function CategoryFilter({ activeTypes, onToggleType, shown, total }) {
  return (
    <div className="flex items-center gap-1.5 overflow-x-auto border-b border-foreground/15 bg-background px-5 py-2">
      {Object.entries(categories).map(([key, cat]) => {
        const active = activeTypes.includes(key);
        return (
          <button
            key={key}
            type="button"
            onClick={() => onToggleType(key)}
            className={`inline-flex shrink-0 items-center gap-1 border px-2 py-1 font-body text-[11px] font-semibold uppercase tracking-wide transition-colors ${
              active ? "text-background" : "border-foreground/25 bg-background text-muted-foreground hover:text-foreground"
            }`}
            style={active ? { backgroundColor: cat.color, borderColor: cat.color } : undefined}
          >
            <span className="h-2 w-2" style={{ backgroundColor: active ? "#ffffff" : cat.color }} />
            {cat.label}
          </button>
        );
      })}
      <span className="ml-auto shrink-0 font-body text-[10px] tabular-nums text-muted-foreground">
        {shown}/{total}
      </span>
    </div>
  );
}
