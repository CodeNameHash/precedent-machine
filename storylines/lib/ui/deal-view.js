// WP6 deal-view model (definitive two-chart spec): per-bidder stepped price
// series, tag-driven event strip, brush domains, background tints, milestone
// verticals, plus tab builders (key terms, conflicts coverage, documentation,
// side attribution). Pure functions — tested in tests/ui-deal-view.test.js.

const {
  isEntity,
  isEntityWithOwners,
  collectOwnerNames,
  firmKey,
  resolveAffiliations,
  attributeSides,
} = require('./affiliation');

const DAY = 24 * 3600 * 1000;

/* ---------------- price / bid detection ---------------- */

const PRICE_RE = /\$\s?([0-9]{1,4}(?:\.[0-9]{1,2})?)(?=[^0-9]|$)/g;
const PER_SHARE_RE = /\$\s?([0-9]{1,4}(?:\.[0-9]{1,2})?)[^.]{0,40}?per\s+share/i;
const RATIO_RE = /exchange ratio of ([0-9]+(?:\.[0-9]+)?)|([0-9]+(?:\.[0-9]+)?)\s+shares? of/i;
const NONSPECIFIC_BID_RE =
  /willing to (pay|offer) more|higher (price|offer|proposal)|increase[ds]? (its |the |their )?(offer|proposal|price|bid)|improve[ds]? (its |the |their )?(offer|proposal)|best and final|sweeten|topping bid|superior proposal|raised? (its|the|their) (offer|proposal|price)/i;
const BID_LANGUAGE_RE =
  /per share|exchange ratio|indication of interest|proposal to acquire|offer(ed)? to acquire|purchase price|acquisition proposal|non-binding (proposal|indication)/i;

function extractPrice(span) {
  if (!span) return null;
  const perShare = PER_SHARE_RE.exec(span);
  if (perShare) return `$${perShare[1]}`;
  const ratio = RATIO_RE.exec(span);
  if (ratio) return `${ratio[1] || ratio[2]}x`;
  PRICE_RE.lastIndex = 0;
  const m = PRICE_RE.exec(span);
  return m ? `$${m[1]}` : null;
}

function priceValue(label) {
  if (!label) return null;
  const m = /^\$([0-9.]+)$/.exec(label);
  return m ? parseFloat(m[1]) : null;
}

// A bid PRICE must come from explicit per-share (or exchange-ratio) context.
// Bare dollar figures are never bid prices — they are aggregate values, break
// fees, CVR caps (Metsera's "$500" was a $500m regulatory break-fee offer).
// Per-share figures describing FEES are excluded too ("$0.65 per share higher
// ... Company Termination Fee").
const PER_SHARE_ALL_RE = /\$\s?([0-9]{1,4}(?:\.[0-9]{1,2})?)[^.]{0,40}?per\s+share/gi;
const FEE_CONTEXT_RE = /(termination|break-?up|company)\s+fee|\bfee\b|expense reimbursement|dividend/i;

function extractBidPrice(span) {
  if (!span) return null;
  PER_SHARE_ALL_RE.lastIndex = 0;
  let m;
  while ((m = PER_SHARE_ALL_RE.exec(span)) !== null) {
    const before = span.slice(Math.max(0, m.index - 90), m.index);
    if (FEE_CONTEXT_RE.test(before)) continue;
    return `$${m[1]}`;
  }
  const ratio = RATIO_RE.exec(span);
  if (ratio) return `${ratio[1] || ratio[2]}x`;
  return null;
}

// CVR decomposition. A "up to $86.25 per share" headline that sums cash +
// CVR max must NEVER plot as a single firm value: the line tracks the CASH
// component; contingent upside renders as a dotted riser. If the filing
// states a banker/board-attributed implied value INCLUDING the CVR, that
// value wins (path 1).
const IMPLIED_INCL_CVR_RE =
  /implied (?:value|consideration|price) of (?:approximately |about )?\$([0-9]{1,4}(?:\.[0-9]{1,2})?)[^.]{0,90}?(?:includ|inclusive)[^.]{0,50}?(?:CVR|contingent value right)/i;
const CASH_COMPONENT_RE = /\$([0-9]{1,4}(?:\.[0-9]{1,2})?)(?:\s+per share)?\s+in cash/i;
const CVR_MAX_RE =
  /(?:CVR|contingent value right)[^.]{0,140}?up to \$([0-9]{1,4}(?:\.[0-9]{1,2})?)|up to \$([0-9]{1,4}(?:\.[0-9]{1,2})?)[^.]{0,80}?(?:CVR|contingent value right)/i;
const CVR_MENTION_RE = /\bCVR\b|contingent value right/i;

/**
 * Decompose a priced bid into firm (plottable) value + contingent CVR upside.
 * @returns {{value:number, label:string, cvrTop?:number, cvrLabel?:string, cvrUnsplit?:boolean}|null}
 */
function parseBidComponents(span) {
  const headline = extractBidPrice(span);
  if (!headline) return null;
  if (/x$/.test(headline)) return { value: null, label: headline }; // exchange ratio
  const total = parseFloat(headline.slice(1));

  const implied = IMPLIED_INCL_CVR_RE.exec(span);
  if (implied) {
    const v = parseFloat(implied[1]);
    return { value: v, label: `$${implied[1]} incl. CVR` };
  }
  if (!CVR_MENTION_RE.test(span)) return { value: total, label: headline };

  const cashM = CASH_COMPONENT_RE.exec(span);
  const cvrM = CVR_MAX_RE.exec(span);
  const cvrMax = cvrM ? parseFloat(cvrM[1] || cvrM[2]) : null;
  if (cashM) {
    const cash = parseFloat(cashM[1]);
    const top = cvrMax !== null ? cash + cvrMax : total > cash ? total : null;
    return {
      value: cash,
      label: `$${cashM[1]}`,
      ...(top !== null && top > cash
        ? { cvrTop: top, cvrLabel: `+CVR up to $${(top - cash).toFixed(2).replace(/\.00$/, '')}` }
        : {}),
    };
  }
  if (cvrMax !== null && cvrMax < total) {
    const cash = total - cvrMax;
    return {
      value: cash,
      label: `$${cash.toFixed(2).replace(/\.00$/, '')}`,
      cvrTop: total,
      cvrLabel: `+CVR up to $${cvrMax.toFixed(2).replace(/\.00$/, '')}`,
    };
  }
  // Headline includes a CVR but the split is not stated — plot the headline
  // but say so, rather than pretending it is a firm cash number.
  return { value: total, label: `up to ${headline} incl. CVR`, cvrUnsplit: true };
}

const BID_EVENT_TYPES = new Set(['indication_received']);
const BID_CONTEXT_TYPES = new Set([
  'outreach_by_bidder',
  'outreach_by_target',
  'negotiation_meeting',
  'board_meeting',
  'special_committee_meeting',
]);

