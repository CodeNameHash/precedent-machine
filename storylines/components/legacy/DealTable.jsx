// The legacy "Deal Repo" table, extracted verbatim from ../pages/storylines/legacy/index.js
// (the untouched legacy home) so every consumer renders the literal same
// markup/classes instead of a re-imitation. Design-polish reversal
// (Ben, 2026-07-25) asked /storylines/deals to go back to exactly this
// table style ("looks like the precedent machine landing page"), reused
// wholesale via this shared component rather than rebuilt from scratch —
// see ../pages/storylines/legacy/index.js (legacy home, still renders its own filtered table
// through this same component) and ../pages/storylines/deals/index.js (the
// deals library, publishing L3 deal_summaries through it).
//
// The table shell (thead/tbody classes, row hover treatment, cell padding)
// is owned here. Callers supply `columns` (cell content) and, optionally,
// `renderActions` (the trailing per-row button cell) and `hrefFor` (wraps
// the first column's content in a row link, matching the legacy Target
// column's behavior exactly).

import Link from "next/link";

export function DealTable({ deals, columns, hrefFor, renderActions, emptyMessage = "No deals match your filters." }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b border-ink/15 text-left">
            {columns.map((c) => (
              <th
                key={c.key}
                className={`py-2 pr-3 font-ui text-[10px] font-semibold uppercase tracking-wide text-inkLight${c.align === "right" ? " text-right" : ""}`}
              >
                {c.label}
              </th>
            ))}
            {renderActions ? (
              <th className="py-2 pl-3 text-right font-ui text-[10px] font-semibold uppercase tracking-wide text-inkLight"></th>
            ) : null}
          </tr>
        </thead>
        <tbody className="divide-y divide-ink/10">
          {deals.map((d, rowIdx) => (
            <tr key={d.deal_id || rowIdx} className="group align-top hover:bg-paper2/20">
              {columns.map((c, i) => {
                const content = c.render(d);
                return (
                  <td key={c.key} className={`py-3 pr-3${c.align === "right" ? " text-right" : ""}`}>
                    {i === 0 && hrefFor ? (
                      <Link href={hrefFor(d)} className="block">
                        {content}
                      </Link>
                    ) : (
                      content
                    )}
                  </td>
                );
              })}
              {renderActions ? <td className="py-3 pl-3 text-right">{renderActions(d)}</td> : null}
            </tr>
          ))}
        </tbody>
      </table>
      {!deals.length ? (
        <div className="py-12 text-center font-ui text-sm text-inkLight">{emptyMessage}</div>
      ) : null}
    </div>
  );
}
