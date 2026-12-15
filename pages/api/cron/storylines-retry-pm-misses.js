// Hourly retry of process-side deals that could not be resolved to an
// agreement-side deal_id when they were ingested (pm_resolution_misses).
//
// It lives under /api/cron/ because that prefix is what the session gate
// (lib/auth/gate.js SELF_GATED_PREFIXES) lets through without a cookie, so
// this handler is its own and only gate: it refuses unless CRON_SECRET is set
// AND presented, the same fail-closed rule as ./edgar-watch.js. The gate is
// asserted before anything else runs. (As a standalone route it skipped the
// check whenever the secret was unset.)
import { authorised } from './edgar-watch';
import { getPmClient } from '../../../storylines/lib/pm';
import { getLocalClient } from '../../../storylines/lib/db';
import { createResolver } from '../../../storylines/lib/resolve-deal';

export default async function handler(req, res) {
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).json({ error: 'method not allowed' });
  }
  if (!authorised(req)) {
    return res.status(401).json({ error: 'Unauthorised' });
  }
  // Vercel Cron calls with GET. Nothing else has a reason to start a retry.
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).json({ error: 'GET only' });
  }
  try {
    const resolver = createResolver({ pmClient: getPmClient(), localClient: getLocalClient() });
    const results = await resolver.retryMisses();
    return res.status(200).json(results);
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
}
