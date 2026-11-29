// Per-tab placeholder copy (ported from merger-trace-flow src/data/handoff.js).
// The "belongs" line describes what the tab shows when extracted; the reason
// line is filled from the deal object's _provenance nullReason strings.

export const tabGaps = {
  metrics: {
    label: "Metrics",
    belongs:
      "Key metrics (days first-contact to signing, total price bumps, bidders in final round, premium to unaffected, final price/share, enterprise value), a price-trajectory chart by bidder, deal terms, and a bid-history table.",
  },
  people: {
    label: "People",
    belongs:
      "Parties (target, acquirer, competing bidders), their financial advisors and legal counsel, financing sources, and key target directors/officers.",
  },
  conflicts: {
    label: "Conflicts",
    belongs:
      "Conflict-of-interest disclosures (lender overlaps, advisor ownership, director relationships, executive change-of-control benefits) with status (Waived / Disclosed / Recused).",
  },
  documents: {
    label: "Documents",
    belongs:
      "Deal documents (CIM, process letter, merger-agreement drafts, mark-ups, definitive agreement) with date, parties, and open terms per draft.",
  },
  process: {
    label: "Process",
    belongs:
      "Sales-process funnel: parties contacted → first-round IOIs → invited to second round → final offers → selected bidder, with stage counts and conversion %.",
  },
  terms: {
    label: "Terms",
    belongs:
      "Evolution of key terms across drafts (termination fee, matching period, consideration, MAC carve-outs, financing condition), final draft highlighted.",
  },
};

// _provenance keys that explain each tab when its data is null/empty.
export const tabProvenanceFields = {
  metrics: ["metrics", "bidHistory", "perSharePrice", "premium", "unaffectedPrice", "enterpriseValue", "matchingPeriodDays", "cvrs"],
  people: ["parties"],
  conflicts: ["conflicts"],
  documents: ["documents"],
  process: ["funnel"],
  terms: ["termsEvolution"],
};

/** Distinct _provenance nullReason strings relevant to a tab. */
export function tabNullReasons(deal, tabKey) {
  const prov = (deal && deal._provenance) || {};
  const prefixes = tabProvenanceFields[tabKey] || [];
  const reasons = [];
  for (const [key, val] of Object.entries(prov)) {
    if (!val || typeof val.nullReason !== "string") continue;
    if (prefixes.some((p) => key === p || key.startsWith(`${p}.`) || key.startsWith(`${p}[`))) {
      if (!reasons.includes(val.nullReason)) reasons.push(val.nullReason);
    }
  }
  return reasons;
}
