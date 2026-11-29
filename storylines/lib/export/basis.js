// Basis objects (DATA-MODEL-V2.md §4.3, invariant §5.5): every computed
// figure in a deal object ships {formula, inputs[], stated_check?} where each
// input names its source and carries a verbatim quote + citation + deep link
// back to the Background span. Deterministic bases are attached during
// buildDealObject; premium / matching-period bases are finalized AFTER
// enrichment (finalizeBases) because their inputs are enriched scalars.

const STORYLINES_DEAL_URL = 'https://deal-storylines.vercel.app/deals/';

function deepLink(dealId, mentionId) {
  if (!mentionId) return null;
  return `${STORYLINES_DEAL_URL}${dealId}/background?event=${mentionId}#mk-${mentionId}`;
}

function quoteOf(event, max = 240) {
  const s = (event && event.verbatim_span) || '';
  return s.length <= max ? s : `${s.slice(0, max - 1).trimEnd()}…`;
}

/** Basis input sourced from an L1 mention (event row). */
function mentionInput(name, value, event, dealId) {
  if (!event) return { name, value, source: { kind: 'mention', quote: null, citation: null, deepLink: null } };
  return {
    name,
    value,
    source: {
      kind: 'mention',
      mentionId: event.id,
      quote: quoteOf(event),
      citation: {
        filing_version_id: event.filing_version_id || null,
        char_start: event.char_start ?? null,
        char_end: event.char_end ?? null,
      },
      deepLink: deepLink(dealId, event.id),
    },
  };
}

/** Basis input from an LLM-enriched scalar's _provenance entry. */
function enrichedInput(name, value, prov) {
  return {
    name,
    value,
    source: {
      kind: 'enriched',
      quote: (prov && prov.quote) || null,
      citation:
        prov && prov.filing_version_id
          ? { filing_version_id: prov.filing_version_id, char_start: prov.char_start, char_end: prov.char_end }
          : null,
      deepLink: null,
    },
  };
}

/** Basis input from a structured extraction table (price_terms, termination_fees). */
function tableInput(name, value, { table, quote = null, event = null, dealId = null }) {
  return {
    name,
    value,
    source: {
      kind: table,
      mentionId: event ? event.id : null,
      quote: quote || (event ? quoteOf(event) : null),
      citation: event
        ? {
            filing_version_id: event.filing_version_id || null,
            char_start: event.char_start ?? null,
            char_end: event.char_end ?? null,
          }
        : null,
      deepLink: event && dealId ? deepLink(dealId, event.id) : null,
    },
  };
}

function makeBasis(formula, inputs, extra = {}) {
  return { formula, inputs, ...extra };
}

/**
 * Deterministic bases, attached inside buildDealObject.
 * @returns {object} field -> basis
 */
function buildDeterministicBases({ bundle, view, metrics, finalPriceSource }) {
  const dealId = bundle.deal.deal_id;
  const eventById = new Map(bundle.events.map((e) => [e.id, e]));
  const bases = {};

  // days first contact -> signing
  const firstOutreach = (view.milestones || []).find((m) => m.label === 'first outreach');
  const signing = bundle.events.find((e) => e.event_type === 'agreement_signed' && e.date_start);
  if (metrics.daysFirstContactToSigning !== null && firstOutreach && signing) {
    bases.daysFirstContactToSigning = makeBasis('daysBetween(firstContactDate, signingDate)', [
      mentionInput('firstContactDate', firstOutreach.date, eventById.get(firstOutreach.eventId), dealId),
      mentionInput('signingDate', signing.date_start, signing, dealId),
    ]);
  }

  // price increase (initial high bid -> final)
  const pricedSteps = view.priceSteps.filter((s) => !s.final && s.value !== null && !s.offscale);
  if (metrics.priceIncrease !== null && pricedSteps.length) {
    const initialEvent = pricedSteps.find((p) => p.value === metrics.initialHighBid);
    const lastStep = pricedSteps[pricedSteps.length - 1];
    const finalEvent =
      finalPriceSource && finalPriceSource.startsWith('price_terms') && bundle.priceTerms && bundle.priceTerms._source_event_id
        ? eventById.get(bundle.priceTerms._source_event_id)
        : eventById.get(lastStep.eventId);
    const inputs = [
      mentionInput('initialHighBid', metrics.initialHighBid, initialEvent ? eventById.get(initialEvent.eventId) : null, dealId),
      finalPriceSource && finalPriceSource.startsWith('price_terms')
        ? tableInput('finalPrice', metrics.finalPrice, { table: 'price_terms', event: finalEvent, dealId })
        : mentionInput('finalPrice', metrics.finalPrice, finalEvent, dealId),
    ];
    bases.priceIncrease = makeBasis('finalPrice - initialHighBid', inputs);
    if (metrics.priceIncreasePct !== null) {
      bases.priceIncreasePct = makeBasis('(finalPrice - initialHighBid) / initialHighBid * 100', inputs);
    }
  }

  // per-share price
  if (metrics.finalPrice !== null) {
    const ptEvent =
      bundle.priceTerms && bundle.priceTerms._source_event_id ? eventById.get(bundle.priceTerms._source_event_id) : null;
    const lastStep = pricedSteps[pricedSteps.length - 1] || null;
    bases.perSharePrice = makeBasis('stated (no computation)', [
      finalPriceSource && finalPriceSource.startsWith('price_terms')
        ? tableInput('perSharePrice', metrics.finalPrice, { table: 'price_terms', event: ptEvent, dealId })
        : mentionInput('perSharePrice', metrics.finalPrice, lastStep ? eventById.get(lastStep.eventId) : null, dealId),
    ]);
  }

  // termination fee % / $
  if (metrics.terminationFeePct !== null || metrics.terminationFeeValue !== null) {
    const fee = (bundle.terminationFees || [])
      .filter((f) => f.direction === 'target_pays' && (f.amount_usd || f.amount_pct_of_equity !== null))
      .slice(-1)[0];
    if (fee) {
      const feeEvent = fee.source_event_id ? eventById.get(fee.source_event_id) : null;
      const inputs = [];
      if (metrics.terminationFeeValue !== null) {
        inputs.push(
          tableInput('terminationFeeUsd', Number(fee.amount_usd), {
            table: 'termination_fees',
            quote: fee.verbatim_span || null,
            event: feeEvent,
            dealId,
          })
        );
      }
      if (metrics.terminationFeePct !== null) {
        inputs.push(
          tableInput('terminationFeePctOfEquity', Number(fee.amount_pct_of_equity), {
            table: 'termination_fees',
            quote: fee.verbatim_span || null,
            event: feeEvent,
            dealId,
          })
        );
      }
      bases.terminationFeePct = makeBasis('stated in filing (no computation)', inputs);
    }
  }

  // enterprise value (PM-sourced at this stage; enrichment may replace)
  if (metrics.enterpriseValue !== null && bundle.dealValueUsd) {
    bases.enterpriseValue = makeBasis('format(deals.value_usd)', [
      {
        name: 'dealValueUsd',
        value: bundle.dealValueUsd,
        source: { kind: 'pm', quote: null, citation: null, deepLink: null, note: 'Precedent Machine deals.value_usd' },
      },
    ]);
  }

  return bases;
}

