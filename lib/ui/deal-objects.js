// Precedent IQ page data: the committed deal-object export (Halcyon shape),
// the same artifact /api/deal-objects serves. Static require so Vercel
// bundles it with the server functions. Regenerate via
// scripts/export-deal-objects.js.

const combined = require('../../exports/deal-objects.json');
const { dealSummaryRow } = require('../export/deal-summary');

function listDealObjects() {
  // Page props must be JSON-serialisable, so a missing optional field becomes
  // null here rather than undefined (which Next refuses to serialise).
  return combined.deals.map((deal) => {
    const row = dealSummaryRow(deal);
    for (const key of Object.keys(row)) if (row[key] === undefined) row[key] = null;
    return row;
  });
}

function getDealObject(dealId) {
  return combined.deals.find((d) => d.deal_id === dealId) || null;
}

module.exports = { listDealObjects, getDealObject, generatedAt: combined.generated_at };
