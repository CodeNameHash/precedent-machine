import { withLegacyReviewer } from '../../../../storylines/lib/server/legacy-review-route';
import { sessionReviewer } from '../../../../lib/auth/session-reviewer';

// WP10 API: render a review markdown document as .docx (watermarked,
// ENTERPRISE-CLAUDE §8). Deterministic transform of the markdown the
// client already holds — no recompute, no DB.

const { reviewMarkdownToDocx } = require('../../../../storylines/lib/review/docx');
const { WATERMARK } = require('../../../../storylines/lib/review/review');

export const config = { api: { bodyParser: { sizeLimit: '2mb' } } };

function handler(req, res, reviewer) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ error: 'POST only' });
  }
  const { markdown } = req.body || {};
  if (typeof markdown !== 'string' || !markdown.trim()) {
    return res.status(400).json({ error: 'markdown is required' });
  }
  const buf = reviewMarkdownToDocx(markdown, WATERMARK);
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
  res.setHeader('Content-Disposition', 'attachment; filename="chronology-review.docx"');
  return res.status(200).send(buf);
}

export default withLegacyReviewer(handler, { authenticate: sessionReviewer });
