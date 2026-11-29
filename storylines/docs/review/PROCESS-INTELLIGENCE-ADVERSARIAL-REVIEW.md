# Adversarial review — Canonical Process Intelligence design + plan (2026-07-27)

Reviewed: `2026-07-27-process-intelligence-design.md` and
`2026-07-27-process-intelligence-plan.md`, against Storylines
`claude/reengineer-ground-up-fvp47j@77688ad`, the live v5 ledger (including
the three applied repair passes), and the Metsera corpus as actually
extracted. Reviewer: the session that built the Storylines v5 system the
design demotes to evidence — read these findings as coming from the
territory, not the map.

Verdict up front: the design is sound and should proceed, but four findings
are load-bearing — two would make stated acceptance criteria unpassable as
written, one builds expensive work on a moving host, and one is a schedule
truth nobody has priced. None require rejecting the architecture.

---

## F1 — BLOCKING. The participant/release join is required by the gates but owned by no work package

The Metsera acceptance requires "requester, recipient, grantor and
beneficiary are not inferred from generic side labels" (design §Metsera 3)
and "party, adviser, economics and document filters work under the pinned
release" (§Metsera 9). WP3 certifies "requester and recipient" as
predicates. Every one of those is a participant-shaped query.

The plan knows the failure — the Storylines participant-hop defect is a
"mandatory regression test" and WP7 requires "a participant hop without
release-compatible deal identity fails validation" — but **failing closed is
not the same as working**, and no deliverable in WP1–WP7 actually builds the
release-compatible participant join (participants carrying deal identity, or
the executor resolving hop→deal under a watermark). As written, a fully
compliant implementation can pass every WP1–WP4 gate and then discover at
WP5 that acceptance items 3 and 9 are unimplementable without a schema
change that was never scheduled.

**Fix**: add the participant deal-join (schema + executor semantics +
live-vs-pinned equivalence proof) as a named WP2 deliverable — it is a
shared-fact/graph concern — with the WP7 regression then testing what WP2
built, not merely that its absence fails politely.

## F2 — BLOCKING as specified. Per-predicate certification vs the per-deal Process view

The release contains "only certified predicates and rows" (WP10). The
per-deal Process view renders "a chronological event list … backed by the
same released rows" (design §Per-deal Process view). First release certifies
one family: exclusivity.

