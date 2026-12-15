# Graveyard

Read this file before reviving an old design. An entry says why an approach was
rejected and what evidence would justify reconsidering it.

## 1. The Trash directory as the active repository

Rejected: 2026-09-03.

Reason: `.Trash/deal-storylines` contains the best branch and recoverable Git
objects, but it is not a durable working location.

Replacement: the durable clone at
`/Users/bengoodchild/Documents/Claude/deal-storylines`, with Trash branches and
unreachable commits preserved as recovery references.

Reconsider only if the durable clone is lost and recovery is required.

## 2. Day-by-day roadmap grid

Rejected: 2026-09-03.

Reason: it hides dependencies and implies false scheduling precision.

Replacement: ordered workstreams, parallel lanes, blocking edges, duration
estimates, and milestone dates.

## 3. Public launch as the first complete feature release

Rejected: 2026-09-03.

Reason: the internal proof must test the full product behaviour on the fixed 50
deals. Waiting until public launch to add evidence, corrections, review, search,
comparison, or timelines defeats the proof.

Replacement: feature-complete internal proof, then corpus and operational scale.

## 4. One linear programme for every module

Rejected: 2026-09-03.

Reason: modules can deepen independently and share foundations. A single linear
list hides safe parallel work.

Replacement: one core-product lane plus module workstreams with explicit shared
contracts and dependencies.

## 5. Generic lawyer summary

Rejected: 2026-09-03.

Reason: the label does not state what the user will receive.

Replacement: named transaction facts, legal structure, status, unusual terms,
and links to the modules that prove them.

## 6. Empty future modules on deal pages

Rejected: 2026-09-03.

Reason: unavailable modules add noise and make the product look incomplete.

Replacement: show only available modules. Important overview facts can appear
before their deeper module exists.

## 7. Separate entity-market-intelligence product stream

Rejected: 2026-09-03.

Reason: cross-deal company, adviser, and lawyer searches belong in the core
search and Deal Terms experience.

Replacement: entity pages and cross-deal search reuse the same deal corpus.
