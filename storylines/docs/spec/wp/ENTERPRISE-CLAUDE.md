# ENTERPRISE-CLAUDE — Local Deployment for Privilege Preservation

**Purpose.** WP8 (drafting canon), WP9 (background drafter), and WP10 (chronology reviewer) all take **live matter data** as input — attorney chronologies, draft Background sections, phrasing questions tied to a specific deal. That data is privileged work product. This document specifies how those three features (and, where the firm wants, the rest of Deal Storylines) run inside the firm's control boundary so no privileged content leaves the firm's tenant.

Nothing in this document is legal advice. It is an engineering spec for the deployment posture that outside privilege counsel should sign off on before go-live.

---

## 1. Threat model (what we are protecting against)

| # | Risk | Mitigation |
|---|---|---|
| R1 | Privileged chronology or draft exfiltrated to a public LLM endpoint | Model endpoint whitelist; egress firewall; no default outbound |
| R2 | Vendor training on prompts | Contractual: Claude for Enterprise / Bedrock zero-retention flag; technical: audit of request headers |
| R3 | Third-party embedding API sees chunk text | Embeddings computed locally (sentence-transformers) unless enterprise endpoint offers a zero-retention embedding model |
| R4 | Log/telemetry vendor sees prompts | Logs redacted at source; only hashes + token counts leave the box |
| R5 | Shared multi-tenant vector store leaks across matters | Per-matter namespace; row-level security by matter_id |
| R6 | Draft leaves the firm without work-product marking | Mandatory watermark on every generated artifact; blocking gate on export |
| R7 | Accidental use of public Claude by a user | Client library refuses to run if `ANTHROPIC_BASE_URL` is not in the allowlist |

---

## 2. Deployment options (pick one)

The three features run against a single abstraction — `LLMClient` — that must point at an endpoint the firm controls. Three supported topologies:

### Option A — Claude for Enterprise (Anthropic-hosted, zero-retention)
- Anthropic Enterprise plan with Zero Data Retention (ZDR) enabled by contract.
- Endpoint: `https://api.anthropic.com` but with an enterprise workspace key that has ZDR headers enforced.
- Pros: no infra to run; latest models.
- Cons: still crosses the firm's boundary; requires privilege committee sign-off on ZDR terms.

### Option B — Claude on AWS Bedrock (in firm's AWS account)
- Bedrock model access enabled in a firm-owned AWS account, in a VPC with **no internet gateway** for the app subnet.
- Endpoint: Bedrock runtime VPC interface endpoint (PrivateLink) — traffic never touches the public internet.
- Pros: firm controls IAM, logging, KMS keys; Bedrock does not train on inputs.
- Cons: fewer model options than Anthropic direct.
- **This is the recommended default.**

### Option C — Fully self-hosted open model (fallback)
- If privilege committee refuses Options A/B: run a local model (e.g. Llama 3 70B, Qwen 2.5 72B) on firm hardware or a firm-owned GPU box.
- Endpoint: local vLLM/TGI server, Anthropic-compatible via LiteLLM shim.
- Pros: no third party sees anything.
- Cons: materially worse quality for legal drafting; larger ops burden.

---

## 3. Network posture (non-negotiable)

The service subnet running WP8/9/10 has:

- **Egress default DENY.** Explicit allowlist:
  - Model endpoint (one of the three above)
  - Firm's Supabase/Postgres (private VPC or IP-allowlisted)
  - Firm's S3/object storage (VPC endpoint)
  - Firm's SSO/IdP
- **No** general internet, **no** package registry, **no** telemetry vendor, **no** analytics.
- EDGAR ingestion (WP2) runs in a **separate** subnet with internet egress restricted to `www.sec.gov` — that subnet writes to storage but is not on the same box as WP8/9/10 (which handle live matter data).
- Package installs happen only during image build in CI, never at runtime.

Firewall test on every deploy: attempt to POST to `api.openai.com`, `api.anthropic.com` (if not the chosen endpoint), `huggingface.co`, `s3.amazonaws.com` (public), `webhook.site` → must all fail.

---

## 4. `LLMClient` contract

Every LLM call in WP3, WP5, WP8, WP9, WP10 goes through `packages/llm/client.ts`:

```ts
export interface LLMClient {
  chat(messages: Message[], opts: ChatOptions): Promise<ChatResult>;
  embed?(texts: string[]): Promise<number[][]>; // optional
}

export function loadClient(): LLMClient {
  const base = process.env.LLM_BASE_URL;
  if (!ALLOWED_BASES.has(base)) {
    throw new Error(`LLM_BASE_URL ${base} not in enterprise allowlist`);
  }
  // ...
}
```

- `ALLOWED_BASES` is a compile-time constant in the enterprise build — cannot be overridden at runtime.
- Startup check: refuses to boot if `LLM_BASE_URL` unset or not in the list.
- All calls carry a `matter_id` header for audit correlation.

---

## 5. Embeddings

WP8 (drafting canon) needs embeddings to retrieve phrasing exemplars. Two paths:

- **Preferred:** enterprise endpoint offers embeddings under the same ZDR terms → use it.
- **Fallback:** run `sentence-transformers/all-mpnet-base-v2` (or a legal-tuned variant if privilege committee approves the weights source) inside the same VPC. CPU is fine for corpus sizes ≤ 100k chunks; GPU only if latency matters.

Embeddings for the **precedent corpus** (PM + Storylines public data) are computed once at ingest and stored in the firm's pgvector. Embeddings for **live matter input** (WP9 chronology, WP10 draft) are computed at request time and **never persisted** — they live in memory for the length of the request and are dropped.

---

## 6. Storage

