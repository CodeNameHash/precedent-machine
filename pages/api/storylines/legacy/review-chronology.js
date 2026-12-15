import { withLegacyReviewer } from '../../../../storylines/lib/server/legacy-review-route';
import { sessionReviewer } from '../../../../lib/auth/session-reviewer';

// WP10 API: POST a draft chronology + deal facts, get the six-section
// review back. Free-text drafts go through the LLM backend when one is
// available; structured drafts are fully deterministic. GO-LIVE NOTE: on
// live matter data this endpoint is gated by ENTERPRISE-CLAUDE.md §12 —
// until those gates pass it must only see public or synthetic drafts.

const { connectPg, hasDbCredentials } = require('../../../../storylines/lib/pg');
const { loadEnvLocal } = require('../../../../storylines/lib/env');
const { loadReviewInputs } = require('../../../../storylines/lib/review/load');
const { reviewChronology, renderMarkdown } = require('../../../../storylines/lib/review/review');
const { parseStructured } = require('../../../../storylines/lib/review/parse');
const { createLlmBackend } = require('../../../../storylines/lib/extract/llm');

export const config = { api: { bodyParser: { sizeLimit: '2mb' } } };

async function handler(req, res, reviewer) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ error: 'POST only' });
  }
  loadEnvLocal();
  if (!hasDbCredentials()) {
    return res.status(503).json({ error: 'database credentials not configured' });
  }

  const { draft, dealFacts = {}, posture = 'internal', useLlm = true } = req.body || {};
  if (!draft || (typeof draft !== 'string' && !Array.isArray(draft))) {
    return res.status(400).json({ error: 'draft (text or structured array) is required' });
  }

  let client;
  try {
    client = await connectPg();
    const { corpusCtxs, corpusFires, rules } = await loadReviewInputs(client);
    // Only spin up a backend when the draft actually needs LLM parsing.
    const backend = useLlm && !parseStructured(draft) ? createLlmBackend() : null;
    const review = await reviewChronology({ draft, dealFacts, posture, corpusCtxs, rules, corpusFires, backend });
    return res.status(200).json({ review, markdown: renderMarkdown(review) });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  } finally {
    if (client) await client.end().catch(() => {});
  }
}

export default withLegacyReviewer(handler, { authenticate: sessionReviewer, publicResearchOnly: true });
