import { withLegacyReviewer } from '../../../../storylines/lib/server/legacy-review-route';
import { sessionReviewer } from '../../../../lib/auth/session-reviewer';

// WP9 docx export: takes the already-assembled markdown document (no LLM
// call, no regeneration) and returns a minimal valid .docx. Watermark is in
// the document text itself (ENTERPRISE-CLAUDE.md §8).

export const config = { api: { bodyParser: { sizeLimit: '2mb' } } };

async function handler(req, res, reviewer) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'POST only' });
  const { markdown, filename } = req.body || {};
  if (!markdown || typeof markdown !== 'string') return res.status(400).json({ error: 'markdown (string) is required' });
  try {
    const { markdownToDocx } = require('../../../../storylines/lib/draft/docx');
    const buf = markdownToDocx(markdown);
    const safeName = String(filename || 'background-draft').replace(/[^a-zA-Z0-9._-]/g, '_');
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
    res.setHeader('Content-Disposition', `attachment; filename="${safeName}.docx"`);
    return res.status(200).send(buf);
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
}

export default withLegacyReviewer(handler, { authenticate: sessionReviewer });