/** v0.3.0+ events carry unit-separated price columns; trust them exclusively. */
function hasStructuredPricing(event) {
  const m = /extractor-v(\d+)\.(\d+)/.exec(event._extractor_version || '');
  if (!m) return false;
  return Number(m[1]) > 0 || Number(m[2]) >= 3;
}

/** 'priced' | 'nonspecific' | null */
function bidKind(event) {
  const span = event.verbatim_span || '';
  const isBidType = BID_EVENT_TYPES.has(event.event_type);
  const isCtx = BID_CONTEXT_TYPES.has(event.event_type);
  if (!isBidType && !isCtx) return null;
  if (hasStructuredPricing(event)) {
    // The extractor already separated units: null price_per_share on a bid
    // means "no per-share figure" (aggregate fees, totals) — never re-derive
    // one by regex.
    if (event.price_per_share !== null && event.price_per_share !== undefined) return 'priced';
    if (isBidType) return 'nonspecific';
    return NONSPECIFIC_BID_RE.test(span) ? 'nonspecific' : null;
  }
  const price = extractBidPrice(span);
  if (isBidType) return price ? 'priced' : 'nonspecific';
  if (price && BID_LANGUAGE_RE.test(span)) return 'priced';
  if (NONSPECIFIC_BID_RE.test(span)) return 'nonspecific';
  return null;
}

const NOTE_CVR_RE = /CVR of up to \$([0-9.]+)|includes? CVR[^$]{0,40}\$([0-9.]+)/i;

function fmtP(v) {
  return `$${Number(v).toFixed(2).replace(/\.00$/, '')}`;
}

/**
 * Point components from v0.3.0 structured columns (CVR rule applied).
 * @returns {{value:number, label:string, cvrTop?:number, cvrLabel?:string, cvrUnsplit?:boolean}|null}
 */
function structuredBidComponents(event) {
  const pps = event.price_per_share !== null && event.price_per_share !== undefined ? Number(event.price_per_share) : null;
  if (pps === null) return null;
  const note = event.price_note || '';
  const cvrM = NOTE_CVR_RE.exec(note);
  const upTo = /up to/i.test(note);
  if (cvrM) {
    const cvrMax = parseFloat(cvrM[1] || cvrM[2]);
    if (cvrMax > 0 && cvrMax < pps) {
      const cash = pps - cvrMax;
      // Never plot cash + CVR max as one firm value: line at cash, dotted
      // riser to the contingent headline.
      return { value: cash, label: fmtP(cash), cvrTop: pps, cvrLabel: `+CVR up to ${fmtP(cvrMax)}` };
    }
  }
  return { value: pps, label: `${upTo && !cvrM ? 'up to ' : ''}${fmtP(pps)}` };
}

/* ---------------- documentation detection ---------------- */

const DOC_TYPE_KINDS = {
  nda_signed: 'NDA',
  exclusivity_granted: 'Exclusivity',
  exclusivity_terminated: 'Exclusivity end',
  agreement_signed: 'Merger agreement',
  financial_advisor_disclosure_letter_delivered: 'Disclosure letter',
  management_side_agreement_signed: 'Side agreement',
  contingent_financing_signed: 'Financing',
  related_party_agreement_disclosed: 'Related-party agr.',
};
const DRAFT_RE =
  /(draft|revised draft|mark-?up|markup) of (the |a |an )?([a-z ]{0,25})?(merger agreement|agreement|term sheet)|((delivered|sent|circulated|exchanged|provided|distributed)[^.]{0,60}(draft|mark-?up))|(initial|revised) (draft|mark-?up)/i;
const NDA_RE = /(confidentiality agreement|non-?disclosure agreement|clean team agreement)/i;
const EXCL_RE = /exclusivity (agreement|letter|period)/i;

function docKind(event) {
  if (DOC_TYPE_KINDS[event.event_type]) return DOC_TYPE_KINDS[event.event_type];
  const span = event.verbatim_span || '';
  if (DRAFT_RE.test(span)) return 'Draft exchange';
  if (event.event_type === 'negotiation_meeting' && NDA_RE.test(span)) return 'NDA';
  if (event.event_type === 'negotiation_meeting' && EXCL_RE.test(span)) return 'Exclusivity';
  return null;
}

/* ---------------- category tags ---------------- */

const CONFLICT_FAMILY = new Set([
  'financial_advisor_engaged',
  'financial_advisor_conflict_disclosed',
  'financial_advisor_conflict_cleared',
  'financial_advisor_disclosure_letter_delivered',
  'legal_counsel_engaged',
  'legal_counsel_conflict_disclosed',
  'legal_counsel_conflict_cleared',
  'legal_counsel_role_change',
  'director_conflict_disclosed',
  'director_conflict_cleared',
  'director_recusal',
  'director_ownership_disclosed',
  'family_member_relationship_disclosed',
  'management_side_agreement_signed',
  'contingent_payout_disclosed',
  '280g_analysis_delivered',
]);
const BOARD_TYPES = new Set([
  'board_meeting',
  'special_committee_meeting',
  'special_committee_formed',
  'director_recusal',
]);
const MEETING_TYPES = new Set([
  'negotiation_meeting',
  'board_meeting',
  'special_committee_meeting',
  'outreach_by_bidder',
  'outreach_by_target',
]);
const MILESTONE_TYPES = new Set(['agreement_signed', 'announcement']);
const PRESSURE_TYPES = new Set([
  'activist_position_disclosed',
  'activist_opposition_filed',
  'counter_proxy_filed',
  'litigation_filed',
]);
const TERM_TYPES = new Set(['exclusivity_granted', 'exclusivity_requested', 'exclusivity_terminated']);
// Exclusivity REQUESTED/SOUGHT (distinct from granted) — rendered as its own
// marker; the extractor may narrate it inside meeting/outreach events.
const EXCL_REQUEST_RE =
  /(request|seek|sought|ask)(?:ed|ing|s)?[^.]{0,80}exclusiv|exclusiv[^.]{0,80}(request|seek|sought|ask)(?:ed|ing|s)?/i;

/** All category tags for an event. Shapes/strip filtering key off these. */
function eventTags(event, { firstOutreachId = null, termEventIds = new Set() } = {}) {
  const tags = new Set();
  if (MILESTONE_TYPES.has(event.event_type) || event.id === firstOutreachId) tags.add('milestone');
  if (docKind(event)) tags.add('doc');
  if (CONFLICT_FAMILY.has(event.event_type)) tags.add('conflict');
  if (bidKind(event)) tags.add('bid');
  if (bidKind(event) || TERM_TYPES.has(event.event_type) || termEventIds.has(event.id)) tags.add('term');
  if (
    event.event_type === 'exclusivity_requested' ||
    (event.event_type !== 'exclusivity_granted' &&
      event.event_type !== 'exclusivity_terminated' &&
      EXCL_REQUEST_RE.test(event.verbatim_span || ''))
  ) {
    tags.add('term');
    tags.add('exclusivity-request');
  }
  if (BOARD_TYPES.has(event.event_type)) tags.add('board');
  if (MEETING_TYPES.has(event.event_type)) tags.add('meeting');
  if (PRESSURE_TYPES.has(event.event_type)) tags.add('pressure');
  if (tags.size === 0) tags.add('other');
  return [...tags];
}

