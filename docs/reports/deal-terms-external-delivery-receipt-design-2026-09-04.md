# Deal Terms external delivery receipt design, 2026-09-04

## Purpose

An external delivery receipt is a machine-readable record. It proves that an
external Deal Terms milestone was delivered through the allowed git channel.

This receipt closes adversarial finding H9. It gives Deal Storylines one
stable way to decide whether a `DA-*` external milestone is open, delivered,
blocked, superseded, refused, or still unsupported by released package
evidence.

The receipt must respect the package-only boundary:

- read only the PM coordination channel;
- bind only released package and verifier artefacts;
- never rely on PM runtime code, database state, CI state, or unpublished
  internal fields.

## Allowed evidence

Per the permitted PM coordination records:

- coordination protocol:
  `/Users/bengoodchild/precedent-machine-deal-terms-coord/docs/codex-program/handoffs/deal-terms/PROTOCOL.md`
- pins:
  `/Users/bengoodchild/precedent-machine-deal-terms-coord/docs/codex-program/handoffs/deal-terms/PINS.md`
- numbered A-messages:
  `/Users/bengoodchild/precedent-machine-deal-terms-coord/docs/codex-program/handoffs/deal-terms/outbox/A-0004-package-contract-v1-and-rulings.md`
  `/Users/bengoodchild/precedent-machine-deal-terms-coord/docs/codex-program/handoffs/deal-terms/outbox/A-0007-q0003-corpus-ruling-draft3.md`
  `/Users/bengoodchild/precedent-machine-deal-terms-coord/docs/codex-program/handoffs/deal-terms/outbox/A-0008-sealed-ten-selection-input.md`

The local Deal Storylines side already says:

- external dependency `DA-EXT-001` is package-only and git-channel only;
- W4 is blocked on `DA-R1`;
- the integration rule is: verified content-addressed package only, no alias
  guess, no PM internals.

## Problem to solve

Today the programme can name external milestones such as `DA-R1`, but it does
not have one machine-readable receipt that answers these questions:

1. What exact milestone was delivered.
2. Which exact package bytes and verifier bytes prove it.
3. What corpus size and deal count the delivery covers.
4. Whether the consumer verified the package successfully.
5. Whether the milestone is usable, blocked, superseded, or held.
6. Which local `DA-*` milestone can close from that evidence.

Without this receipt, a note or answer can be true in prose but still leave the
consumer unable to close a milestone deterministically.

## Producer facts supported by the permitted records

The permitted records support these facts:

- `PINS.md` says no released package exists as of 2026-09-03.
- `PINS.md` and `A-0007` say the current package contract draft is schema
  version `1.2.0`.
- `PINS.md` and `A-0007` say the only fixed producer set is ten agreements and
  ten unique transactions.
- `A-0008` says its selection input is informational only. It is not a
  released package, not a corpus-admission receipt, not a shared 50-deal
  selection, and not Ben approval.
- `A-0008` says Deal Storylines must still fill `target_cik`,
  `transaction_anchor`, and `ordinal`, and its `amendment_status` remains
  `NOT_EXAMINED`.

Any field below that goes beyond those facts is a proposed consumer
requirement, not a producer fact.

## Recommendation

Use one external delivery receipt file per externally claimed milestone.

The receipt should live in Deal Storylines, not PM. Deal Storylines needs its
own immutable consumer record of what it accepted and why.

Suggested path family:

`docs/reports/external-delivery-receipts/<milestone-id>/<receipt-id>.json`

Example:

`docs/reports/external-delivery-receipts/DA-R1/2026-09-04-da-r1-receipt.json`

## Receipt schema

Top-level shape:

```json
{
  "schema_version": 1,
  "receipt_type": "DEAL_TERMS_EXTERNAL_DELIVERY_RECEIPT/V1",
  "receipt_id": "sha256-hex of canonical receipt payload",
  "recorded_at": "2026-09-04T15:30:00Z",
  "recorded_by": "deal-storylines",
  "external_programme": {
    "dependency_id": "DA-EXT-001",
    "name": "Deal Terms production programme in Precedent Machine",
    "channel": "git_coordination_only"
  },
  "coordination_evidence": {},
  "delivery_claim": {},
  "package_binding": {},
  "verifier_binding": {},
  "consumer_verification": {},
  "producer_release_state": {},
  "milestone_closure": {},
  "failure_state": null,
  "notes": []
}
```