| Data | Location | Encryption | Retention |
|---|---|---|---|
| PM proxy corpus + extracted spans | Firm Supabase / Postgres | At-rest (KMS-managed) | Indefinite |
| Storyline events + rules | Same | Same | Indefinite |
| Corpus embeddings (public data) | pgvector in same DB | Same | Indefinite |
| **Live matter chronology (WP9/10 input)** | Ephemeral — request memory only | N/A | Dropped at request end unless user clicks "Save as matter artifact" |
| **Saved matter artifacts** (WP9 output, WP10 review) | Per-matter S3 bucket, per-matter KMS key | At-rest + in-transit | Per firm records policy |
| Audit logs | Append-only bucket, firm SIEM | Same | 7 years |

Row-level security: every query filters by `matter_id`; users only see matters they are provisioned on via IdP.

---

## 7. Privilege scanner (local-only)

Before any output leaves WP9 or WP10, and before any input to WP8 is embedded against the corpus, it passes through a **local** privilege scanner that flags:

- Named individuals not already in the public deal record (Party A/B/C letters are fine)
- Board deliberation quotes
- Attorney advice quotations ("Sullivan & Cromwell advised that…" beyond what's already public)
- Financial terms not yet public
- Explicit privilege markers ("privileged", "attorney work product", "for counsel only")

Implementation: rules + a small local classifier (no LLM call, no outbound). Located in `packages/privilege-scan/`. Every match is surfaced to the user before the request proceeds; user must explicitly acknowledge or redact.

The scanner is **advisory** — it does not itself send anything anywhere. It runs pre-flight to warn the user what they are about to send to the (whitelisted, ZDR) model endpoint.

---

## 8. Watermarking

Every artifact generated by WP9 or WP10 carries, non-optionally:

- Header: `DRAFT — ATTORNEY WORK PRODUCT — PRIVILEGED & CONFIDENTIAL`
- Footer: `Generated by Deal Storylines · matter={matter_id} · user={user} · {timestamp UTC}`
- PDF/DOCX exports: same header/footer + `matter_id` embedded in document metadata + a light-grey diagonal watermark.
- Machine-readable: front-matter block with `provenance: "ai-drafted"` so downstream tooling can detect it.

Export gate: the UI's "Download" button is disabled unless watermark rendering succeeded. There is no un-watermarked export path.

---

## 9. Audit logging

Every LLM call logs:

- Timestamp, user_id (from IdP), matter_id, feature (WP8/9/10), endpoint, model name, token counts (in/out), latency
- **Hash** of prompt and response (SHA-256), not the content
- Retrieval hits: which corpus chunk_ids were returned (safe — public data)
- Privilege scanner findings (count only, not content)

Logs go to firm SIEM. Full-content review is available only via a break-glass process (dual approval, logged) for incident response.

---

## 10. Packaging WP8/9/10 for enterprise Claude

Each feature ships as a skill file the enterprise Claude runtime loads. Layout:

```
enterprise-bundle/
  skills/
    drafting-canon/
      SKILL.md                # instructions Claude follows
      prompts/
        retrieve.md
        answer.md
      config.yaml             # corpus paths, allowlist
    background-drafter/
      SKILL.md
      prompts/
        draft.md
        gap-report.md
      config.yaml
    chronology-reviewer/
      SKILL.md
      prompts/
        coverage.md
        privilege.md
      config.yaml
  privilege-scan/             # local classifier, no outbound
  llm-client/                 # allowlist-enforced client
  fixtures/                   # public test data (from APPENDIX)
  README-INSTALL.md
```

The enterprise runtime:

1. Boots with `LLM_BASE_URL` pointing at the firm's endpoint.
2. Loads `skills/*/SKILL.md` at startup.
3. Refuses to load any skill whose `config.yaml` references a non-allowlisted URL.
4. Presents the three tools to attorneys as first-class UI: "Ask the Canon", "Draft Background from Chronology", "Review My Chronology".

---

## 11. What still crosses the boundary (be honest)

Under Option B (recommended):
- Prompt content and response content pass Amazon Bedrock inside the firm's AWS account. AWS sees encrypted-in-transit traffic; Bedrock does not train on it (per AWS contract). Whether that satisfies work-product doctrine is a firm-by-firm privilege call — **document it**.

Under Option C:
- Nothing crosses to a third party.

Under Option A:
- Prompt/response content reaches Anthropic under ZDR. Same firm-by-firm call.

**Recommendation:** for the most privilege-sensitive matters (WP9 draft on live deal, WP10 review of live chronology), run Option B or C. Option A is acceptable for WP8 where the input is typically a phrasing question, not a full chronology.

---

## 12. Rollout gates

Do not go live until all of these pass:

- [ ] Egress firewall test suite green (see §3)
- [ ] `LLMClient` startup allowlist check green in staging + prod
- [ ] Privilege scanner unit tests: 100% on fixture set from APPENDIX plus firm-provided samples
- [ ] Watermark gate: manual QA on PDF + DOCX + copy-to-clipboard
- [ ] Audit log flowing into firm SIEM, verified in prod
- [ ] Per-matter RLS verified with two-user cross-tenant test
- [ ] Privilege committee written sign-off on chosen deployment option
- [ ] Attorney training doc + acceptable-use policy published

---

## 13. Open items for firm's infrastructure team

- Which of Options A/B/C is approved? (default recommendation: B)
- Which AWS account / VPC / region hosts the service subnet?
- Which KMS keys?
- Which SIEM (Splunk / Datadog on-prem / Elastic) receives audit logs?
- Which IdP (Okta / Entra / etc.) gates access?
- Is the fallback embedding model (sentence-transformers) approved for internal use? If not, does the enterprise endpoint expose embeddings?
- Records retention policy for saved matter artifacts?
