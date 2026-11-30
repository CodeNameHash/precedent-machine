const { seedAccessStatus } = require('../../../lib/research/seed-access');
const { search } = require('../../../lib/research/seed-store');

const { seedDatabaseConfigured, resolveSeedDatabase } = require('../../../lib/research/seed-database');

async function handler(req, res) {
  res.setHeader('Cache-Control', 'private, no-store');
  const access = await seedAccessStatus(req);
  if (access !== 200) return res.status(access).json({ error: 'Access denied.' });
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).json({ error: 'Use GET.' });
  }
  if (req.query?.view === 'availability') return res.status(200).json({ available: seedDatabaseConfigured() });
  if (!seedDatabaseConfigured()) return res.status(404).json({ error: 'Seed research is unavailable.' });
  const entries = Object.entries(req.query || {});
  if (entries.some(([, value]) => typeof value !== 'string' || value.length > 1000)) {
    return res.status(400).json({ error: 'Invalid filter.' });
  }
  try {
    const filename = await resolveSeedDatabase();
    if (req.query.view === 'legacy-v1') {
      const { searchLegacyPrecedent } = require('../../../lib/research/legacy-v1-precedent');
      const page = searchLegacyPrecedent(filename, req.query);
      return page ? res.status(200).json(page) : res.status(404).json({error:'Historical analysis unavailable.'});
    }
    const result = search(filename, req.query || {});
    if (req.query?.deal && !result.deal && req.query?.view !== 'deals') {
      return res.status(404).json({ error: 'Deal not found.' });
    }
    if (result.deal) {
      if (req.query.view === 'detail') {
        const { storyForLinks, hasStoryForLinks } = require('../../../lib/research/registered-story');
        result.deal.story = req.query.brief === '1' ? hasStoryForLinks(result.deal.links) : storyForLinks(result.deal.links);
      }
      result.deal.links = result.deal.links.filter(link => !link.url?.startsWith('/storylines/'));
    }
    return res.status(200).json(result);
  } catch {
    return res.status(503).json({ error: 'The research database could not be read.' });
  }
}

export default handler;
