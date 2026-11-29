// Precedent IQ page data: the committed deal-object export (Halcyon shape),
// the same artifact /api/deal-objects serves. Static require so Vercel
// bundles it with the server functions. Regenerate via
// scripts/export-deal-objects.js.

const combined = require('../../exports/deal-objects.json');
const { dealSummaryRow } = require('../export/deal-summary');

function listDealObjects() {
  return combined.deals.map(dealSummaryRow);
}

function getDealObject(dealId) {
  return combined.deals.find((d) => d.deal_id === dealId) || null;
}

module.exports = { listDealObjects, getDealObject, generatedAt: combined.generated_at };