/* ---------------- domains ---------------- */

function datedMs(events) {
  return events.filter((e) => e.date_start).map((e) => Date.parse(e.date_start)).filter((v) => !Number.isNaN(v));
}

function computeDomains(events, deal) {
  const ms = datedMs(events);
  if (!ms.length) return null;
  const min = Math.min(...ms);
  const max = Math.max(...ms);
  const full = [min, Math.max(max, min + DAY)];

  const announce = deal.pm_announce_date ? Date.parse(deal.pm_announce_date) : max;
  const withinYear = ms.filter((v) => announce - v <= 365 * DAY && v <= announce + 60 * DAY);
  const procStart = (withinYear.length ? Math.min(...withinYear) : min) - 14 * DAY;
  const procEnd = Math.min(Math.max(announce + 28 * DAY, procStart + 30 * DAY), full[1] + 7 * DAY);
  const process = [Math.max(procStart, full[0] - 7 * DAY), procEnd];
  return {
    full,
    process,
    contextBreak: process[0] - full[0] > 2 * 365 * DAY,
  };
}

/* ---------------- bidders (affiliation-aware) ---------------- */

/** Resolve the bidder ENTITY an event belongs to (persons roll up). */
function eventBidderEntityIds(event, affiliations) {
  const ids = new Set();
  for (const ea of event.event_actors || []) {
    if (ea.role !== 'bidder' || !ea.actor) continue;
    // Affiliation roll-up applies to persons AND organ-of-entity actors
    // ("Board (QXO)" acts for QXO).
    ids.add(affiliations.get(ea.actor.id) || ea.actor.id);
  }
  return [...ids];
}

function buildBidders(events, deal, affiliations = new Map()) {
  const actorById = new Map();
  for (const e of events) for (const ea of e.event_actors || []) if (ea.actor) actorById.set(ea.actor.id, ea.actor);

  const byEntity = new Map(); // entityId -> {actor, events: []}
  for (const e of events) {
    for (const entityId of eventBidderEntityIds(e, affiliations)) {
      const actor = actorById.get(entityId);
      if (!actor) continue;
      const rec = byEntity.get(entityId) || { actor, events: [] };
      rec.events.push(e);
      byEntity.set(entityId, rec);
    }
  }

  const acquirerName = (deal.pm_acquirer || '').toLowerCase();
  const targetName = (deal.pm_target || '').toLowerCase();
  const signing = events.find((e) => e.event_type === 'agreement_signed' && e.date_start);
  const announceEv = events.find((e) => e.event_type === 'announcement' && e.date_start);
  const endIso = (announceEv && announceEv.date_start) || (signing && signing.date_start) || null;

  const bidders = [];
  for (const rec of byEntity.values()) {
    const dated = rec.events.filter((e) => e.date_start).sort((a, b) => a.date_start.localeCompare(b.date_start));
    if (!dated.length && rec.events.length < 2) continue;
    // Distinctive tokens only — corporate suffixes ("Inc.", "Corp") must not
    // drive name matching.
    const SUFFIX_TOKENS = /^(inc\.?|corp\.?|corporation|co\.?|company|ltd\.?|llc|llp|lp|plc|holdings?|group|the)$/i;
    const nameWords = rec.actor.canonical_name
      .toLowerCase()
      .split(/[\s,]+/)
      .filter((w) => w.length >= 3 && !SUFFIX_TOKENS.test(w));
    const lowerName = rec.actor.canonical_name.toLowerCase();
    // The target is never its own bidder — a stray role='bidder' attribution
    // on the target entity is extraction noise, not a participation band.
    if (targetName && (targetName.startsWith(lowerName) || nameWords.some((w) => targetName.includes(w)))) continue;
    const isWinner = Boolean(
      acquirerName && (acquirerName.startsWith(lowerName) || nameWords.some((w) => acquirerName.includes(w)))
    );
    const first = dated.length ? dated[0].date_start : null;
    let last = dated.length ? dated[dated.length - 1].date_start : null;
    if (isWinner && endIso && (!last || endIso > last)) last = endIso;
    bidders.push({
      id: rec.actor.id,
      name: rec.actor.canonical_name,
      pseudonym: Boolean(rec.actor.is_pseudonym),
      isWinner,
      start: first,
      end: last,
      eventCount: rec.events.length,
      eventIds: rec.events.map((e) => e.id),
      // Made an actual bid/indication vs merely being contacted.
      madeBid: rec.events.some((e) => bidKind(e) !== null),
    });
  }
  bidders.sort((a, b) => (b.isWinner ? 1 : 0) - (a.isWinner ? 1 : 0) || (a.start || '9').localeCompare(b.start || '9'));
  return bidders;
}

/* ---------------- per-bidder price series ---------------- */

/**
 * One stepped line per bidder entity. Non-specific indications hold the line
 * at the previous y (value=null -> renderer carries last value). Winner gets
 * a final signed-terms diamond from price_terms.
 */
