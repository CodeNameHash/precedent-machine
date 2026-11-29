import React from "react";
import { ExternalLink } from "lucide-react";

// D6 / DATA-MODEL-V2.md §4.3: any financial figure exposes its basis on
// hover — formula, named inputs with verbatim quotes, deep links to the
// Background span, and the stated-vs-computed check when the filing states
// the figure too. Wrap the displayed value; pass the deal object's _basis
// entry. Renders children untouched when no basis exists.

function localHref(deepLink) {
  if (!deepLink) return null;
  try {
    const u = new URL(deepLink);
    return `${u.pathname}${u.search}${u.hash}`;
  } catch (_) {
    return deepLink;
  }
}

function InputRow({ input }) {
  const src = input.source || {};
  const href = localHref(src.deepLink);
  return (
    <div className="border-l-2 border-foreground/15 pl-2">
      <div className="flex items-baseline justify-between gap-2">
        <span className="font-body text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">{input.name}</span>
        <span className="font-body text-[11px] font-bold tabular-nums text-foreground">{String(input.value)}</span>
      </div>
      {src.quote && (
        <p className="mt-0.5 font-heading text-[11px] italic leading-snug text-foreground/75">“{src.quote}”</p>
      )}
      <div className="mt-0.5 flex items-center gap-2">
        {src.kind && (
          <span className="font-body text-[9px] uppercase tracking-wide text-muted-foreground/80">{src.kind.replace(/_/g, " ")}</span>
        )}
        {href && (
          <a
            href={href}
            className="inline-flex items-center gap-0.5 font-body text-[9px] font-bold uppercase tracking-wide text-brand hover:underline"
            onClick={(e) => e.stopPropagation()}
          >
            View span <ExternalLink className="h-2.5 w-2.5" />
          </a>
        )}
      </div>
    </div>
  );
}

export default function BasisHover({ basis, children, align = "right" }) {
  if (!basis || !basis.formula) return <>{children}</>;
  const check = basis.stated_check || null;
  return (
    <span className="group/basis relative inline-flex cursor-help items-baseline">
      <span className="border-b border-dotted border-foreground/40">{children}</span>
      <span
        className={`invisible absolute top-full z-50 mt-1.5 block w-[330px] border border-foreground/25 bg-background p-3 text-left opacity-0 shadow-[0_2px_12px_rgba(0,0,0,0.12)] transition-opacity duration-100 group-hover/basis:visible group-hover/basis:opacity-100 ${
          align === "right" ? "right-0" : "left-0"
        }`}
      >
        <span className="block font-body text-[9px] font-bold uppercase tracking-[0.18em] text-brand">Basis</span>
        <code className="mt-1 block whitespace-normal break-words bg-muted/50 px-1.5 py-1 font-mono text-[10px] leading-snug text-foreground/90">
          {basis.formula}
        </code>
        <span className="mt-2 block space-y-2">
          {(basis.inputs || []).map((input, i) => (
            <InputRow key={`${input.name}-${i}`} input={input} />
          ))}
        </span>
        {check && (
          <span className="mt-2 block border-t border-foreground/10 pt-2">
            <span className="flex items-baseline justify-between gap-2">
              <span className="font-body text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">Filing states</span>
              <span className="font-body text-[11px] font-bold tabular-nums text-foreground">{String(check.stated_value)}</span>
            </span>
            {check.quote && (
              <span className="mt-0.5 block font-heading text-[11px] italic leading-snug text-foreground/75">“{check.quote}”</span>
            )}
            <span
              className={`mt-1 block font-body text-[9px] font-bold uppercase tracking-wide ${
                check.disagrees ? "text-brand" : "text-muted-foreground"
              }`}
            >
              {check.disagrees ? "Disagrees with computed value — both shown, neither discarded" : "Matches computed value"}
            </span>
          </span>
        )}
      </span>
    </span>
  );
}
