import { withLegacyReviewer } from '../../../../storylines/lib/server/legacy-review-route';
import { sessionReviewer } from '../../../../lib/auth/session-reviewer';

// WP7 history view data: current vs superseded event rows for a deal
// (docs/spec/wp/WP7-feedback.md §Re-extraction contract, step 5). Superseded
// rows carry superseded_at / superseded_by_id / superseded_reason so the UI
// can render the chain next to the current row.

import { getLocalClient } from '../../../../storylines/lib/db';

async function handler(req, res, reviewer) {
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).json({ error: 'method not allowed' });
  }
  const dealId = req.query.dealId;
  if (!dealId) return res.status(400).json({ error: 'dealId required' });

  const c = getLocalClient();
  const { data, error } = await c
    .from('events')
    .select(
      'id, event_type, date_start, date_end, verbatim_span, char_start, char_end, filing_version_id, ' +
        'hallucination_check_passed, _extractor_version, superseded_by_id, superseded_at, superseded_reason, created_at'
    )
    .eq('deal_id', dealId)
    .not('superseded_at', 'is', null)
    .order('superseded_at', { ascending: false })
    .limit(2000);
  if (error) return res.status(500).json({ error: error.message });
  return res.status(200).json({ superseded: data || [] });
}

export default withLegacyReviewer(handler, { authenticate: sessionReviewer });
