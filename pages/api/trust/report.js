// WP-V5-018c-front-door/019 — /api/trust/report (II.8's named endpoint).
// Thin wire-up: lib/trust/report.js is a pure function (import only, never
// modified here) over the server-side read-only REST client. GET only —
// this whole packet writes nothing to the DB.

import { getServerClient } from '../../../lib/server/data-layer';
import { buildTrustReport } from '../../../lib/trust/report';

export default async function handler(req, res) {
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).json({ error: 'method_not_allowed' });
  }
  const dealId = typeof req.query.deal_id === 'string' ? req.query.deal_id : null;
  try {
    const client = getServerClient();
    const report = await buildTrustReport(client, { deal_id: dealId });
    res.setHeader('Cache-Control', 'no-store');
    return res.status(200).json(report);
  } catch (err) {
    return res.status(500).json({ error: 'trust_report_failed', message: err.message || String(err) });
  }
}