function buildPriceSeries(events, bidders, affiliations, priceTerms, deal) {
  const byEntity = new Map(bidders.map((b) => [b.id, b]));
  const series = new Map(bidders.map((b) => [b.id, []]));

  for (const e of events) {
    if (!e.date_start) continue;
    const kind = bidKind(e);
    if (!kind) continue;
    let entityIds = eventBidderEntityIds(e, affiliations).filter((id) => byEntity.has(id));
    if (!entityIds.length) continue;
    // A priced bid belongs to the proposing bidder. When several bidders are
    // tagged on one event ("...the November 5 Pfizer Proposal..." mentions
    // Novo too), narrow to the entity the span names as proposal owner.
    if (entityIds.length > 1) {
      const head = (e.verbatim_span || '').slice(0, 140);
      const owned = entityIds.filter((id) => {
        const b = byEntity.get(id);
        const token = b.pseudonym ? b.name : b.name.split(/[\s,]+/).find((w) => w.length > 3) || b.name;
        return head.includes(token) || (e.verbatim_span || '').includes(`${token} Proposal`);
      });
      if (owned.length >= 1) entityIds = owned;
    }
    const parts =
      kind === 'priced' ? structuredBidComponents(e) || parseBidComponents(e.verbatim_span) : null;
    for (const id of entityIds) {
      series.get(id).push({
        date: e.date_start,
        ms: Date.parse(e.date_start),
        kind: kind === 'priced' && parts ? 'priced' : 'nonspec',
        label: parts ? parts.label : null,
        value: parts ? parts.value : null,
        ...(parts && parts.cvrTop ? { cvrTop: parts.cvrTop, cvrLabel: parts.cvrLabel } : {}),
        ...(parts && parts.cvrUnsplit ? { cvrUnsplit: true } : {}),
        eventId: e.id,
        unverified: !e.hallucination_check_passed,
        summary: (e.narrative_summary || e.verbatim_span || '').slice(0, 220),
      });
    }
  }

  // signed-terms diamond on the winner's line
  const winner = bidders.find((b) => b.isWinner);
  const signing = events.find((e) => e.event_type === 'agreement_signed' && e.date_start);
  const announceIso = (signing && signing.date_start) || deal.pm_announce_date || null;
  if (winner && priceTerms && announceIso) {
    const implied = priceTerms.implied_value_incl_cvr ? Number(priceTerms.implied_value_incl_cvr) : null;
    if (implied) {
      // Path 1: a filing-attributed implied value including the CVR wins.
      series.get(winner.id).push({
        date: announceIso,
        ms: Date.parse(announceIso),
        kind: 'final',
        label: `$${implied.toFixed(2).replace(/\.00$/, '')} incl. CVR`,
        value: implied,
        eventId: signing ? signing.id : null,
        unverified: false,
        summary: 'Signed terms — implied value including CVR (price_terms)',
      });
    }
    const cash = priceTerms.per_share_cash ? Number(priceTerms.per_share_cash) : null;
    const cvrMax = priceTerms.cvr_present && priceTerms.cvr_max_value ? Number(priceTerms.cvr_max_value) : null;
    const mix = implied ? [] : [];
    if (cash) mix.push(`$${cash.toFixed(2)}`);
    if (priceTerms.per_share_stock_ratio) mix.push(`${Number(priceTerms.per_share_stock_ratio)}x stock`);
    if (priceTerms.cvr_present && !cvrMax) mix.push('+CVR');
    // A diamond that says only "+CVR" carries no price — skip it; the last
    // priced bid remains the line's endpoint.
    const hasFirmComponent = Boolean(cash || priceTerms.per_share_stock_ratio);
    if (!implied && hasFirmComponent && mix.length) {
      series.get(winner.id).push({
        date: announceIso,
        ms: Date.parse(announceIso),
        kind: 'final',
        label: mix.join(' '),
        value: cash,
        // Signed CVR renders as contingent upside, never summed into the line.
        ...(cash && cvrMax ? { cvrTop: cash + cvrMax, cvrLabel: `+CVR up to $${cvrMax}` } : {}),
        eventId: signing ? signing.id : null,
        unverified: false,
        summary: 'Signed terms (price_terms)',
      });
    }
  }

  const out = bidders
    .map((b) => ({
      bidder: b,
      points: series
        .get(b.id)
        .sort((a, x) => a.ms - x.ms)
        .filter((p, i, arr) => i === 0 || p.eventId !== arr[i - 1].eventId || p.kind !== arr[i - 1].kind),
    }))
    .filter((s) => s.points.length > 0);

  // Unit guard (belt-and-braces over per-share extraction): points far outside
  // the median per-share value are flagged offscale — excluded from the line
  // scale and rendered as annotations, never plotted as prices.
  const values = out.flatMap((s) => s.points.map((p) => p.value).filter((v) => v !== null && v !== undefined));
  if (values.length >= 3) {
    const sorted = [...values].sort((a, b) => a - b);
    const median = sorted[Math.floor(sorted.length / 2)];
    const anchor = priceTerms && Number(priceTerms.per_share_cash) > 0 ? Number(priceTerms.per_share_cash) : median;
    for (const s of out) {
      for (const p of s.points) {
        if (p.value !== null && p.value !== undefined && (p.value > 8 * anchor || p.value < anchor / 8)) {
          p.offscale = true;
        }
      }
    }
  }
  return out;
}

/** Flat chronological priced steps (headline stats + Key Terms delta). */
function flattenPriceSteps(priceSeries) {
  const steps = [];
  for (const s of priceSeries) {
    for (const p of s.points) {
      if (p.kind === 'priced' && p.label) steps.push({ ...p, bidder: s.bidder.name, final: false });
      if (p.kind === 'final') steps.push({ ...p, bidder: s.bidder.name, final: true });
    }
  }
  steps.sort((a, b) => a.ms - b.ms || (a.final ? 1 : -1));
  return steps;
}

/* ---------------- tints, milestones ---------------- */

function pairIntervals(events, openType, closeType, kind) {
  const dated = events.filter((e) => e.date_start);
  const opens = dated.filter((e) => e.event_type === openType).sort((a, b) => a.date_start.localeCompare(b.date_start));
  const closes = dated.filter((e) => e.event_type === closeType).sort((a, b) => a.date_start.localeCompare(b.date_start));
  const used = new Set();
  return opens.map((o) => {
    const c = closes.find((x) => !used.has(x.id) && x.date_start >= o.date_start);
    if (c) used.add(c.id);
    return {
      kind,
      label: kind === 'pause' ? 'Process paused' : 'Exclusivity',
      start: o.date_start,
      end: c ? c.date_start : null,
      openEnded: !c,
      eventId: o.id,
      summary: (o.verbatim_span || '').slice(0, 200),
    };
  });
}

function buildTints(events) {
  return [
    ...pairIntervals(events, 'exclusivity_granted', 'exclusivity_terminated', 'exclusivity'),
    ...pairIntervals(events, 'process_paused', 'process_resumed', 'pause'),
  ];
}

function buildMilestones(events) {
  const dated = events.filter((e) => e.date_start);
  const sorted = (arr) => arr.sort((a, b) => a.date_start.localeCompare(b.date_start));
  const first = sorted(
    dated.filter((e) => e.event_type === 'outreach_by_bidder' || e.event_type === 'outreach_by_target')
  )[0];
  const signed = sorted(dated.filter((e) => e.event_type === 'agreement_signed'))[0];
  const announced = sorted(dated.filter((e) => e.event_type === 'announcement'))[0];
  const out = [];
  if (first) out.push({ label: 'first outreach', date: first.date_start, eventId: first.id });
  if (signed) out.push({ label: 'signing', date: signed.date_start, eventId: signed.id });
  if (announced && (!signed || announced.date_start !== signed.date_start)) {
    out.push({ label: 'announcement', date: announced.date_start, eventId: announced.id });
  }
  return out;
}

/* ---------------- the view ---------------- */