Those three statements compose into a product that shows a deal
"chronology" containing **only exclusivity events** — no bids, no board
meetings, no responses. For a practitioner that is not a sparse timeline, it
is a *misleading* one: a chronology silently missing the events between its
entries invites exactly the false inference ("nothing happened between the
grant and the ending") the design elsewhere forbids ("never described as
market absence…"). The design also silently retires the Storylines Merger
Brief (full timeline, bid trajectory, price chart) with no landing spot; the
migration section retires serving but the product regression window is never
stated as a decision.

**Fix — pick one explicitly**: (a) defer the per-deal Process view until
enough families are certified that a chronology is honest, and say so; (b)
define a second admission tier for timeline display — events shown with a
visible "narrated, not certified" state, distinct from certified query
results (this contradicts "no candidate artefacts as market data" unless the
tier is defined as source-display rather than market data — a real
distinction the design could draw, since every event is still a verbatim
passage); or (c) scope the first per-deal view to an "Exclusivity history"
panel, named as such, never called a process timeline. Any of the three
works; the current text chooses none.

## F3 — HIGH. Building against fixtures of contracts that are themselves in flight

The whole parallelization strategy rests on "a pinned canonical contract
fingerprint" and "immutable contract fixtures" for contracts the active
Canonical V2 programme is still shaping ("before the relevant PM contracts
are physically available"). If V2 moves — and active programmes move — the
promise that integration is "replacing the fixture adapter with the
generated canonical adapter" quietly becomes a rewrite, and WP1's
"byte-equivalent logical shapes" proof was proven against a stale
fingerprint.

**Fix**: add to WP1 a re-pin cadence and a divergence gate: every N weeks
(or on any V2 contract merge touching `SharedServingRow`, Query IR, release
manifest, or the writer), regenerate fixtures from the live contracts, diff
against the pinned set, and adjudicate divergences before further WP4+
spend. Add one explicit sequencing rule: WP4 heavy extraction spend does not
begin until V2 freezes the specific contracts Process consumes — a freeze
list, not a whole-programme freeze.

## F4 — HIGH. Anonymous-bidder identity unification has no evidence rule, and Metsera's acceptance leans on it

"Pfizer and Novo events remain on the correct bidder tracks" presumes the
resolution Party 1 ↔ Novo Nordisk. In the Metsera corpus that unification
crosses documents: the DEFM14A anonymizes ("Party 1"), the DEFA14A names
Novo, and the bridge is retelling-based identity reasoning. The design lists
"anonymous source-local bidder labels" as an adversarial case and routes
"unresolved or conflicting entity identity" to review — but nowhere defines
the **evidence standard for cross-document unification of a source-local
label with a named entity**: what counts as a source-backed bridge (an
explicit equation in a later filing? a retelling with matching date +
economics?), what typed state a probable-but-unstated unification takes, and
whether a track may serve under its source-local label when unification
fails. Without this, either WP5 certifies an inference with no rule behind
it, or every anonymous-bidder deal in the 25-deal pilot (there will be
many; anonymization is the norm pre-announcement) lands in manual review
with no contract to review against.

**Fix**: WP3 gains a deliverable: the entity-unification evidence contract —
bridge witness types, a typed `unified` / `source_local_only` /
`conflicting` identity state, serving rules per state, and gold labels for
it in WP5/WP6. Note: tracks that serve under "Party 2 (not publicly
identified)" are an honest, useful product state — the contract should
permit it.

## F5 — MEDIUM. The "two independent discovery paths" are stages, not redundant discoverers

Path one is structural (find the sections); path two is semantic (run the
question set over governed scope). One locates, one enumerates — that is a
pipeline with a scope-check, not independent discovery, and the
reconciliation step ("independent inventories reconcile all discovered…")
implies both paths produce candidate inventories, which the structural path
as described cannot. Meanwhile the real correlated-failure risk — both
enumerations flowing through the same model family with shared priors — is
named ("must not … silently agree through a common model response") but has
no mechanism.

**Fix**: either (a) declare the honest architecture — one enumerator plus a
structural scope/coverage check — and drop the independence claim, or (b)
make discovery genuinely redundant: the second enumerator must be
mechanistically different (lexical/pattern-based over the governed scope,
in the spirit of the Storylines lexicon), with a measured disagreement rate
as a certification input. (b) is worth it for exclusivity, where drafting is
formulaic enough for a non-model enumerator to be strong.

## F6 — MEDIUM. Diversification by "drafting pattern" is ungoverned ranking authority

Results diversify "by deal, bidder track and drafting pattern." Deal and
track are canonical identities. "Drafting pattern" is a similarity artifact
— someone's clusterer — and it decides *which market sample the
practitioner sees* while sitting entirely outside the certification,
registry, and release machinery that governs everything else on the page.
An unreviewed embedding model silently shaping the evidence set is exactly
the class of authority the design was written to eliminate; ranking is the
one place it survives.

**Fix**: define drafting-pattern identity as a governed derivation (method,
version, release-bound cluster assignments, visible in the audit surface),
or drop it from the first release and diversify by deal + track only.

## F7 — MEDIUM. The critical path is owner-hours, and the plan never prices it

Count the owner-adjudication gates: WP0 findings adjudication; WP3
legal-semantic approval of the frozen contract; WP5 dual independent gold
enumeration + reconciliation for Metsera; WP6 sealed golds for ≥25 deals
(dual enumeration, adversarial negatives, per-mismatch classification);
WP11 activation approvals. Dual-enumeration gold construction for 25
proxies of exclusivity narrative is realistically 60–120 hours of careful
reading by people qualified to adjudicate legal semantics — i.e.
substantially Ben. Nothing else in the plan is the bottleneck. A plan whose
binding constraint is unstated will slip in the one place no work package
can absorb.

**Fix**: WP0 adds an owner-effort budget per gate, and WP6 defines what gold
labor may be delegated (first-pass enumeration by a second reader/model
with owner adjudication of disagreements only) versus what may not
(semantic contract approval, dispute resolution).

## F8 — MEDIUM. "Freeze the branch and database state" — a git pin does not freeze a database

WP0 pins `77688ad`. The Storylines *ledger* — including the three applied
repair passes (receipts `8f8a486f`, `fa6c887c`, `0281befe`) whose rules the
plan wants to evaluate — lives in Supabase and keeps moving with any future
session. The migration's "frozen Storylines fixtures" (WP10 step 7 compares
against them) have no defined snapshot artifact.

