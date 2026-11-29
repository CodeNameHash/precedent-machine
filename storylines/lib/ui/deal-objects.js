// Precedent IQ page data: the committed deal-object export (Halcyon shape),
// the same artifact /api/deal-objects serves. Static require so Vercel
// bundles it with the server functions. Regenerate via
// scripts/export-deal-objects.js.

const combined = require('../../exports/deal-objects.json');

/** Summary row for the Deal Repo table (mirrors /api/deal-objects). */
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
    pmDealUrl: d.pmDealUrl || null,
  };
}

function listDealObjects() {
  return combined.deals.map(summaryRow);
}

function getDealObject(dealId) {
  return combined.deals.find((d) => d.deal_id === dealId) || null;
}

module.exports = { listDealObjects, getDealObject, generatedAt: combined.generated_at };