### `coordination_evidence`

This section binds the allowed coordination evidence.

```json
{
  "protocol_path": "string",
  "protocol_sha256": "hex",
  "pins_path": "string",
  "pins_sha256": "hex",
  "a_messages": [
    {
      "id": "A-0008",
      "path": "string",
      "sha256": "hex",
      "date": "2026-09-03",
      "status": "OPEN"
    }
  ]
}
```

Rules:

- `protocol_path` and `pins_path` are exact repository-relative or absolute
  paths used by the recorder.
- At least one `A-*` message must be bound.
- Every bound message must be a numbered answer in the allowed coordination
  channel.
- A delivery receipt must never cite Slack, chat text, or PM code comments as
  authority.

### `delivery_claim`

This section says what milestone is being claimed.

```json
{
  "milestone_id": "DA-R1",
  "milestone_name": "one-deal review-only wiring package",
  "claim_state": "delivered",
  "claimed_by_message_id": "A-0012",
  "claim_date": "2026-09-10",
  "package_scope": "review_only_wiring",
  "corpus_scope": "one_deal",
  "intended_consumer": "W4",
  "supersedes_receipt_id": null
}
```

Allowed `claim_state` values:

- `delivered`
- `blocked`
- `held`
- `superseded`
- `refused`

Meaning:

- `delivered`: the channel claims a package is ready for consumer verification.
- `blocked`: the producer says the milestone cannot currently complete.
- `held`: work exists but must not be consumed yet.
- `superseded`: an earlier delivery is replaced.
- `refused`: the channel explicitly rejects the milestone as invalid.

Only `delivered` can close a local `DA-*` milestone.

If the permitted records do not bind a released package and verifier, the local
milestone remains open even if an A-message announces progress.

### `package_binding`

This section binds the content-addressed package.

```json
{
  "package_path": "string",
  "package_sha256": "hex",
  "package_bytes": 12345,
  "package_schema_version": "1.2.0",
  "package_digest_field": "hex",
  "release_lineage_digest": "hex",
  "canonical_deal_count": 1,
  "canonical_document_count": 3,
  "package_class": "review_only_wiring",
  "corpus_id": "string",
  "deal_ids": ["deal-1"],
  "module_set": ["deal_terms"],
  "admitted_agreement_count": 1
}
```

Rules:

- `package_path` must point to one package artefact only.
- `package_sha256` is recomputed from current bytes by Deal Storylines.
- `package_digest_field` is the digest stored inside the package. It must match
  `package_sha256` when the package contract says the file is self-digested.
- `canonical_deal_count` must equal `deal_ids.length`.
- `corpus_scope` and `canonical_deal_count` must agree.
- The consumer may record `canonical_document_count` and
  `admitted_agreement_count` if the package exposes them. If not exposed, use
  `null`. Do not inspect PM internals to invent them.

### `verifier_binding`

This section binds the exact verifier used by the consumer.

```json
{
  "verifier_path": "string",
  "verifier_sha256": "hex",
  "verifier_entry_command": "node path/to/verifier.mjs --package <path>",
  "contract_version": "draft3-or-numbered-answer",
  "allowed_inputs_only": true
}
```

Rules:

- The verifier must be content-addressed by path and digest.
- The verifier must be the consumer verifier, not PM CI green state.
- `allowed_inputs_only` means the verifier reads only the package and the
  numbered git-channel contract inputs. If it needs DB, CI, or PM runtime
  services, the receipt must fail.

### `consumer_verification`

This section records what Deal Storylines itself observed.

