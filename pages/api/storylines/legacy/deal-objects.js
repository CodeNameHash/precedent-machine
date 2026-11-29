// Serves the exported deal objects (Halcyon shape — see
// merger-trace-flow/src/data/dealData.js) to the Precedent IQ app.
//   GET /api/deal-objects           -> {generated_at, deals:[summary rows]}
//   GET /api/deal-objects?id=<uuid> -> {deal: <full deal object>}
//   GET /api/deal-objects?full=1    -> {generated_at, deals:[full objects]}
// CORS open: the base44 frontend fetches this cross-origin.

// Static require so Vercel bundles the committed export with the function.
const combined = require('../../../../storylines/exports/deal-objects.json');

function summaryRow(d) {
  return {
    deal_id: d.deal_id,
    target: d.target,
    targetTicker: d.targetTicker,
    acquirer: d.acquirer,
    sector: d.sector,
    announcementDate: d.announcementDate,
    signingDate: d.signingDate,
    perSharePrice: d.perSharePrice,
    enterpriseValue: d.enterpriseValue,
    premium: d.premium,
    status: d.status,
    eventCount: Array.isArray(d.events) ? d.events.length : 0,
    cvrs: d.cvrs && d.cvrs.present ? d.cvrs : null,
    pmDealUrl: d.pmDealUrl,
    storylinesDealUrl: d.storylinesDealUrl,
  };
}

export default function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') return res.status(204).end();
  if (req.method !== 'GET') return res.status(405).json({ error: 'GET only' });

  res.setHeader('Cache-Control', 'public, s-maxage=300, stale-while-revalidate=3600');

  const { id, full } = req.query;
  if (id) {
    const deal = combined.deals.find((d) => d.deal_id === id);
    if (!deal) return res.status(404).json({ error: 'deal not found', deal_id: id });
    return res.status(200).json({ deal });
  }
  if (full) {
    return res.status(200).json(combined);
  }
  return res.status(200).json({
    generated_at: combined.generated_at,
    deals: combined.deals.map(summaryRow),
  });
}
