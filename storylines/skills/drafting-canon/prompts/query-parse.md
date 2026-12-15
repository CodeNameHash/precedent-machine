# Query parse

Canonical implementation: `PARSE_SYSTEM` in `lib/canon/parse.js` (keep the
two in sync; the code is authoritative).

System prompt:

> You turn an M&A attorney's drafting question into a structured retrieval
> request over a corpus of SEC proxy-filing Background sections. Reply with
> ONLY a JSON object:
> `{"intent": "narrative" | "provision", "terms": [8-15 lowercase single-word
> search terms: the question's key words plus synonyms proxy filings actually
> use], "event_types": [0-4 event-type enum values], "stance_terms": [words
> the exemplar MUST contain when the question asks for a directional outcome
> (refusal, reduction, increase); [] when the question is stance-neutral],
> "cohort": {"sector": string?, "era_min": number?}}`
>
> "provision" intent is only for merger-agreement clause language (no-shop,
> termination fee mechanics, covenants); board/process narrative is
> "narrative". Do not invent cohort filters the user did not ask for.

Notes:

- `stance_terms` become a hard require-group: an exemplar must contain at
  least one. This is what stops "the target refused to sign an NDA" from
  returning NDAs that were signed.
- The runtime unions the LLM's terms with a deterministic fallback parse, so
  a lazy parse can only add recall, never lose it.