```json
{
  "verification_state": "passed",
  "verified_at": "2026-09-10T16:00:00Z",
  "command": "node ...",
  "exit_code": 0,
  "stdout_sha256": "hex",
  "stderr_sha256": "hex",
  "result_summary": {
    "package_valid": true,
    "schema_supported": true,
    "digest_match": true,
    "release_lineage_valid": true,
    "corpus_identity_match": true,
    "deal_count_match": true,
    "required_fields_present": true
  }
}
```

Allowed `verification_state` values:

- `passed`
- `failed`
- `not_run`

Rules:

- A local milestone closes only when `verification_state` is `passed`.
- `stdout_sha256` and `stderr_sha256` bind the exact verifier output bytes.
- `result_summary` uses consumer checks only. It must not copy a PM claim
  without local verification.

### `producer_release_state`

This section records what the producer is claiming about the release state.

```json
{
  "state": "review_only",
  "producer_status_source": {
    "message_id": "A-0012",
    "message_date": "2026-09-10"
  },
  "public_authority_active": false,
  "internal_cutover_complete": false,
  "hold_reason": null
}
```

Allowed `state` values:

- `issue_only`
- `review_only`
- `internal_display_ready`
- `internal_cutover_ready`
- `public_authority_ready`
- `blocked`
- `held`
- `superseded`

This section is descriptive, not sufficient by itself. The closure decision
still depends on `consumer_verification`.

### `milestone_closure`

This section tells Deal Storylines what can close.

```json
{
  "local_milestone_id": "DA-R1",
  "closure_state": "closed",
  "closure_basis": [
    "delivery_claim.claim_state == delivered",
    "consumer_verification.verification_state == passed",
    "package_binding.canonical_deal_count == 1",
    "package_binding.package_class == review_only_wiring"
  ],
  "blocked_by": [],
  "superseded_by_receipt_id": null
}
```

Allowed `closure_state` values:

- `closed`
- `open`
- `blocked`
- `held`
- `superseded`

Rules:

- `closed` requires `delivery_claim.claim_state == delivered`.
- `closed` requires `consumer_verification.verification_state == passed`.
- `closed` requires the package scope, deal count, and package class to match
  the milestone contract.
- `blocked`, `held`, or `superseded` must carry a non-empty `blocked_by` list
  or `superseded_by_receipt_id`.

### `failure_state`

If the receipt cannot close a milestone, it must say why in one typed place.

```json
{
  "code": "CORPUS_COUNT_MISMATCH",
  "message": "Claimed DA-R1 but package contains 5 deals.",
  "blocking": true
}
```

Recommended failure codes:

- `MESSAGE_NOT_ALLOWED`
- `NO_PACKAGE_BOUND`
- `PACKAGE_DIGEST_MISMATCH`
- `PACKAGE_SCHEMA_UNSUPPORTED`
- `VERIFIER_NOT_BOUND`
- `VERIFIER_FAILED`
- `VERIFIER_USED_PROHIBITED_INPUT`
- `CORPUS_IDENTITY_MISMATCH`
- `CORPUS_COUNT_MISMATCH`
- `DEAL_SET_MISMATCH`
- `PACKAGE_CLASS_MISMATCH`
- `RELEASE_LINEAGE_INVALID`
- `CLAIM_HELD`
- `CLAIM_BLOCKED`
- `CLAIM_SUPERSEDED`
- `DATE_EVIDENCE_MISSING`

## Content-addressed bindings

The receipt must bind four byte sets:

1. PM coordination authority bytes.
2. Package bytes.
3. Verifier bytes.
4. Verifier output bytes.

This closes the common false-pass shape where prose says a milestone exists,
but no consumer-verifiable package or verifier is pinned.

## Date evidence

A delivery date is evidence, not narration.

The receipt must bind:

- `claim_date` from the numbered `A-*` message header;
- `verified_at` from the Deal Storylines verification run;
- optional package release time only if exposed by the package itself.

Do not infer release time from git author date, PR date, or CI date.

## Corpus and deal counts

The receipt must separate:

- corpus scope, example: `one_deal`, `five_deal`, `fifty_deal`, `public_corpus`;
- package class, example: `review_only_wiring`, `internal_display`, `public`;
- canonical deal count, exact integer;
- exact `deal_ids` when the package exposes them.