**Fix**: WP0 deliverable: an exported, checksummed ledger snapshot (tables +
`pipeline_runs` + `l2_revisions`, with the release watermark) committed or
archived as the prototype-evidence artifact. Cheap now; impossible to
reconstruct honestly later.

## F9 — MEDIUM. Certification is point-in-time; corpus growth is forever

Certification attaches to predicate + extractor version over a sealed
pilot. Deal 26 onward is admitted by validators plus exception-only review
— which is a reasonable posture, but the design nowhere says how the
certified claim stays honest as the corpus grows on unseen filings: no
post-activation sampling audit, no drift trigger (e.g. exception-rate
threshold that re-opens certification), and coverage copy "generated from
the certification manifest" will keep asserting a pilot-vintage guarantee
over a corpus the pilot never saw.

**Fix**: WP11 adds a standing sampling audit (N served passages per period
walked back to source by a reviewer) and a defined recertification trigger;
the coverage statement distinguishes "certified on the sealed pilot" from
"admitted by validation since".

## F10 — LOW. Per-bidder adviser attribution will be mostly vacuous, and the WP2 proof can pass without proving anything

"In a multi-bidder process, counsel for Pfizer cannot be inherited by Novo"
is trivially satisfiable by attaching nothing — and for anonymous losing
bidders the sources genuinely disclose nothing, which is *why* Storylines
chose per-side. The design's demand is right for named bidders
(announcement PRs, 14D-9s); the text should state the expected sparsity so
the WP2 gate can't be gamed by vacuity and the UI plans for "adviser:
undisclosed" as the common state on losing tracks.

## Smaller notes

- **8–12 diversified passages vs a 25-deal corpus**: several certified
  exclusivity predicates will have fewer than 8 matching deals. Define the
  under-population behavior (show what exists with the coverage statement;
  never pad within one deal to reach the target).
- **"One bounded set-based database operation per ordinary query"** and
  three-way diversification + counts + coverage will not coexist over plain
  PostgREST; this quietly implies pre-baked serving projections with
  diversity keys. Fine — but then say the projection is the thing being
  admitted, and its generator is part of the release identity.
- **"One governed paragraph unit" context expansion** requires paragraph
  segmentation of normalized text as a governed, versioned artifact (the
  furniture clamp taught us segmentation is where verbatim promises go to
  die). Name it as a WP4 deliverable.
- **Metsera is a development set** and should be labelled as such in WP5:
  the extractor will have been iterated against it regardless of gold
  sealing order; WP6 is the only real test. The plan's sequencing already
  implies this — make it explicit so a Metsera pass is never marketed
  internally as generalization evidence.
- **WP0 pin is already aging**: `77688ad` was the branch tip at writing;
  further sessions have pushed beyond it. Pin by commit + ledger snapshot
  (F8), not "the branch".

## What the documents get right (so the findings have context)

The one-writer / one-query-door / fail-closed spine; predicate-scoped
certification instead of extractor-headline certification; refusing to
import v5 rows as truth while mining them as evidence; treating the
Storylines repair rules as candidate rules requiring safe-domain proofs;
the exact-evidence invariant with byte-reproduction; typed refusal over
nearest-predicate substitution; the adversarial programme, which already
contains most of the failure modes this corpus has actually produced. The
review found no case where the design's *principles* are wrong — every
finding above is the design not yet applying its own principles to itself.
