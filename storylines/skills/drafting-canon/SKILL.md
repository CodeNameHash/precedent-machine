---
name: drafting-canon
description: >
  Answer "how do we typically phrase X?" for M&A drafting by retrieving cited
  exemplar phrasings from the firm's Deal Storylines narrative corpus (SEC
  proxy Background sections) and the Precedent Machine provision corpus. Use
  when an attorney asks how a provision or a Background-narrative beat is
  usually worded, wants precedent language for a clause, or asks what the
  corpus norm is for a drafting pattern. Every returned example carries a
  citation (filing_version_id + char span for narrative; PM provision id for
  provisions). Never invents examples: when the corpus lacks three relevant
  exemplars the answer is labeled insufficient_corpus.
---

# Drafting canon — "how do we phrase X?"

## Deployment gate

This skill consumes phrasing questions which, on live matters, are privileged
work product. It must run only against an endpoint allowed by
`docs/spec/wp/ENTERPRISE-CLAUDE.md` (§2 options, §3 egress posture) and must
not go live on matter data until the §12 rollout gates pass. Building and
testing against the public EDGAR corpus is permitted.

## Pipeline

1. **Parse** the question into a structured request — `prompts/query-parse.md`.
2. **Retrieve** top ~50 candidates by BM25 over the chosen corpus
   (`lib/canon/retrieve.js`), honoring stance facets (require groups) and
   cohort filters (sector, era).
3. **Rank** (`lib/canon/rank.js`): exclude unverified events and WP5 phrasing
   anomalies; blend relevance with canonicality (low perplexity under the
   WP5 domain LM = corpus-typical phrasing); cap per-deal with backfill.
4. **Re-rank** with the LLM — `prompts/rerank.md`. Keeps direct exemplars,
   close variants, and on-subject counter-examples; drops vocabulary
   coincidences. The LLM can only subset, never add.
5. **Synthesize** — `prompts/synthesize.md`. Canonical pattern + drafting
   notes + confidence, referring to exemplars strictly as [1]..[n].
   Citations are attached programmatically from source rows, never generated.

## Recipes

- `recipes/narrative-lookup.md` — Background-narrative phrasing ("the board
  considered X and dismissed it").
- `recipes/provision-lookup.md` — provision/clause phrasing from PM.

## Hard rules

- Never quote text that is not in a retrieved exemplar.
- Never cite an exemplar number that does not exist.
- Fewer than 3 surviving exemplars → answer `insufficient_corpus`, state the
  count found, do not synthesize a pattern.
- Never send the attorney's own draft text to any outbound service.