This matters because a five-deal package cannot close a one-deal milestone by
analogy, and a public package cannot be inferred from an internal review-only
package.

## How `DA-*` external milestones close

Recommended closure contract:

| Milestone | Must be true |
|---|---|
| `DA-R1` | delivered package, `package_class=review_only_wiring`, `canonical_deal_count=1`, consumer verification passed |
| `DA-R5W` | delivered package, `package_class=review_only_wiring`, `canonical_deal_count=5`, consumer verification passed |
| `DA-I5` | delivered package, `package_class=internal_display`, `canonical_deal_count=5`, consumer verification passed |
| `DA-R50` | delivered package, review-capable 50-deal package, `canonical_deal_count=50`, consumer verification passed |
| `DA-I50` | delivered package, internal-display 50-deal package, `canonical_deal_count=50`, consumer verification passed |
| public milestone | delivered package, `package_class=public`, declared public authority ready, consumer verification passed |

If the PM channel says hold or blocked, the local milestone stays open or
blocked even if some bytes exist.

## How H9 closes

H9 closes when Deal Storylines has:

1. a defined receipt schema;
2. one validator rule that checks the receipt;
3. W4 and external-dependency references that require the receipt for
   milestone closure;
4. at least one concrete receipt instance for the first usable external
   milestone, expected `DA-R1`.

## Later validator changes

Add one new validator family for external delivery receipts.

Recommended rules:

1. Every closed external milestone in `external_dependencies` must reference at
   least one receipt instance.
2. The receipt file must parse and match
   `DEAL_TERMS_EXTERNAL_DELIVERY_RECEIPT/V1`.
3. `coordination_evidence` may bind only `PROTOCOL.md`, `PINS.md`, and
   numbered `A-*` messages in the approved coordination path.
4. `package_sha256` must equal the current bytes at `package_path`.
5. `verifier_sha256` must equal the current bytes at `verifier_path`.
6. `consumer_verification.verification_state == passed` requires `exit_code=0`.
7. `closure_state == closed` requires:
   - `claim_state == delivered`
   - `verification_state == passed`
   - matching milestone scope, package class, and deal count
8. `claim_state in {blocked, held, superseded, refused}` cannot close a local
   milestone.
9. `deal_ids` must be unique when present.
10. `claim_date` and `verified_at` must both exist for `closed`.

## Later W4 brief changes

Recommended minimal brief edits later:

### `W4.json`

Add to interfaces or pinned inputs:

- W4 readiness may close an external dependency only from a Deal Storylines
  external delivery receipt bound to a verified content-addressed package.

### `W4-1.json`

Add acceptance or interface language:

- the verifier must accept a receipt-bound package and emit a machine-readable
  result summary that the receipt can record;
- W4-1 does not trust prose delivery claims without a bound receipt.

### `W4-4.json`

Add readiness rule:

- external readiness for Deal Terms is `ready` only when the required `DA-*`
  milestone has a closed external delivery receipt;
- blocked, held, superseded, failed-verification, corpus-mismatch, or
  deal-count-mismatch receipts produce typed blocked states.

### `W4-6.json`

Add boundary proof:

- a hostile test must fail if a receipt tries to close a milestone from PM
  internals, CI output, DB state, or an unbound package path.

## Later external-dependency record changes

The `DA-EXT-001` record should later gain:

- one field naming the receipt schema path;
- one field naming the receipt directory;
- one map from milestone ID to receipt files;
- one rule that only a closed receipt can satisfy `required_milestones`.

## Minimal example instance