/**
 * Post-enrichment bases: computed premium (with stated_check against the
 * filing-stated premium, disagreement surfaced not resolved — §5.5), enriched
 * matching period / enterprise value / unaffected price citations.
 * Mutates dealObject (premium fields + _basis).
 */
function finalizeBases({ dealObject }) {
  const prov = dealObject._provenance || {};
  dealObject._basis = dealObject._basis || {};

  const unaffected = dealObject.unaffectedPrice !== null && dealObject.unaffectedPrice !== undefined ? Number(dealObject.unaffectedPrice) : null;
  const finalPrice = dealObject.perSharePrice !== null && dealObject.perSharePrice !== undefined ? Number(dealObject.perSharePrice) : null;
  const statedPremium = dealObject.premium !== null && dealObject.premium !== undefined ? Number(dealObject.premium) : null;

  if (unaffected !== null && unaffected > 0 && finalPrice !== null) {
    const computed = Math.round(((finalPrice - unaffected) / unaffected) * 1000) / 10;
    const inputs = [
      ...(dealObject._basis.perSharePrice ? dealObject._basis.perSharePrice.inputs.map((i) => ({ ...i, name: 'finalPrice' })) : [{ name: 'finalPrice', value: finalPrice, source: { kind: 'deal_object' } }]),
      enrichedInput('unaffectedPrice', unaffected, prov.unaffectedPrice),
    ];
    /** @type {any} */
    const basis = makeBasis('(finalPrice - unaffectedPrice) / unaffectedPrice * 100', inputs, {
      computed_value: computed,
    });
    if (statedPremium !== null) {
      basis.stated_check = {
        stated_value: statedPremium,
        citation: prov.premium && prov.premium.filing_version_id
          ? { filing_version_id: prov.premium.filing_version_id, char_start: prov.premium.char_start, char_end: prov.premium.char_end }
          : null,
        quote: (prov.premium && prov.premium.quote) || null,
        disagrees: Math.abs(computed - statedPremium) > 0.5,
      };
    }
    dealObject._basis.premium = basis;
    // Computed value is the display value; the stated figure rides along in
    // stated_check and any disagreement is flagged, never silently resolved.
    dealObject.premium = computed;
    dealObject.metrics.premium = computed;
  } else if (statedPremium !== null) {
    dealObject._basis.premium = makeBasis('stated in filing (inputs to compute it were not extracted)', [
      enrichedInput('premium', statedPremium, prov.premium),
    ]);
  }

  if (unaffected !== null && prov.unaffectedPrice) {
    dealObject._basis.unaffectedPrice = makeBasis('stated (no computation)', [
      enrichedInput('unaffectedPrice', unaffected, prov.unaffectedPrice),
    ]);
  }
  if (dealObject.metrics.matchingPeriodDays !== null && dealObject.metrics.matchingPeriodDays !== undefined && prov.matchingPeriodDays) {
    dealObject._basis.matchingPeriodDays = makeBasis('stated (no computation)', [
      enrichedInput('matchingPeriodDays', dealObject.metrics.matchingPeriodDays, prov.matchingPeriodDays),
    ]);
  }
  if (dealObject.enterpriseValue !== null && prov.enterpriseValue && prov.enterpriseValue.filing_version_id) {
    dealObject._basis.enterpriseValue = makeBasis('stated (no computation)', [
      enrichedInput('enterpriseValue', dealObject.enterpriseValue, prov.enterpriseValue),
    ]);
  }
  return dealObject;
}

module.exports = {
  buildDeterministicBases,
  finalizeBases,
  mentionInput,
  enrichedInput,
  tableInput,
  makeBasis,
  deepLink,
};
