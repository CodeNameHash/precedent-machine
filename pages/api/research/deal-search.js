import { seedAccessStatus } from '../../../lib/research/seed-access';
import { resolveSeedDatabase } from '../../../lib/research/seed-database';
import { nativeAgreementWorkspace } from '../../../lib/research/native-agreement-workspace';
import { fold, searchSources } from '../../../lib/research/deal-record-search';
import { searchDealRecord } from '../../../lib/research/deal-record-search-server';

export default async function handler(req,res) {
  res.setHeader('Cache-Control','private, no-store');
  const access = await seedAccessStatus(req);
  if (access !== 200) return res.status(access).end();
  if (req.method !== 'GET') { res.setHeader('Allow','GET'); return res.status(405).end(); }
  const {deal,q} = req.query;
  if (typeof deal !== 'string' || typeof q !== 'string' || q.length > 160 || fold(q).length < 2) return res.status(400).end();
  if (!Object.values(searchSources(deal)).some(Boolean)) return res.status(404).end();
  try {
    const hit = await searchDealRecord(await resolveSeedDatabase(),deal,fold(q),nativeAgreementWorkspace);
    return hit ? res.json(hit) : res.status(404).end();
  } catch { return res.status(503).json({error:'Deal sources unavailable'}); }
}