function buildDealView(bundle) {
  const events = bundle.events;
  const affiliations = resolveAffiliations(events, bundle.relationships || [], bundle.actorsById || {}, {
    entityNames: [bundle.deal.pm_target, bundle.deal.pm_acquirer],
  });
  const domains = computeDomains(events, bundle.deal);
  const bidders = buildBidders(events, bundle.deal, affiliations);
  const priceSeries = buildPriceSeries(events, bidders, affiliations, bundle.priceTerms || null, bundle.deal);

  const milestones = buildMilestones(events);
  const firstOutreachId = (milestones.find((m) => m.label === 'first outreach') || {}).eventId || null;
  const termEventIds = new Set(
    [
      ...(bundle.terminationFees || []).map((f) => f.source_event_id),
      bundle.priceTerms ? bundle.priceTerms._source_event_id : null,
    ].filter(Boolean)
  );

  const slim = (e) => ({
    id: e.id,
    date: e.date_start,
    type: e.event_type,
    tags: eventTags(e, { firstOutreachId, termEventIds }),
    bidderIds: eventBidderEntityIds(e, affiliations),
    unverified: !e.hallucination_check_passed,
    summary: (e.narrative_summary || e.verbatim_span || '').slice(0, 200),
  });

  const view = {
    domains,
    milestones,
    tints: buildTints(events),
    priceSeries,
    priceSteps: flattenPriceSteps(priceSeries),
    bidders,
    strip: events.filter((e) => e.date_start).map(slim),
    undated: events.filter((e) => !e.date_start).map(slim),
    affiliations: Object.fromEntries(affiliations),
  };
  view.story = buildChartStory(bundle, view);
  return view;
}

