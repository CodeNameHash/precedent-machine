// The Deal Repo summary row for one exported deal object (Halcyon shape).
// This is the only definition. Readers: scripts/export-deal-objects.js (writes
// public/deal-objects/index.json), GET /api/deal-objects (pages/api/deal-objects.js)
// and the legacy Deal Repo page (pages/index.js via lib/ui/deal-objects.js).
// tests/deal-object-artefacts.test.js checks the committed artefacts against it.

function dealSummaryRow(d) {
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

module.exports = { dealSummaryRow };
