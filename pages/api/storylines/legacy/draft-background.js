import { withLegacyReviewer } from '../../../../storylines/lib/server/legacy-review-route';
import { sessionReviewer } from '../../../../lib/auth/session-reviewer';

// WP9 API: chronology + deal facts in -> 4-zone document out.
// GO-LIVE NOTE: this route is a build/test surface for public or synthetic
// chronologies only. Live-matter use is gated by ENTERPRISE-CLAUDE.md §12
// (VPC LLM allowlist, privilege committee sign-off) — not yet green.

export const config = { api: { bodyParser: { sizeLimit: '1mb' } }, maxDuration: 300 };

async function handler(req, res, reviewer) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'POST only' });
  const { chronology, dealFacts, styleHints } = req.body || {};
  if (!chronology || typeof chronology !== 'string' || !chronology.trim()) {
    return res.status(400).json({ error: 'chronology (string) is required' });
  }
  try {
    const { draftBackground } = require('../../../../storylines/lib/draft/pipeline');
    const result = await draftBackground({
      chronologyText: chronology,
      dealFacts: dealFacts && typeof dealFacts === 'object' ? dealFacts : {},
      styleHints: typeof styleHints === 'string' && styleHints.trim() ? styleHints.trim() : null,
    });
    return res.status(200).json({
      markdown: result.markdown,
      zones: result.zones,
      stats: result.stats,
      meta: result.meta,
      outputPrivilegeHits: result.outputPrivilegeHits,
    });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
}

export default withLegacyReviewer(handler, { authenticate: sessionReviewer, publicResearchOnly: true });
