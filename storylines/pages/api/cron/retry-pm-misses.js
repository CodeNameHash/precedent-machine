import { getPmClient } from '../../../lib/pm';
import { getLocalClient } from '../../../lib/db';
import { createResolver } from '../../../lib/resolve-deal';

export default async function handler(req, res) {
  if (process.env.CRON_SECRET && req.headers.authorization !== `Bearer ${process.env.CRON_SECRET}`) {
    return res.status(401).json({ error: 'unauthorized' });
  }
  try {
    const resolver = createResolver({ pmClient: getPmClient(), localClient: getLocalClient() });
    const results = await resolver.retryMisses();
    return res.status(200).json(results);
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
}
