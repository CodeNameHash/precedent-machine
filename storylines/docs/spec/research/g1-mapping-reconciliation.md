# GATE G1 — Mapping reconciliation report (12-deal corpus → actions ledger)

2026-07-24. Applied via REST (lib/mapping/apply-rest.js) with Ben's round-1
adjudication overrides. Independently verified by the integration owner.

## Corpus totals (verified twice: applier + independent REST counts)
- Occurrences in: 1,327 → actions: **1,327** (nothing dropped, nothing superseded)
- Pending adjudication: **116** (175 ambiguous − 59 Ben-decided)
- Open-world: 0 (no unmappable rows in this corpus)
- Positions attached: **615/616** (1 named exception: SecureWorks position with
  by-design null occurrence, id 7bf0aa14…)
- Postures attached: **196/196** · participants: 3,371 · retells links: 16
- l2_revisions: **5,525** (= actions + participants + positions + postures + links)
- Resolve receipts: 12 deals, all status ok (13 incl. idempotency re-run)
- Idempotency proven: Dyax re-apply produced zero row churn.

## Per-deal (occ→actions | pending | positions | postures)
Dyax 60→60|5|18|7 · Cooper 102→102|10|15|13 · Covance 121→121|12|43|22 ·
Envestnet 117→117|7|48|9 · Kraft 84→84|4|41|7 · Prometheus 64→64|7|25|12 ·
Redfin 118→118|11|56|17 · SecureWorks 95→95|7|38+1exc|14 · SkyWater 95→95|5|69|18 ·
TopBuild 78→78|4|34|10 · Metsera 178→178|25|134|45 · Forest City 215→215|19|94|22

## Notes
- Fan-in merge mechanism ran corpus-wide and formed 0 cross-occurrence merges
  (merge-eligible rows never co-occur on one span/proposal group in this corpus);
  "actions owning multiple positions" is satisfied by merge-target actions (13 in
  Metsera, up to 4 positions each).
- Override row 76a7f217 ("petered out" comment) is an Envestnet occurrence;
  Covance's decided discussions_terminated rows came from other decisions.
- REST quirks recorded in lib/mapping/apply-rest.js header (partial-index
  upsert workaround, FK-disambiguated embeds, no-expression row_version bumps).
