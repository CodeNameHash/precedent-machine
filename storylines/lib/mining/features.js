// WP5 Level 1 deal-level numeric features (docs/spec/wp/WP5-mining.md).
// Pure: takes a preloaded deal context (lib/mining/load.js shape, a superset
// of the WP4 rules context) and returns { features, citations } where
// citations[feature] is a list of event ids the value derives from, so every
// outlier row can cite provenance (WP5 verify checklist).
//
// Only verified events (hallucination_check_passed) feed feature values —
// guard-failed rows are visible in the UI but must not move corpus medians.

const FEATURE_NAMES = [
  'days_to_sign',
  'bidder_count',
  'days_to_market_check',
  'board_meeting_count',
  'special_committee_meeting_count',
  'price_delta_pct',
  'advisor_switch_count',
  'nda_signed_count',
  'termination_fee_pct_of_equity',
  'reverse_termination_fee_pct_of_equity',
];

// Event types that count as "the negotiation process" for days_to_sign.
const PROCESS_TYPES = new Set([
  'outreach_by_bidder',
  'outreach_by_target',
  'nda_signed',
  'indication_received',
  'negotiation_meeting',
  'board_meeting',
  'special_committee_meeting',
  'special_committee_formed',
  'financial_advisor_engaged',
  'legal_counsel_engaged',
]);

const DAY_MS = 24 * 60 * 60 * 1000;

function daysBetween(a, b) {
  return Math.round((Date.parse(b) - Date.parse(a)) / DAY_MS);
}

function verifiedDated(events) {
  return events.filter((e) => e.hallucination_check_passed && e.date_start);
}

/** First per-share dollar figure in a span, e.g. "$33.50 per share". */
function perShareAmount(span) {
  const m = /\$\s?(\d{1,3}(?:,\d{3})*(?:\.\d+)?)(?=[^.]{0,40}?per\s+share)/i.exec(span || '');
  return m ? Number(m[1].replace(/,/g, '')) : null;
}

function countType(events, type) {
  return events.filter((e) => e.event_type === type);
}

/** Pick the "final" termination fee row: latest source-event date wins,
 * undated rows fall back to insertion order. */
function finalFee(fees, eventDateById, direction) {
  const rows = fees.filter(
    (f) => f.direction === direction && f.tier === 'full' && f.amount_pct_of_equity != null
  );
  if (!rows.length) return null;
  let best = null;
  let bestKey = -Infinity;
  rows.forEach((row, i) => {
    const d = row.source_event_id ? eventDateById.get(row.source_event_id) : null;
    const key = (d ? Date.parse(d) : 0) + i * 1e-3; // stable tiebreak: later row wins
    if (key >= bestKey) {
      bestKey = key;
      best = row;
    }
  });
  return best;
}

