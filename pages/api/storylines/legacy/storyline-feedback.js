import { withLegacyReviewer } from '../../../../storylines/lib/server/legacy-review-route';
import { sessionReviewer } from '../../../../lib/auth/session-reviewer';

// WP7 storyline feedback capture: partner verdict on a fired storyline.
// POST { storyline_id, verdict: correct|wrong|partial|boring, feedback_note? }; the author is the session
// GET  ?dealId= — feedback rows for a deal's storylines.

import { getLocalClient } from '../../../../storylines/lib/db';

const VERDICTS = ['correct', 'wrong', 'partial', 'boring'];

async function handler(req, res, reviewer) {
  const c = getLocalClient();

  if (req.method === 'POST') {
    const { storyline_id, verdict, feedback_note } = req.body || {};
    if (!storyline_id) return res.status(400).json({ error: 'storyline_id required' });
    if (!VERDICTS.includes(verdict)) {
      return res.status(400).json({ error: `verdict must be one of ${VERDICTS.join(', ')}` });
    }
    const { data, error } = await c
      .from('storyline_feedback')
      .insert({ storyline_id, verdict, feedback_note: feedback_note || null, submitted_by: reviewer.reviewer_id })
      .select('id')
      .single();
    if (error) return res.status(500).json({ error: error.message });
    return res.status(200).json({ feedback_id: data.id });
  }

  if (req.method === 'GET') {
    const dealId = req.query.dealId;
    if (!dealId) return res.status(400).json({ error: 'dealId required' });
    const { data: storylines, error: sErr } = await c.from('storylines').select('id').eq('deal_id', dealId);
    if (sErr) return res.status(500).json({ error: sErr.message });
    const ids = (storylines || []).map((s) => s.id);
    if (!ids.length) return res.status(200).json({ feedback: [] });
    const { data, error } = await c
      .from('storyline_feedback')
      .select('*')
      .in('storyline_id', ids)
      .order('created_at', { ascending: false });
    if (error) return res.status(500).json({ error: error.message });
    return res.status(200).json({ feedback: data || [] });
  }

  res.setHeader('Allow', 'GET, POST');
  return res.status(405).json({ error: 'method not allowed' });
}

export default withLegacyReviewer(handler, { authenticate: sessionReviewer });
