import { seedAccessStatus } from '../../../lib/research/seed-access';
import { resolveSeedDatabase } from '../../../lib/research/seed-database';
import { publishedAgreement } from '../../../lib/research/published-agreement';

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'private, no-store');
  const access = await seedAccessStatus(req);
  if (access !== 200) return res.status(access).json({error:'Access denied'});
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).end();
  }
  const query = req.query;
  if (Object.values(query).some(value => typeof value !== 'string' || value.length > 250)
      || (query.page !== undefined && !/^[1-9]\d{0,4}$/.test(query.page))) {
    return res.status(400).json({error:'Invalid publication selection'});
  }
  let result;
  try {
    result = publishedAgreement(await resolveSeedDatabase(), query);
  } catch {
    return res.status(503).json({error:'Published agreement temporarily unavailable'});
  }
  if (!result) return res.status(404).json({error:'Published agreement unavailable'});
  return res.json(result);
}