/* ---------------- editorial chart story ---------------- */

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
function fmtShort(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`;
}
function fmtMonthYear(ms) {
  const d = new Date(ms);
  return `${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}

/**
 * The chart as an editorial unit: takeaway headline (a sentence), quiet
 * subtitle, source line from the filings table, and 2-4 key-moment callouts
 * (milestones + biggest price steps). All derived from cited data.
 */
function buildChartStory(bundle, view) {
  const { deal, filings } = bundle;
  const steps = view.priceSteps.filter((s) => !s.final && s.value !== null && !s.offscale);
  const finalStep = view.priceSteps.find((s) => s.final) || steps[steps.length - 1] || null;
  const winner = view.bidders.find((b) => b.isWinner);
  const losersWithBids = view.bidders.filter((b) => !b.isWinner && b.madeBid);

  // headline
  let headline = null;
  // Percentage moves compare the WINNER's own first offer to its final.
  const winnerSeries = winner ? view.priceSeries.find((sr) => sr.bidder.id === winner.id) : null;
  const winnerPriced = winnerSeries ? winnerSeries.points.filter((p) => p.value !== null && !p.offscale) : [];
  const firstVal = winnerPriced.length ? winnerPriced[0].value : steps.length ? steps[0].value : null;
  const lastVal =
    finalStep && finalStep.value !== null
      ? finalStep.value
      : winnerPriced.length
        ? winnerPriced[winnerPriced.length - 1].value
        : steps.length
          ? steps[steps.length - 1].value
          : null;
  const pct = firstVal && lastVal && firstVal > 0 ? Math.round(((lastVal - firstVal) / firstVal) * 100) : null;
  const spanWeeks =
    steps.length > 1 ? Math.max(1, Math.round((Date.parse(steps[steps.length - 1].date) - Date.parse(steps[0].date)) / (7 * DAY))) : null;
  const shortName = (n) => {
    const toks = String(n || '').split(/[\s,]+/).filter((t) => !/^(mr|ms|mrs|dr)\.?$/i.test(t));
    return toks[0] || String(n || '');
  };
  if (winner && pct !== null && pct > 2 && losersWithBids.length) {
    headline = `Competing bids pushed ${shortName(winner.name)} ${pct}% higher${spanWeeks ? ` in ${spanWeeks} weeks` : ''}`;
  } else if (winner && pct !== null && pct > 2) {
    headline = `${shortName(deal.pm_target)} negotiated ${shortName(winner.name)} up ${pct}%${spanWeeks ? ` over ${spanWeeks} weeks` : ''}`;
  } else if (winner && pct !== null && pct < -2) {
    headline = `${shortName(winner.name)}'s price fell ${Math.abs(pct)}% between first offer and signing`;
  } else if (winner && steps.length) {
    headline = `${shortName(winner.name)}'s opening price held to signing`;
  } else if (losersWithBids.length + (winner ? 1 : 0) > 1) {
    headline = `${losersWithBids.length + (winner ? 1 : 0)} parties bid for ${shortName(deal.pm_target)}`;
  } else {
    headline = `How the ${shortName(deal.pm_target)} deal came together`;
  }

  // subtitle
  const dom = view.domains;
  const anyRatio = view.priceSteps.some((s) => s.label && /x/.test(s.label));
  const subtitle = dom
    ? `${anyRatio ? 'Offer value per share' : 'Per-share offer value'}, ${fmtMonthYear(dom.process[0])}–${fmtMonthYear(dom.process[1])}`
    : 'Offer value per share';

  // source line from the primary filing
  const primary = [...(filings || [])].sort((a, b) => (b.filing_date || '').localeCompare(a.filing_date || ''))[0];
  const source = primary
    ? {
        text: `Source: ${primary.form_type} filed ${fmtShort(primary.filing_date)} ${String(primary.filing_date || '').slice(0, 4)} · SEC EDGAR`,
        url: primary.primary_document_url,
      }
    : { text: 'Source: no filing ingested yet', url: null };

  // 2-4 callouts: signing/announcement, largest price step, first outreach,
  // first exclusivity/pause
  const callouts = [];
  const sign = view.milestones.find((m) => m.label === 'signing') || view.milestones.find((m) => m.label === 'announcement');
  const first = view.milestones.find((m) => m.label === 'first outreach');
  if (first) callouts.push({ date: first.date, text: `${fmtShort(first.date)} — first outreach`, eventId: first.eventId });
  let biggest = null;
  for (let i = 1; i < steps.length; i++) {
    const delta = steps[i].value - steps[i - 1].value;
    if (!biggest || Math.abs(delta) > Math.abs(biggest.delta)) biggest = { ...steps[i], delta };
  }
  if (biggest && Math.abs(biggest.delta) > 0) {
    const dir = biggest.delta > 0 ? 'raises to' : 'cuts to';
    callouts.push({
      date: biggest.date,
      text: `${fmtShort(biggest.date)} — ${shortName(biggest.bidder)} ${dir} ${biggest.label}`,
      eventId: biggest.eventId,
    });
  }
  const tint = (view.tints || [])[0];
  if (tint) {
    callouts.push({
      date: tint.start,
      text: `${fmtShort(tint.start)} — ${tint.label.toLowerCase()}${tint.openEnded ? ' (no end extracted)' : ''}`,
      eventId: tint.eventId,
    });
  }
  if (sign) {
    callouts.push({
      date: sign.date,
      text: `${fmtShort(sign.date)} — ${sign.label === 'signing' ? 'agreement signed' : 'deal announced'}${finalStep && finalStep.label ? ` at ${finalStep.label}` : ''}`,
      eventId: sign.eventId,
    });
  }
  callouts.sort((a, b) => a.date.localeCompare(b.date));

  return { headline, subtitle, source, callouts: callouts.slice(0, 4) };
}

/* ---------------- header strip / process shape ---------------- */

function structureLabel(priceTerms, filings) {
  if (priceTerms) {
    const cash = Number(priceTerms.per_share_cash) > 0;
    const stock = Number(priceTerms.per_share_stock_ratio) > 0;
    const cvr = Boolean(priceTerms.cvr_present);
    const base = cash && stock ? 'Cash + stock' : stock ? 'Stock-for-stock' : cash ? 'All cash' : null;
    if (base) return cvr ? `${base} + CVR` : base;
    if (cvr) return 'Includes CVR';
  }
  if ((filings || []).some((f) => f.form_type.startsWith('S-4'))) return 'Stock-for-stock';
  return null;
}

function headerStats(bundle, view) {
  const { deal, events, terminationFees, priceTerms, filings } = bundle;
  const verified = events.filter((e) => e.hallucination_check_passed).length;

  const priced = view.priceSteps.filter((s) => !s.final);
  const finalStep = view.priceSteps.filter((s) => s.final).slice(-1)[0] || priced.slice(-1)[0] || null;
  const firstPrice = priced.length ? priced[0].label : null;
  const finalPrice = finalStep ? finalStep.label : null;

  const fees = (terminationFees || []).filter((f) => f.direction === 'target_pays' && f.amount_usd);
  const eventById = new Map(events.map((e) => [e.id, e]));
  const feeDate = (f) => {
    const e = f.source_event_id ? eventById.get(f.source_event_id) : null;
    return e && e.date_start ? e.date_start : '9999';
  };
  const fmtMoney = (n) => {
    const v = Number(n);
    if (v >= 1e9) return `$${(v / 1e9).toFixed(v >= 10e9 ? 0 : 1)}bn`;
    if (v >= 1e6) return `$${Math.round(v / 1e6)}m`;
    return `$${v.toLocaleString()}`;
  };
  const dealValue = bundle.dealValueUsd || null;
  const feeLabel = (f) => {
    if (!f) return null;
    const pct = dealValue
      ? ` (${((Number(f.amount_usd) / dealValue) * 100).toFixed(1)}% of deal)`
      : f.amount_pct_of_equity
        ? ` (${f.amount_pct_of_equity}%)`
        : '';
    return `${fmtMoney(f.amount_usd)}${pct}`;
  };
  const feeFirstFinal = (list) => {
    const dated = [...list].sort((a, b) => feeDate(a).localeCompare(feeDate(b)));
    if (!dated.length) return { first: null, final: null };
    return { first: dated[0], final: dated[dated.length - 1] };
  };
  const targetFees = feeFirstFinal(fees);
  const reverseFees = feeFirstFinal(
    (terminationFees || []).filter((f) => f.direction === 'buyer_pays' && f.amount_usd)
  );

  const numsDiffer =
    firstPrice && finalPrice && parseFloat(firstPrice.replace(/[$x]/g, '')) !== parseFloat(finalPrice.replace(/[$x]/g, ''));

  const realBidders = view.bidders.filter((b) => b.madeBid);

  return {
    target: deal.pm_target,
    acquirer: deal.pm_acquirer,
    announceDate: deal.pm_announce_date,
    structure: structureLabel(priceTerms, filings),
    firstPrice,
    finalPrice,
    bump: firstPrice && finalPrice && firstPrice !== finalPrice && numsDiffer ? `${firstPrice} → ${finalPrice}` : null,
    dealValue: dealValue ? fmtMoney(dealValue) : null,
    terminationFee: feeLabel(targetFees.final),
    terminationFeeFirst:
      targetFees.first && targetFees.first !== targetFees.final ? feeLabel(targetFees.first) : null,
    reverseFee: feeLabel(reverseFees.final),
    reverseFeeFirst:
      reverseFees.first && reverseFees.first !== reverseFees.final ? feeLabel(reverseFees.first) : null,
    formTypes: [...new Set((filings || []).map((f) => f.form_type))],
    eventCount: events.length,
    verifiedPct: events.length ? Math.round((verified / events.length) * 100) : null,
    bidderCount: realBidders.length,
    contactedCount: view.bidders.length,
    priceMoves: priced.length,
  };
}

function processShape(view, events) {
  const dated = events.filter((e) => e.date_start).sort((a, b) => a.date_start.localeCompare(b.date_start));
  if (!dated.length) return null;
  const first = view.milestones.find((m) => m.label === 'first outreach');
  const sign = view.milestones.find((m) => m.label === 'signing') || view.milestones.find((m) => m.label === 'announcement');
  const fmt = (ms) => new Date(ms).toISOString().slice(0, 10);
  return {
    durationDays: first && sign ? Math.round((Date.parse(sign.date) - Date.parse(first.date)) / DAY) : null,
    firstContact: first ? first.date : dated[0].date_start,
    signing: sign ? sign.date : null,
    bidderCount: view.bidders.filter((b) => b.madeBid).length,
    priceMoves: view.priceSteps.filter((s) => !s.final).length,
    // Same definition as the chart's default brush selection (PLAN #6 honesty:
    // the "129 days" and the window must describe the same thing).
    processWindow: view.domains ? [fmt(view.domains.process[0]), fmt(view.domains.process[1])] : null,
    eventSpan: [dated[0].date_start, dated[dated.length - 1].date_start],
  };
}

/* ---------------- storyline staleness ---------------- */

/**
 * Distinguish "rules ran and none matched" from "extraction refreshed but
 * rules have not re-run" (PLAN #6: name WHY).
 */
function storylinesFreshness(deal, events) {
  const lastRun = deal.storylines_last_run_at ? Date.parse(deal.storylines_last_run_at) : null;
  const latestExtraction = events.reduce((max, e) => {
    const t = e.created_at ? Date.parse(e.created_at) : null;
    return t && t > max ? t : max;
  }, 0);
  if (!lastRun) return 'never_ran';
  if (latestExtraction && latestExtraction > lastRun) return 'stale';
  return 'fresh';
}

/* ---------------- conflicts tab: per-advisor coverage ---------------- */

const ADVISOR_ROLES = new Set(['target_financial_advisor', 'bidder_financial_advisor']);
const COUNSEL_ROLES = new Set([
  'target_legal_counsel',
  'bidder_legal_counsel',
  'target_specialty_counsel',
  'bidder_specialty_counsel',
  'target_regular_counsel',
  'bidder_regular_counsel',
  'conflicts_counsel',
]);

/**
 * Per-advisor conflict coverage: every advisor/counsel engaged on the deal
 * gets an explicit state — letter / conflict (cleared or not) / clearance /
 * or a named "nothing on record" line. Absence is information.
 */
function buildAdvisorCoverage(bundle) {
  const { events, relationships } = bundle;
  const advisors = new Map(); // actorId -> record

  for (const e of events) {
    for (const ea of e.event_actors || []) {
      if (!ea.actor) continue;
      const isFA = ADVISOR_ROLES.has(ea.role);
      const isCounsel = COUNSEL_ROLES.has(ea.role);
      if (!isFA && !isCounsel) continue;
      let rec = advisors.get(ea.actor.id);
      if (!rec) {
        rec = {
          actor: ea.actor,
          kind: isFA ? 'financial_advisor' : 'counsel',
          roles: new Set(),
          notes: new Set(),
          letters: [],
          conflictsDisclosed: [],
          conflictsCleared: [],
          engagements: [],
          relationships: [],
        };
        advisors.set(ea.actor.id, rec);
      }
      rec.roles.add(ea.role);
      if (ea.role_notes) rec.notes.add(ea.role_notes);
      if (e.event_type.endsWith('disclosure_letter_delivered')) rec.letters.push(e);
      else if (e.event_type.endsWith('conflict_disclosed')) rec.conflictsDisclosed.push(e);
      else if (e.event_type.endsWith('conflict_cleared')) rec.conflictsCleared.push(e);
      else if (e.event_type.endsWith('_engaged')) rec.engagements.push(e);
    }
  }

  for (const r of relationships || []) {
    for (const id of [r.actor_a_id, r.actor_b_id]) {
      if (advisors.has(id)) advisors.get(id).relationships.push(r);
    }
  }

  // Merge name variants of the same firm for display ("Paul, Weiss" ==
  // "Paul, Weiss, Rifkind, Wharton & Garrison LLP"); the canonical merge in
  // the actors table is the data pipeline's job — this is display-only.
  const merged = new Map(); // firmKey -> rec
  for (const rec of advisors.values()) {
    const key = `${rec.kind}:${firmKey(rec.actor.canonical_name)}`;
    const prev = merged.get(key);
    if (!prev) {
      merged.set(key, rec);
      continue;
    }
    // keep the longest (most formal) name as display
    if (rec.actor.canonical_name.length > prev.actor.canonical_name.length) prev.actor = rec.actor;
    for (const r of rec.roles) prev.roles.add(r);
    for (const n of rec.notes) prev.notes.add(n);
    prev.letters.push(...rec.letters);
    prev.conflictsDisclosed.push(...rec.conflictsDisclosed);
    prev.conflictsCleared.push(...rec.conflictsCleared);
    prev.engagements.push(...rec.engagements);
    prev.relationships.push(...rec.relationships);
  }

  return [...merged.values()].map((rec) => {
    let state;
    if (rec.conflictsDisclosed.length && rec.conflictsCleared.length) state = 'conflict_cleared';
    else if (rec.conflictsDisclosed.length) state = 'conflict_uncleared';
    else if (rec.letters.length) state = 'letter';
    else if (rec.conflictsCleared.length) state = 'clearance';
    else state = 'nothing_on_record';
    const dedupe = (arr) => [...new Map(arr.map((e) => [e.id, e])).values()];
    return {
      ...rec,
      roles: [...rec.roles],
      notes: [...rec.notes],
      letters: dedupe(rec.letters),
      conflictsDisclosed: dedupe(rec.conflictsDisclosed),
      conflictsCleared: dedupe(rec.conflictsCleared),
      engagements: dedupe(rec.engagements),
      state,
    };
  });
}

const DIRECTOR_TYPES = new Set([
  'director_conflict_disclosed',
  'director_conflict_cleared',
  'director_recusal',
  'director_ownership_disclosed',
  'family_member_relationship_disclosed',
  'management_side_agreement_signed',
  'contingent_payout_disclosed',
  '280g_analysis_delivered',
]);

function buildConflicts(bundle) {
  const sortByDate = (a, b) => (a.date_start || '9999').localeCompare(b.date_start || '9999');
  return {
    coverage: buildAdvisorCoverage(bundle),
    directors: bundle.events.filter((e) => DIRECTOR_TYPES.has(e.event_type)).sort(sortByDate),
    relationships: bundle.relationships || [],
  };
}

/* ---------------- documentation tab ---------------- */

const DOC_GROUP_ORDER = ['Merger agreement drafts', 'NDAs', 'Exclusivity', 'Disclosure letters', 'Other documents'];

function docGroup(kind) {
  if (kind === 'Draft exchange' || kind === 'Merger agreement') return 'Merger agreement drafts';
  if (kind === 'NDA') return 'NDAs';
  if (kind === 'Exclusivity' || kind === 'Exclusivity end') return 'Exclusivity';
  if (kind === 'Disclosure letter') return 'Disclosure letters';
  return 'Other documents';
}

function buildDocumentation(events) {
  const groups = new Map();
  for (const e of events) {
    const kind = docKind(e);
    if (!kind) continue;
    const g = docGroup(kind);
    if (!groups.has(g)) groups.set(g, []);
    groups.get(g).push({ event: e, kind });
  }
  for (const list of groups.values()) {
    list.sort((a, b) => (a.event.date_start || '9999').localeCompare(b.event.date_start || '9999'));
  }
  return DOC_GROUP_ORDER.filter((g) => groups.has(g)).map((g) => ({ group: g, items: groups.get(g) }));
}

/* ---------------- parties tab: matrix (one column per bidder + target) ---------------- */

const MATRIX_ROWS = ['Financial advisors', 'Legal counsel', 'Key people', 'Shareholders', 'Board & committee'];

/**
 * PM-style structured table: columns = target + each bidder entity; rows =
 * advisor/counsel/people/shareholders/board. Side attribution via
 * attributeSides (majority vote + affiliation override, conflicts flagged);
 * buy-side actors are assigned to a specific bidder column via affiliation,
 * name/notes mention, then dominant co-occurrence. Ambiguity goes to an
 * explicit "Buy side (unassigned)" column rather than being guessed.
 */
function buildPartiesMatrix(bundle, view) {
  const affiliations = new Map(Object.entries(view.affiliations || {}));
  const sides = attributeSides(bundle.events, affiliations);
  const owners = collectOwnerNames(bundle.events, [bundle.deal.pm_target, bundle.deal.pm_acquirer]);
  const isEnt = (a) => isEntityWithOwners(a, owners);

  const bidderCols = view.bidders.map((b) => ({
    id: b.id,
    name: b.name,
    isWinner: b.isWinner,
    madeBid: b.madeBid,
    pseudonym: b.pseudonym,
  }));
  const colIds = new Set(['target', 'unassigned', ...bidderCols.map((c) => c.id)]);

  // co-occurrence with bidder entities for buy-side column assignment
  const co = new Map();
  for (const e of bundle.events) {
    const bidderIds = eventBidderEntityIds(e, affiliations).filter((id) => colIds.has(id));
    if (!bidderIds.length) continue;
    for (const ea of e.event_actors || []) {
      if (!ea.actor) continue;
      const m = co.get(ea.actor.id) || new Map();
      for (const bid of bidderIds) if (bid !== ea.actor.id) m.set(bid, (m.get(bid) || 0) + 1);
      co.set(ea.actor.id, m);
    }
  }
  const bidderToken = new Map(
    bidderCols.map((c) => [c.id, c.pseudonym ? c.name : c.name.split(/[\s,]+/).find((w) => w.length > 3) || c.name])
  );

  const assignColumn = (rec) => {
    if (colIds.has(rec.actor.id)) return rec.actor.id; // the bidder entity itself
    const aff = affiliations.get(rec.actor.id);
    if (aff && colIds.has(aff)) return aff;
    if (rec.side === 'target') return 'target';
    if (rec.side !== 'buyer') return null; // "other" bucket
    for (const [bid, token] of bidderToken) {
      if (rec.actor.canonical_name.includes(token) || rec.notes.some((n) => n && n.includes(token))) return bid;
    }
    const m = co.get(rec.actor.id);
    if (m && m.size) {
      const ranked = [...m.entries()].sort((a, b) => b[1] - a[1]);
      if (ranked.length === 1 || ranked[0][1] >= 2 * ranked[1][1]) return ranked[0][0];
    }
    return 'unassigned';
  };

  const rowFor = (rec) => {
    if (rec.roles.some((r) => ADVISOR_ROLES.has(r))) return 'Financial advisors';
    if (rec.roles.some((r) => COUNSEL_ROLES.has(r) || r.endsWith('_accountant'))) return 'Legal counsel';
    if (rec.roles.some((r) => /shareholder/.test(r))) return 'Shareholders';
    if (rec.roles.some((r) => ['director', 'special_committee_member'].includes(r))) return 'Board & committee';
    if (!isEnt(rec.actor) || rec.roles.includes('management')) return 'Key people';
    return null;
  };

  const cells = {}; // `${row}|${col}` -> entries
  const other = [];
  const principalIds = new Set(bidderCols.map((c) => c.id));
  for (const rec of sides.values()) {
    const col = assignColumn(rec);
    if (col === null) {
      other.push({ ...rec, isEntity: isEnt(rec.actor) });
      continue;
    }
    if (principalIds.has(rec.actor.id)) continue; // the column header itself
    const row = rowFor(rec);
    if (!row) continue;
    const key = `${row}|${col}`;
    (cells[key] = cells[key] || []).push({
      actorId: rec.actor.id,
      name: rec.actor.canonical_name,
      pseudonym: Boolean(rec.actor.is_pseudonym),
      conflict: rec.conflict,
      notes: rec.notes.slice(0, 2),
      votes: rec.votes,
    });
  }

  // display-merge advisor/counsel firm variants within each cell
  for (const key of Object.keys(cells)) {
    if (!key.startsWith('Financial advisors') && !key.startsWith('Legal counsel')) continue;
    const seen = new Map();
    for (const entry of cells[key]) {
      const fk = firmKey(entry.name);
      const prev = seen.get(fk);
      if (!prev) seen.set(fk, entry);
      else {
        if (entry.name.length > prev.name.length) prev.name = entry.name;
        prev.conflict = prev.conflict || entry.conflict;
        prev.notes = [...new Set([...prev.notes, ...entry.notes])].slice(0, 2);
      }
    }
    cells[key] = [...seen.values()];
  }
  for (const key of Object.keys(cells)) {
    cells[key].sort((a, b) => a.name.localeCompare(b.name));
  }

  const hasUnassigned = Object.keys(cells).some((k) => k.endsWith('|unassigned'));
  const columns = [
    { id: 'target', name: bundle.deal.pm_target, kind: 'target' },
    ...bidderCols.map((c) => ({ ...c, kind: 'bidder' })),
    ...(hasUnassigned ? [{ id: 'unassigned', name: 'Buy side (unassigned)', kind: 'unassigned' }] : []),
  ];
  const rows = MATRIX_ROWS.filter((r) => columns.some((c) => (cells[`${r}|${c.id}`] || []).length));

  return { columns, rows, cells, other };
}

/* ---------------- key terms tab ---------------- */

function buildKeyTermsRows(bundle) {
  const rows = [];
  for (const e of bundle.events) {
    const kind = bidKind(e);
    if (kind === 'priced') {
      const sc = structuredBidComponents(e);
      rows.push({
        date: e.date_start,
        term: 'Offer price',
        value: sc ? sc.label + (sc.cvrLabel ? ` ${sc.cvrLabel}` : '') : extractBidPrice(e.verbatim_span),
        eventId: e.id,
        span: e.verbatim_span,
        unverified: !e.hallucination_check_passed,
      });
    } else if (kind === 'nonspecific') {
      rows.push({
        date: e.date_start,
        term: 'Counterbid (no number)',
        value: 'indicated willingness to improve',
        eventId: e.id,
        span: e.verbatim_span,
        unverified: !e.hallucination_check_passed,
      });
    }
    if (
      e.event_type === 'exclusivity_granted' ||
      e.event_type === 'exclusivity_requested' ||
      e.event_type === 'exclusivity_terminated'
    ) {
      rows.push({
        date: e.date_start,
        term:
          e.event_type === 'exclusivity_granted'
            ? 'Exclusivity granted'
            : e.event_type === 'exclusivity_requested'
              ? 'Exclusivity requested'
              : 'Exclusivity ended',
        value: null,
        eventId: e.id,
        span: e.verbatim_span,
        unverified: !e.hallucination_check_passed,
      });
    } else if (EXCL_REQUEST_RE.test(e.verbatim_span || '')) {
      rows.push({
        date: e.date_start,
        term: 'Exclusivity requested',
        value: null,
        eventId: e.id,
        span: e.verbatim_span,
        unverified: !e.hallucination_check_passed,
      });
    }
  }
  for (const f of bundle.terminationFees || []) {
    rows.push({
      date: null,
      term: `Termination fee (${String(f.direction || '').replace('_', ' ')}, ${f.tier})`,
      value: f.amount_usd
        ? `$${Number(f.amount_usd).toLocaleString()}${f.amount_pct_of_equity ? ` (${f.amount_pct_of_equity}%)` : ''}`
        : f.amount_pct_of_equity
          ? `${f.amount_pct_of_equity}%`
          : null,
      eventId: f.source_event_id,
      span: f.verbatim_span,
      unverified: false,
    });
  }
  rows.sort((a, b) => (a.date || '9999').localeCompare(b.date || '9999'));
  return rows;
}

module.exports = {
  extractPrice,
  extractBidPrice,
  parseBidComponents,
  structuredBidComponents,
  hasStructuredPricing,
  priceValue,
  bidKind,
  docKind,
  eventTags,
  computeDomains,
  eventBidderEntityIds,
  buildBidders,
  buildPriceSeries,
  flattenPriceSteps,
  buildTints,
  buildMilestones,
  buildDealView,
  buildChartStory,
  structureLabel,
  headerStats,
  processShape,
  storylinesFreshness,
  buildAdvisorCoverage,
  buildConflicts,
  buildDocumentation,
  buildPartiesMatrix,
  buildKeyTermsRows,
};
