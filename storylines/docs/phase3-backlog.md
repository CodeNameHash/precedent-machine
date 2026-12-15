# Phase-3 IR backlog

Items Ben approved to backlog at the M1 gate sign-off. All four came out of the
NL goldens as spec-level gaps that were disclosed at M1 as non-blocking
(docs/M1-GATE.md item 5); this file is where they wait for a Phase-3 packet.
None of them is a vocabulary change, so none needs a seed.

| # | Item | Context | Status |
|---|------|---------|--------|
| 1 | **Actor-identity predicate in the IR** | The query IR has no way to filter on *who* a participant is, so goldens phrased as "bidders" / "targets" fall back to unfiltered selection. Needs a predicate over `action_participants.side` / `party_id` that the executors will accept. | approved to backlog ben/2026-07-25 |
| 2 | **`party_relationships` as a selector source** | II.5 `party_relationships` is the correct home for the advisor/counsel typology but is not reachable from the IR, so relationship questions cannot be compiled. (Related: the `party_role_column` PENDING-VOCAB item, which needs the same table backfilled from `action_participants.cohort_note`.) | approved to backlog ben/2026-07-25 |
| 3 | **`GROUP BY` in the IR** | Aggregation is currently rendering-side only. Counting or bucketing questions ("how many deals per year") cannot be expressed in the IR itself, so the grouping is done after the fact and cannot be verified against the typed result contract. | approved to backlog ben/2026-07-25 |
| 4 | **Advisor prior-vs-current attribute** | Advisor disclosures do not distinguish a *prior* engagement from a *current* one, so conflict questions cannot separate the two. Likely a dimension on the advisor disclosure types — a vocabulary proposal for Ben when the packet is drafted, not an agent mint. | approved to backlog ben/2026-07-25 |

Provenance: Ben's M1 gate sign-off export, 2026-07-25 (`ben-signoff-2026-07-25`).
The ledger and vocabulary rulings from the same export were applied by
`scripts/enrich/apply-m1-signoff.js` against
`db/crosswalk/m1-signoff-2026-07-25.json`; these four are deliberately *not*
in that plan because they are IR work, not ledger work.