function computeDealFeatures(ctx) {
  const features = {};
  const citations = {};
  const set = (name, value, eventIds = []) => {
    features[name] = value;
    citations[name] = eventIds.filter(Boolean);
  };

  const events = ctx.events || [];
  const dated = verifiedDated(events).sort(
    (a, b) => Date.parse(a.date_start) - Date.parse(b.date_start)
  );
  const verified = events.filter((e) => e.hallucination_check_passed);
  const eventDateById = new Map(events.map((e) => [e.id, e.date_start || null]));

  // days_to_sign
  const firstProcess = dated.find((e) => PROCESS_TYPES.has(e.event_type));
  const signed = dated.find((e) => e.event_type === 'agreement_signed');
  set(
    'days_to_sign',
    firstProcess && signed ? daysBetween(firstProcess.date_start, signed.date_start) : null,
    [firstProcess && firstProcess.id, signed && signed.id]
  );

  // bidder_count — distinct bidder-side actors across the record.
  const bidderIds = new Set();
  const bidderEventIds = [];
  for (const e of verified) {
    for (const a of e.actors || []) {
      if (a.role === 'bidder' && a.actor_id && !bidderIds.has(a.actor_id)) {
        bidderIds.add(a.actor_id);
        bidderEventIds.push(e.id);
      }
    }
  }
  set('bidder_count', bidderIds.size || null, bidderEventIds);

  // days_to_market_check — announce -> first post-announce target outreach.
  const announce = ctx.deal && ctx.deal.announce_date;
  const marketCheck = announce
    ? dated.find(
        (e) => e.event_type === 'outreach_by_target' && Date.parse(e.date_start) > Date.parse(announce)
      )
    : null;
  set(
    'days_to_market_check',
    marketCheck ? daysBetween(announce, marketCheck.date_start) : null,
    [marketCheck && marketCheck.id]
  );

  // simple counts
  for (const [name, type] of [
    ['board_meeting_count', 'board_meeting'],
    ['special_committee_meeting_count', 'special_committee_meeting'],
    ['nda_signed_count', 'nda_signed'],
  ]) {
    const rows = countType(verified, type);
    set(name, rows.length, rows.map((e) => e.id));
  }

  // price_delta_pct — earliest per-share $ in an indication/outreach span vs
  // the signed cash price in price_terms. Only computed for all-cash deals:
  // when a stock component exists the cash figure is not the headline price
  // and first-offer comparisons mislead (e.g. mixed cash/stock deals).
  // First offer: prefer the structured events.price_per_share column
  // (extractor v0.3.0+); fall back to an in-span regex for v0.2.0 rows.
  const priceRow = (ctx.price_terms || [])[0] || null;
  const allCash = priceRow && priceRow.per_share_cash != null && priceRow.per_share_stock_ratio == null;
  const signedPrice = allCash ? Number(priceRow.per_share_cash) : null;
  const offerPrice = (e) =>
    e.price_per_share != null ? Number(e.price_per_share) : perShareAmount(e.verbatim_span);
  const firstOfferEvent = dated.find(
    (e) =>
      ['indication_received', 'outreach_by_bidder', 'outreach_by_target'].includes(e.event_type) &&
      offerPrice(e) != null
  );
  const firstOffer = firstOfferEvent ? offerPrice(firstOfferEvent) : null;
  set(
    'price_delta_pct',
    firstOffer && signedPrice ? Number((((signedPrice - firstOffer) / firstOffer) * 100).toFixed(2)) : null,
    [firstOfferEvent && firstOfferEvent.id, priceRow && priceRow._source_event_id]
  );

  // advisor_switch_count — per advisor role bucket, engagements beyond the
  // first distinct advisor. Proxy: counts dual engagements as switches too;
  // the WP4 advisor_swap_mid_process rule is the precise signal.
  const engagements = countType(verified, 'financial_advisor_engaged');
  const byRole = new Map();
  for (const e of engagements) {
    for (const a of e.actors || []) {
      if (/financial_advisor/.test(a.role) && a.actor_id) {
        if (!byRole.has(a.role)) byRole.set(a.role, new Set());
        byRole.get(a.role).add(a.actor_id);
      }
    }
  }
  let switches = 0;
  for (const ids of byRole.values()) switches += Math.max(0, ids.size - 1);
  set('advisor_switch_count', switches, engagements.map((e) => e.id));

  // termination fees — final full-tier row per direction.
  const fees = ctx.termination_fees || [];
  const target = finalFee(fees, eventDateById, 'target_pays');
  const buyer = finalFee(fees, eventDateById, 'buyer_pays');
  set(
    'termination_fee_pct_of_equity',
    target ? Number(target.amount_pct_of_equity) : null,
    [target && target.source_event_id]
  );
  set(
    'reverse_termination_fee_pct_of_equity',
    buyer ? Number(buyer.amount_pct_of_equity) : null,
    [buyer && buyer.source_event_id]
  );

  return { features, citations };
}

module.exports = { computeDealFeatures, FEATURE_NAMES, perShareAmount, PROCESS_TYPES };