```json
{
  "schema_version": 1,
  "receipt_type": "DEAL_TERMS_EXTERNAL_DELIVERY_RECEIPT/V1",
  "receipt_id": "<sha256 of canonical receipt payload>",
  "recorded_at": "2026-09-04T18:00:00Z",
  "recorded_by": "deal-storylines",
  "external_programme": {
    "dependency_id": "DA-EXT-001",
    "name": "Deal Terms production programme in Precedent Machine",
    "channel": "git_coordination_only"
  },
  "coordination_evidence": {
    "protocol_path": ".../PROTOCOL.md",
    "protocol_sha256": "<hex>",
    "pins_path": ".../PINS.md",
    "pins_sha256": "<hex>",
    "a_messages": [
      {
        "id": "A-0012",
        "path": ".../A-0012-da-r1-delivery.md",
        "sha256": "<hex>",
        "date": "2026-09-10",
        "status": "OPEN"
      }
    ]
  },
  "delivery_claim": {
    "milestone_id": "DA-R1",
    "milestone_name": "one-deal review-only wiring package",
    "claim_state": "delivered",
    "claimed_by_message_id": "A-0012",
    "claim_date": "2026-09-10",
    "package_scope": "review_only_wiring",
    "corpus_scope": "one_deal",
    "intended_consumer": "W4",
    "supersedes_receipt_id": null
  },
  "package_binding": {
    "package_path": "releases/deal-terms/da-r1.json",
    "package_sha256": "<hex>",
    "package_bytes": 12345,
    "package_schema_version": "1.2.0",
    "package_digest_field": "<hex>",
    "release_lineage_digest": "<hex>",
    "canonical_deal_count": 1,
    "canonical_document_count": 3,
    "package_class": "review_only_wiring",
    "corpus_id": "proof-v1",
    "deal_ids": ["metsera-pfizer-1"],
    "module_set": ["deal_terms"],
    "admitted_agreement_count": 1
  },
  "verifier_binding": {
    "verifier_path": "scripts/verify-deal-terms-package.mjs",
    "verifier_sha256": "<hex>",
    "verifier_entry_command": "node scripts/verify-deal-terms-package.mjs --package releases/deal-terms/da-r1.json",
    "contract_version": "A-0007-draft3",
    "allowed_inputs_only": true
  },
  "consumer_verification": {
    "verification_state": "passed",
    "verified_at": "2026-09-10T18:20:00Z",
    "command": "node scripts/verify-deal-terms-package.mjs --package releases/deal-terms/da-r1.json",
    "exit_code": 0,
    "stdout_sha256": "<hex>",
    "stderr_sha256": "<hex>",
    "result_summary": {
      "package_valid": true,
      "schema_supported": true,
      "digest_match": true,
      "release_lineage_valid": true,
      "corpus_identity_match": true,
      "deal_count_match": true,
      "required_fields_present": true
    }
  },
  "producer_release_state": {
    "state": "review_only",
    "producer_status_source": {
      "message_id": "A-0012",
      "message_date": "2026-09-10"
    },
    "public_authority_active": false,
    "internal_cutover_complete": false,
    "hold_reason": null
  },
  "milestone_closure": {
    "local_milestone_id": "DA-R1",
    "closure_state": "closed",
    "closure_basis": [
      "delivery claim delivered",
      "consumer verification passed",
      "one-deal count matched",
      "review-only wiring package matched"
    ],
    "blocked_by": [],
    "superseded_by_receipt_id": null
  },
  "failure_state": null,
  "notes": []
}
```

## Risks and limits

1. The current PM messages we read, `A-0004`, `A-0007`, and `A-0008`, do not
   themselves
   deliver a package. They prove the need for a receipt, not a closable
   milestone.
2. The PM coordination protocol shown here is the current
   `deal-terms` coordination path. If Deal Terms production uses a different
   coordination path later, the validator must pin that path explicitly, not
   assume all PM handoff trees are equivalent.
3. A receipt can prove delivery and consumer verification. It cannot prove that
   the producer has public authority unless the numbered message says so.
4. If the package does not expose exact deal IDs or counts, the milestone
   should remain blocked. Deal Storylines should not infer them from unrelated
   PM files.

## Bottom line

The smallest truthful repair is one receipt per external milestone, recorded in
Deal Storylines, with exact bindings to:

- allowed PM coordination messages,
- one content-addressed package,
- one content-addressed verifier,
- one local consumer verification result.

That is enough to close `DA-*` milestones mechanically, while preserving the
package-only boundary and avoiding any dependence on PM internals.
