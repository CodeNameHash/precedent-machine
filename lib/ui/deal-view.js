// WP6 deal-view model (definitive two-chart spec): per-bidder stepped price
// series, tag-driven event strip, brush domains, background tints, milestone
// verticals, plus tab builders (key terms, conflicts coverage, documentation,
// side attribution). Pure functions — tested in tests/ui-deal-view.test.js.

const { isEntity, resolveAffiliations, attributeSides } = require('./affiliation');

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

const BID_EVENT_TYPES = new Set(['indication_received']);
const BID_CONTEXT_TYPES = new Set([
  'outreach_by_bidder',
  'outreach_by_target',
  'negotiation_meeting',
  'board_meeting',
  'special_committee_meeting',
]);

/** 'priced' | 'nonspecific' | null */
function bidKind(event) {
  const span = event.verbatim_span || '';
  const price = extractPrice(span);
  if (BID_EVENT_TYPES.has(event.event_type)) return price ? 'priced' : 'nonspecific';
  if (BID_CONTEXT_TYPES.has(event.event_type)) {
    if (price && BID_LANGUAGE_RE.test(span)) return 'priced';
    if (NONSPECIFIC_BID_RE.test(span)) return 'nonspecific';
  }
  return null;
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
const TERM_TYPES = new Set(['exclusivity_granted', 'exclusivity_terminated']);

/** All category tags for an event. Shapes/strip filtering key off these. */
function eventTags(event, { firstOutreachId = null, termEventIds = new Set() } = {}) {
  const tags = new Set();
  if (MILESTONE_TYPES.has(event.event_type) || event.id === firstOutreachId) tags.add('milestone');
  if (docKind(event)) tags.add('doc');
  if (CONFLICT_FAMILY.has(event.event_type)) tags.add('conflict');
  if (bidKind(event)) tags.add('bid');
  if (bidKind(event) || TERM_TYPES.has(event.event_type) || termEventIds.has(event.id)) tags.add('term');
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
    const nameWords = rec.actor.canonical_name.toLowerCase().split(/[\s,]+/);
    // The target is never its own bidder — a stray role='bidder' attribution
    // on the target entity is extraction noise, not a participation band.
    if (targetName && nameWords.some((w) => w.length > 3 && targetName.includes(w))) continue;
    const isWinner = Boolean(acquirerName && nameWords.some((w) => w.length > 3 && acquirerName.includes(w)));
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
    const entityIds = eventBidderEntityIds(e, affiliations).filter((id) => byEntity.has(id));
    if (!entityIds.length) continue;
    const label = extractPrice(e.verbatim_span);
    for (const id of entityIds) {
      series.get(id).push({
        date: e.date_start,
        ms: Date.parse(e.date_start),
        kind: kind === 'priced' && label ? 'priced' : 'nonspec',
        label: kind === 'priced' ? label : null,
        value: kind === 'priced' ? priceValue(label) : null,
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
    const mix = [];
    if (priceTerms.per_share_cash) mix.push(`$${Number(priceTerms.per_share_cash).toFixed(2)}`);
    if (priceTerms.per_share_stock_ratio) mix.push(`${Number(priceTerms.per_share_stock_ratio)}x stock`);
    if (priceTerms.cvr_present) mix.push('+CVR');
    if (mix.length) {
      series.get(winner.id).push({
        date: announceIso,
        ms: Date.parse(announceIso),
        kind: 'final',
        label: mix.join(' '),
        value: priceTerms.per_share_cash ? Number(priceTerms.per_share_cash) : null,
        eventId: signing ? signing.id : null,
        unverified: false,
        summary: 'Signed terms (price_terms)',
      });
    }
  }

  return bidders
    .map((b) => ({
      bidder: b,
      points: series
        .get(b.id)
        .sort((a, x) => a.ms - x.ms)
        .filter((p, i, arr) => i === 0 || p.eventId !== arr[i - 1].eventId || p.kind !== arr[i - 1].kind),
    }))
    .filter((s) => s.points.length > 0);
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
  const affiliations = resolveAffiliations(events, bundle.relationships || [], bundle.actorsById || {});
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

  return {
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
}

/* ---------------- header strip / process shape ---------------- */

function structureLabel(priceTerms, filings) {
  if (priceTerms) {
    const cash = Number(priceTerms.per_share_cash) > 0;
    const stock = Number(priceTerms.per_share_stock_ratio) > 0;
    if (cash && stock) return 'Cash + stock';
    if (stock) return 'Stock-for-stock';
    if (cash) return 'All cash';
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
  const headlineFee = fees.sort((a, b) => Number(b.amount_usd) - Number(a.amount_usd))[0] || null;
  const reverse =
    (terminationFees || [])
      .filter((f) => f.direction === 'buyer_pays' && f.amount_usd)
      .sort((a, b) => Number(b.amount_usd) - Number(a.amount_usd))[0] || null;

  const advisorNames = (side) => {
    const names = new Set();
    for (const e of events) {
      for (const ea of e.event_actors || []) {
        if (ea.role === `${side}_financial_advisor` && ea.actor) names.add(ea.actor.canonical_name);
      }
    }
    return [...names];
  };

  const numsDiffer =
    firstPrice && finalPrice && parseFloat(firstPrice.replace(/[$x]/g, '')) !== parseFloat(finalPrice.replace(/[$x]/g, ''));

  return {
    target: deal.pm_target,
    acquirer: deal.pm_acquirer,
    announceDate: deal.pm_announce_date,
    structure: structureLabel(priceTerms, filings),
    firstPrice,
    finalPrice,
    bump: firstPrice && finalPrice && firstPrice !== finalPrice && numsDiffer ? `${firstPrice} → ${finalPrice}` : null,
    terminationFee: headlineFee
      ? `$${Number(headlineFee.amount_usd).toLocaleString()}${headlineFee.amount_pct_of_equity ? ` (${headlineFee.amount_pct_of_equity}%)` : ''}`
      : null,
    reverseFee: reverse ? `$${Number(reverse.amount_usd).toLocaleString()}` : null,
    targetAdvisors: advisorNames('target'),
    bidderAdvisors: advisorNames('bidder'),
    formTypes: [...new Set((filings || []).map((f) => f.form_type))],
    eventCount: events.length,
    verifiedPct: events.length ? Math.round((verified / events.length) * 100) : null,
    bidderCount: view.bidders.length,
    priceMoves: priced.length,
  };
}

function processShape(view, events) {
  const dated = events.filter((e) => e.date_start).sort((a, b) => a.date_start.localeCompare(b.date_start));
  if (!dated.length) return null;
  const first = view.milestones.find((m) => m.label === 'first outreach');
  const sign = view.milestones.find((m) => m.label === 'signing') || view.milestones.find((m) => m.label === 'announcement');
  return {
    durationDays: first && sign ? Math.round((Date.parse(sign.date) - Date.parse(first.date)) / DAY) : null,
    firstContact: first ? first.date : dated[0].date_start,
    signing: sign ? sign.date : null,
    bidderCount: view.bidders.length,
    priceMoves: view.priceSteps.filter((s) => !s.final).length,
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

  return [...advisors.values()].map((rec) => {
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

/* ---------------- parties tab ---------------- */

/**
 * Two-column split. Rubric: attributeSides() majority vote over event_actors
 * roles (target-prefixed → target, bidder-prefixed + financing → buyer,
 * board/mgmt → target),
 * with affiliation override and conflicts flagged. Entities separate from
 * people; affiliated people list under their entity.
 */
function buildPartiesView(bundle, view) {
  const affiliations = new Map(Object.entries(view.affiliations || {}));
  const sides = attributeSides(bundle.events, affiliations);

  const columns = { target: { advisors: [], people: [], entities: [] }, buyer: { advisors: [], people: [], entities: [] }, other: { advisors: [], people: [], entities: [] } };
  for (const rec of sides.values()) {
    const col = columns[rec.side] || columns.other;
    const isAdvisor = rec.roles.some((r) => ADVISOR_ROLES.has(r) || COUNSEL_ROLES.has(r) || r.endsWith('_accountant'));
    const entity = isEntity(rec.actor);
    const enriched = {
      ...rec,
      affiliatedWith: affiliations.get(rec.actor.id) || null,
      isEntity: entity,
    };
    if (isAdvisor) col.advisors.push(enriched);
    else if (entity) col.entities.push(enriched);
    else col.people.push(enriched);
  }
  for (const col of Object.values(columns)) {
    for (const k of ['advisors', 'people', 'entities']) {
      col[k].sort((a, b) => a.actor.canonical_name.localeCompare(b.actor.canonical_name));
    }
  }
  return { columns, sides: Object.fromEntries([...sides.entries()].map(([k, v]) => [k, v.side])) };
}

/* ---------------- key terms tab ---------------- */

function buildKeyTermsRows(bundle) {
  const rows = [];
  for (const e of bundle.events) {
    const kind = bidKind(e);
    if (kind === 'priced') {
      rows.push({
        date: e.date_start,
        term: 'Offer price',
        value: extractPrice(e.verbatim_span),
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
    if (e.event_type === 'exclusivity_granted' || e.event_type === 'exclusivity_terminated') {
      rows.push({
        date: e.date_start,
        term: e.event_type === 'exclusivity_granted' ? 'Exclusivity granted' : 'Exclusivity ended',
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
  structureLabel,
  headerStats,
  processShape,
  storylinesFreshness,
  buildAdvisorCoverage,
  buildConflicts,
  buildDocumentation,
  buildPartiesView,
  buildKeyTermsRows,
};
