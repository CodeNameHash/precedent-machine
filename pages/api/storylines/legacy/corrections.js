import { withLegacyReviewer } from '../../../../storylines/lib/server/legacy-review-route';
import { sessionReviewer } from '../../../../lib/auth/session-reviewer';

// WP7 corrections capture (docs/spec/wp/WP7-feedback.md §Correction surfaces).
// POST: capture + apply one correction atomically (lib/feedback/corrections.js
//       owns the supersede/flag semantics — events are never mutated in place).
// GET:  ?dealId= — corrections audit trail for a deal.

import { connectPg } from '../../../../storylines/lib/pg';
import { captureAndApplyCorrection, CorrectionError } from '../../../../storylines/lib/feedback/corrections';

async function handler(req, res, reviewer) {
  if (req.method === 'POST') {
    let client;
    try {
      client = await connectPg();
      const result = await captureAndApplyCorrection(client, { ...(req.body || {}), corrected_by: reviewer.reviewer_id });
      return res.status(200).json(result);
    } catch (err) {
      const status = err instanceof CorrectionError ? err.status : 500;
      return res.status(status).json({ error: err.message });
    } finally {
      if (client) await client.end();
    }
  }

  if (req.method === 'GET') {
    const dealId = req.query.dealId;
    if (!dealId) return res.status(400).json({ error: 'dealId required' });
    let client;
    try {
      client = await connectPg();
      const { rows } = await client.query(
        `select c.id, c.event_id, c.correction_type, c.correction_payload, c.corrected_by,
                c.correction_note, c.filing_version_id, c.applied_event_id, c.applied_at, c.created_at
         from event_corrections c
         left join events e on e.id = c.event_id
         left join filing_versions fv on fv.id = c.filing_version_id
         left join filings f on f.id = fv.filing_id
         where e.deal_id = $1 or f.deal_id = $1
         order by c.created_at desc`,
        [dealId]
      );
      return res.status(200).json({ corrections: rows });
    } catch (err) {
      return res.status(500).json({ error: err.message });
    } finally {
      if (client) await client.end();
    }
  }

  res.setHeader('Allow', 'GET, POST');
  return res.status(405).json({ error: 'method not allowed' });
}

export default withLegacyReviewer(handler, { authenticate: sessionReviewer });
