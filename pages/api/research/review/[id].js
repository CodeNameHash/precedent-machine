import { nativeAgreementWorkspace } from '../../../../lib/research/native-agreement-workspace';
import { nativePublishedAgreement } from '../../../../lib/research/published-agreement';
import { resolveSeedDatabase } from '../../../../lib/research/seed-database';
import { gzipSync } from 'node:zlib';
import { seedAccessStatus } from '../../../../lib/research/seed-access';
import { loadNativeV1 } from '../../../../lib/research/native-v1-data';
import { hasNativeReview } from '../../../../lib/research/native-review-route';

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'private, no-store');
  const access = await seedAccessStatus(req);
  if (access !== 200) return res.status(access).json({ error: 'Access denied' });
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).end();
  }
  const { id, part } = req.query;
  if (part === 'workspace' && (id === 'd13' || hasNativeReview(id))) {
    const agreement = id === 'd13' ? nativePublishedAgreement(await resolveSeedDatabase()) : nativeAgreementWorkspace(id);
    if (!agreement) return res.status(404).end();
    // Base64-wrapped gzip keeps this owner response below the host body limit on every client.
    return res.json({packed: gzipSync(JSON.stringify(agreement)).toString('base64')});
  }
  if (!hasNativeReview(id)) return res.status(404).end();
  if (!['deal', 'cards', 'source'].includes(part)) return res.status(400).end();
  const data = await loadNativeV1(id);
  if (!data) return res.status(404).end();
  const key = { deal: 'deal', cards: 'reviewDeal', source: 'agreement_source' }[part];
  const payload = { [key]: data[key] };
  if (/\bgzip\b/.test(req.headers['accept-encoding'] || '')) {
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Content-Encoding', 'gzip');
    res.setHeader('Vary', 'Accept-Encoding');
    return res.send(gzipSync(JSON.stringify(payload)));
  }
  return res.json(payload);
}
