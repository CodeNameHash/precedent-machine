// Merger Brief adapter — the LIVE v5 ledger in the shape components/merger/*
// already renders.
//
// Why this module exists (Ben, 2026-07-26, caught live): commit ab3d787 lifted
// production's Merger Brief onto /storylines/deals/[dealId] but fed it
// getDealObject() from exports/deal-objects.json — a static export produced by
// the OLD pre-rebuild pipeline (occurrences/events/date_resolutions). So the
// page had production's look with pre-rebuild data: a review tray full of dead
// workflow state, and a target-paid dividend rendered as if it were an offer
// price. This module rebuilds the SAME consumer shape from L2/D-layer rows
// only — actions, action_participants, actors, positions,
// consideration_packages, deal_facts, tracks/track_phases/deal_phases,
// agreements/agreement_versions, holdings, interests — so the layout is
// untouched and the data is the live ledger.
//
// Rules honoured here:
//  - IV.5 rule 2: no invented prose. Every title is `action_types.display_label`
//    (the signed vocabulary's own label, read from the DB — Principle 7: this
//    module never mints an action type or a label of its own) optionally
//    prefixed with a stored actor canonical_name. Every description is either a
//    deterministic render of typed consideration-component fields or a verbatim
//    span excerpt. Nothing is paraphrased.
//  - Prices come from consideration_packages/positions value structs. A
//    target-paid dividend (form special_dividend, payer target) is NEVER a
//    point on the acquirer's offer series and never `event.price`; it is named
//    as a dividend in the event's own consideration line. The old chart had no
//    "dividend series" concept, so none is invented.
//  - Fields the v5 ledger genuinely does not carry (premium, unaffected price,
//    enterprise value, tickers, per-bidder advisor attribution) are emitted as
//    null with a `_provenance` nullReason, so components/merger/TabPlaceholder
//    and the "—" states say what is missing. Nothing is ever backfilled from
//    exports/deal-objects.json.
//
// Read-only: this module only ever GETs, through lib/server/rest-client.js.

'use strict';

const { getServerClient } = require('./data-layer');
const { selectCurrentPackage } = require('../../components/storylines/deal/lib');
const { usd, usdMillions } = require('../ui/format');

const PM_DEAL_URL = 'https://precedent-machine.vercel.app/deals/';

/* ------------------------------- small helpers ----------------------------- */

const isLive = (r) => !r.superseded_at && !r.superseded_by_id;
/** interests/holdings/agreements carry only superseded_at (no _by_id column). */
const isCurrent = (r) => !r.superseded_at;

function inList(values) {
  const uniq = [...new Set(values.filter(Boolean).map(String))];
  return uniq.length ? `(${uniq.join(',')})` : null;
}

/** Humanise a snake_case vocabulary key. Only used when the DB has no label. */
function humanize(key) {
  if (!key) return null;
  const s = String(key).replace(/_/g, ' ');
  return s.charAt(0).toUpperCase() + s.slice(1);
}

function excerpt(text, max = 220) {
  const s = String(text || '').trim().replace(/\s+/g, ' ');
  if (!s) return null;
  return s.length <= max ? s : `${s.slice(0, max - 1)}…`;
}

/** Aggregate-magnitude dollars: 2e9 -> "$2.00B", 2.52e8 -> "$252M". */
function usdScaled(n) {
  if (n === null || n === undefined || !Number.isFinite(Number(n))) return null;
  const v = Number(n);
  if (Math.abs(v) >= 1e9) return `$${(v / 1e9).toFixed(2)}B`;
  if (Math.abs(v) >= 1e6) return usdMillions(v / 1e6);
  return usd(v);
}

/** A per-share amount is a per-share amount: aggregates are orders of magnitude out. */
const PER_SHARE_CEILING = 1e6;

/* ------------------------------- vocabulary -------------------------------- */

// categories used by components/merger/categories.js: bid | exclusivity |
// board | document | conflict | other. Mapped off action_types.family (the
// signed vocabulary's own grouping) — never off a hand-listed action_type set.
const FAMILY_CATEGORY = {
  F2: 'bid', // IOIs & bids
  F4: 'exclusivity',
  F7: 'board', // Board & committee
  F8: 'conflict', // Advisors & conflicts
  F12: 'document', // Documentation, execution & announcement
  F16: 'conflict', // Shareholders, activists & interests
};

const COMPONENT_FORM_LABEL = {
  cash: 'cash',
  stock: 'stock',
  cvr: 'CVR',
  special_dividend: 'special dividend',
  earnout: 'earnout',
  milestone: 'milestone payment',
  preferred_stock: 'preferred stock',
  rollover_equity: 'rollover equity',
};

const AGREEMENT_TYPE_LABEL = {
  nda: 'NDA',
  merger_agreement: 'Merger Agreement',
  exclusivity: 'Exclusivity Agreement',
  voting_support: 'Voting & Support Agreement',
  cvr_agreement: 'CVR Agreement',
  other: 'Other agreement',
};

const VERSION_KIND_LABEL = {
  initial_draft: 'Initial draft',
  markup: 'Mark-up',
  revised_draft: 'Revised draft',
  execution: 'Execution version',
  unknown: 'Version',
};

const HOLDER_KINDS = new Set(['institutional', 'founder', 'activist', 'sponsor', 'insider', 'other']);

/** Action types whose package is a bid ON the record (feeds bidHistory/chart). */
const PROPOSAL_FAMILIES = new Set(['F2']); // ioi_submitted, counterproposal_made, bid_withdrawn
const PROPOSAL_EXTRA_TYPES = new Set(['approach_made', 'match_right_exercised', 'retrade_attempted']);

const EXIT_TYPES = new Set(['discussions_terminated', 'party_withdrew_from_process', 'bid_withdrawn']);

/* ---------------------------- package price rules -------------------------- */

/** Firm (non-contingent) per-share components of a package. */
function firmPerShareComponents(pkg) {
  return (pkg.components || []).filter(
    (c) =>
      !c.range &&
      !c.contingency &&
      c.amount !== null &&
      c.amount !== undefined &&
      Number.isFinite(Number(c.amount)) &&
      Number(c.amount) < PER_SHARE_CEILING &&
      c.per_share_or_aggregate !== 'aggregate'
  );
}

/** The contingent (CVR/earnout) ceiling a package adds on top, or null. */
function contingentCeiling(pkg) {
  let high = null;
  for (const c of pkg.components || []) {
    const v = c.range && c.range.high !== null && c.range.high !== undefined ? Number(c.range.high) : null;
    if (v === null || !Number.isFinite(v) || v >= PER_SHARE_CEILING) continue;
    high = high === null ? v : Math.max(high, v);
  }
  return high;
}

/**
 * The package's per-share OFFER price, or null when the package is not an
 * offer price at all. A target-paid dividend (Novo's Metsera structures) is
 * consideration but not an acquirer offer price — it never joins the offer
 * series and never becomes `event.price` (Ben 2026-07-26).
 */
function offerPricePerShare(pkg) {
  const firm = firmPerShareComponents(pkg);
  if (!firm.length) return null;
  if (firm.some((c) => c.form === 'special_dividend' || c.payer === 'target')) return null;
  const headline = Number(pkg.headline_per_share);
  // A zero/negative headline is not an offer price — it is a package whose
  // firm components did not resolve to a figure. Rendering it as "$0.00" on
  // the offer series would assert a bid that was never made.
  if (!Number.isFinite(headline) || headline <= 0 || headline >= PER_SHARE_CEILING) return null;
  return headline;
}

/** Deterministic render of a package's components — typed fields only. */
function considerationLine(pkg) {
  const parts = [];
  for (const c of pkg.components || []) {
    const label = COMPONENT_FORM_LABEL[c.form] || String(c.form || '').replace(/_/g, ' ');
    const perShare = c.per_share_or_aggregate === 'aggregate' ? '' : '/share';
    if (c.range) {
      const high = c.range.high === null || c.range.high === undefined ? null : Number(c.range.high);
      const shown = high !== null && high >= PER_SHARE_CEILING ? usdScaled(high) : usd(high);
      parts.push(`${label} up to ${shown}${high !== null && high < PER_SHARE_CEILING ? perShare : ''}`);
      continue;
    }
    const amount = c.amount === null || c.amount === undefined ? null : Number(c.amount);
    if (amount === null) continue;
    const big = amount >= PER_SHARE_CEILING;
    const shown = big ? usdScaled(amount) : usd(amount);
    const payer = c.payer === 'target' ? ' paid by the target' : '';
    parts.push(`${label} ${shown}${big ? '' : perShare}${payer}`);
  }
  return parts.length ? parts.join(' + ') : null;
}

/* ------------------------------ the pure builder ---------------------------- */

/**
 * Pure: v5 rows in, a components/merger/*-shaped deal object out. No DB
 * access, so the fixture-driven tests exercise exactly what the page renders.
 */
function buildMergerBrief(input) {
  const {
    deal,
    actions = [],
    participants = [],
    actorsById = new Map(),
    links = [],
    positions = [],
    packages = [],
    dealFacts = [],
    tracks = [],
    dealPhases = [],
    agreements = [],
    agreementVersions = [],
    holdings = [],
    interests = [],
    actionTypes = [],
  } = input;
  if (!deal) throw new Error('merger-brief-adapter: a deals_local row is required');

  const liveActions = actions.filter(isLive);
  const livePositions = positions.filter(isCurrent);
  const livePackages = packages.filter(isLive);
  const liveAgreements = agreements.filter(isCurrent);
  const liveHoldings = holdings.filter(isCurrent);
  const liveInterests = interests.filter(isCurrent);
  const liveTracks = tracks.filter(isLive);

  const labelByType = new Map(actionTypes.map((t) => [t.key, t.display_label]));
  const familyByType = new Map(actionTypes.map((t) => [t.key, t.family]));
  const actionById = new Map(liveActions.map((a) => [a.id, a]));
  const positionById = new Map(livePositions.map((p) => [p.id, p]));

  const name = (id) => {
    const a = id && actorsById.get(id);
    return a && a.canonical_name ? a.canonical_name : null;
  };

  /* -- participants indexed per action ------------------------------------- */
  const partsByAction = new Map();
  for (const p of participants) {
    if (!partsByAction.has(p.action_id)) partsByAction.set(p.action_id, []);
    partsByAction.get(p.action_id).push(p);
  }
  const sideActor = (actionId, side, roles) => {
    for (const p of partsByAction.get(actionId) || []) {
      if (p.side !== side) continue;
      if (roles && !roles.includes(p.role)) continue;
      const n = name(p.party_id);
      if (n) return { id: p.party_id, name: n };
    }
    return null;
  };
  /**
   * The party a title may name, or null. Deliberately conservative and free of
   * any dependence on row order: v5 records the bidder as role='actor' even on
   * a target board meeting (it is the subject under discussion), so
   *  - F7 (Board & committee) actions are never prefixed — "Board met" already
   *    names its actor;
   *  - every other action is prefixed only when the ledger records exactly ONE
   *    role='actor' participant. Two actors (e.g. the FTC and the bidder on a
   *    litigation row) means the acting party is ambiguous, so no name is
   *    asserted rather than picking one.
   */
  const titleActor = (actionId, family) => {
    if (family === 'F7') return null;
    const actorsOnAction = (partsByAction.get(actionId) || []).filter((p) => p.role === 'actor' && name(p.party_id));
    if (actorsOnAction.length !== 1) return null;
    return { id: actorsOnAction[0].party_id, name: name(actorsOnAction[0].party_id) };
  };
  /**
   * The bidder this action is about. A bid belongs to an entity, so a
   * company-type actor wins over an individual (v5 sometimes tags the
   * negotiating executive bidder-side alongside their employer); only if the
   * ledger records no bidder-side company do we fall back to whoever is there.
   */
  const bidderOf = (actionId) => {
    const candidates = (partsByAction.get(actionId) || []).filter((p) => p.side === 'bidder' && name(p.party_id));
    const rank = (p) => {
      const isCompany = (actorsById.get(p.party_id) || {}).actor_type === 'company' ? 0 : 1;
      const roleRank = p.role === 'actor' ? 0 : p.role === 'counterparty' ? 1 : 2;
      return isCompany * 10 + roleRank;
    };
    const best = candidates.slice().sort((a, b) => rank(a) - rank(b) || String(name(a.party_id)).localeCompare(String(name(b.party_id))))[0];
    return best ? { id: best.party_id, name: name(best.party_id) } : null;
  };

  /* -- packages indexed by their as_of action ------------------------------ */
  const packagesByAction = new Map();
  for (const pkg of livePackages) {
    if (!pkg.as_of_action_id) continue;
    if (!packagesByAction.has(pkg.as_of_action_id)) packagesByAction.set(pkg.as_of_action_id, []);
    packagesByAction.get(pkg.as_of_action_id).push(pkg);
  }
  /** The richest package on an action: prefer one that carries an offer price. */
  const headlinePackageFor = (actionId) => {
    const list = packagesByAction.get(actionId) || [];
    if (!list.length) return null;
    const priced = list.filter((p) => offerPricePerShare(p) !== null);
    const pool = priced.length ? priced : list;
    return pool.slice().sort((a, b) => (b.components || []).length - (a.components || []).length)[0];
  };

  /* -- retellings: action_links[link_type=retells] -------------------------- */
  const retellsByTarget = new Map();
  for (const l of links) {
    if (l.link_type !== 'retells' || !l.to_action_id) continue;
    if (!retellsByTarget.has(l.to_action_id)) retellsByTarget.set(l.to_action_id, []);
    retellsByTarget.get(l.to_action_id).push(l);
  }

  /* ------------------------------- events -------------------------------- */
  const eventOf = (a) => {
    const pkg = headlinePackageFor(a.id);
    const price = pkg ? offerPricePerShare(pkg) : null;
    const family = familyByType.get(a.action_type) || null;
    let category = 'other';
    if (price !== null || family === 'F2') category = 'bid';
    else if (FAMILY_CATEGORY[family]) category = FAMILY_CATEGORY[family];
    else if (a.agreement_type || a.document_stage) category = 'document';

    const label = labelByType.get(a.action_type) || humanize(a.action_type);
    const actor = titleActor(a.id, family);
    const title = actor ? `${actor.name} — ${label}` : label;

    const consideration = pkg ? considerationLine(pkg) : null;
    const span = a.verbatim_span || null;

    const ev = {
      id: a.id, // v5 actions.id — spot-checkable against the ledger
      actionType: a.action_type,
      date: a.occurred_on || null,
      dateKind: a.date_kind || null,
      category,
      title,
      description: consideration || excerpt(span),
      disclosure: span || '',
    };
    if (a.date_kind === 'interval') {
      ev.dateStart = a.date_lo || null;
      ev.dateEnd = a.date_hi || null;
    }
    if (a.date_method) ev.dateResolution = { method: a.date_method };
    if (price !== null) ev.price = price;
    const bidder = bidderOf(a.id);
    if (category === 'bid' && bidder) ev.bidder = bidder.name;

    const retells = retellsByTarget.get(a.id) || [];
    if (retells.length) {
      ev.retellings = retells.map((l) => {
        const from = actionById.get(l.from_action_id);
        return {
          mentionId: l.id,
          kind: 'retells',
          quote: from ? excerpt(from.verbatim_span, 300) : null,
          deepLink: null, // v5 has no per-span deep-link route on /storylines yet
        };
      });
    }
    return ev;
  };

  const dated = liveActions.filter((a) => a.occurred_on);
  const undated = liveActions.filter((a) => !a.occurred_on);
  const byOffset = (x, y) => (x.char_start ?? 0) - (y.char_start ?? 0);
  const events = [
    ...dated.slice().sort((x, y) => (x.occurred_on < y.occurred_on ? -1 : x.occurred_on > y.occurred_on ? 1 : byOffset(x, y))).map(eventOf),
    // Undated actions are not hidden and not dumped in a drawer: they render
    // in narrative (source-offset) order with the timeline's own "—" date
    // gutter, which components/merger/TimelineEvent already handles.
    ...undated.slice().sort(byOffset).map(eventOf),
  ];

  /* ---------------------------- the review tray -------------------------- */
  // The old app's tray listed "occurrences without a resolvable date" and
  // doubled as a human-review queue. v5 separates the two: an unresolved date
  // is a RECORDED finding (date_kind='unresolved'), not pending work, and the
  // ledger's actual pending-work marker is unverified_reason
  // 'pending_adjudication:<rule>'. So the tray is fed the ledger's pending
  // queue only — 0 rows for every deal in the current release, which means the
  // drawer disappears rather than showing dead workflow state.
  const pendingActions = liveActions.filter((a) => /^pending_adjudication:/.test(a.unverified_reason || ''));
  const reviewTray = pendingActions.map(eventOf);

  /* --------------------------- the signed package ------------------------ */
  const selection = selectCurrentPackage(livePackages, dealFacts);
  const signedPkg = selection.package;
  const finalPrice = signedPkg ? offerPricePerShare(signedPkg) ?? (Number.isFinite(Number(signedPkg.headline_per_share)) ? Number(signedPkg.headline_per_share) : null) : null;
  const cvrHigh = signedPkg ? contingentCeiling(signedPkg) : null;
  const cvrComponent = signedPkg ? (signedPkg.components || []).find((c) => c.form === 'cvr' && c.range) : null;
  const cvrTrigger =
    cvrComponent && cvrComponent.contingency && Array.isArray(cvrComponent.contingency.milestones)
      ? cvrComponent.contingency.milestones.map((m) => m.trigger).filter(Boolean).join('; ') || null
      : null;

  /* ------------------------------ bid history ---------------------------- */
  const bidRows = [];
  for (const pkg of livePackages) {
    const price = offerPricePerShare(pkg);
    if (price === null) continue;
    const a = actionById.get(pkg.as_of_action_id);
    if (!a || !a.occurred_on) continue;
    const family = familyByType.get(a.action_type) || null;
    if (!PROPOSAL_FAMILIES.has(family) && !PROPOSAL_EXTRA_TYPES.has(a.action_type)) continue;
    const bidder = bidderOf(a.id);
    if (!bidder) continue;
    bidRows.push({
      bidder: bidder.name,
      bidderId: bidder.id,
      round: labelByType.get(a.action_type) || humanize(a.action_type),
      date: a.occurred_on,
      price,
      actionId: a.id,
      packageId: pkg.id,
      cvrHigh: contingentCeiling(pkg),
    });
  }
  bidRows.sort((x, y) => (x.date < y.date ? -1 : x.date > y.date ? 1 : x.price - y.price));
  const seenBid = new Set();
  const bidHistory = bidRows.filter((b) => {
    const k = `${b.bidderId}|${b.date}|${b.price}`;
    if (seenBid.has(k)) return false;
    seenBid.add(k);
    return true;
  });

  const bidderNames = [...new Set(bidHistory.map((b) => b.bidder))];
  const acquirerName = deal.pm_acquirer || null;
  const looksLikeAcquirer = (n) => {
    if (!n || !acquirerName) return false;
    const a = acquirerName.toLowerCase();
    const b = n.toLowerCase();
    return a.includes(b) || b.includes(a);
  };
  const winner = bidderNames.find(looksLikeAcquirer) || null;

  /* ----------------------------- price chart ----------------------------- */
  const series = bidderNames
    .map((b) => ({
      bidder: b,
      isWinner: b === winner,
      points: bidHistory
        .filter((x) => x.bidder === b)
        .map((x) => {
          const pt = { date: x.date, kind: 'priced', cash: x.price };
          if (x.cvrHigh !== null) {
            pt.cvrTop = Math.round((x.price + x.cvrHigh) * 100) / 100;
            pt.cvrLabel = `+CVR up to ${usd(x.cvrHigh)}`;
          }
          return pt;
        }),
    }))
    .filter((s) => s.points.length);

  const chartBidders = new Set(bidderNames);
  const exits = [];
  for (const a of liveActions) {
    if (!EXIT_TYPES.has(a.action_type) || !a.occurred_on) continue;
    const bidder = bidderOf(a.id);
    if (!bidder || !chartBidders.has(bidder.name)) continue;
    if (exits.some((x) => x.bidder === bidder.name)) continue;
    exits.push({ bidder: bidder.name, date: a.occurred_on, label: `${bidder.name} exits` });
  }

  const exclusivity = [];
  const grantedBy = new Map();
  for (const a of liveActions) {
    if (a.action_type !== 'exclusivity_granted' || !a.occurred_on) continue;
    const holder = bidderOf(a.id);
    const key = holder ? holder.name : null;
    if (!grantedBy.has(key) || a.occurred_on < grantedBy.get(key)) grantedBy.set(key, a.occurred_on);
  }
  for (const [holder, start] of grantedBy) {
    let end = null;
    for (const a of liveActions) {
      if (a.action_type !== 'exclusivity_terminated' || !a.occurred_on || a.occurred_on < start) continue;
      const h = bidderOf(a.id);
      const sameHolder = (h ? h.name : null) === holder;
      if (!sameHolder) continue;
      if (!end || a.occurred_on < end) end = a.occurred_on;
    }
    exclusivity.push({ holder, start, end });
  }

  const priceChart = series.length ? { series, exits, exclusivity } : null;

  /* -------------------------------- dates -------------------------------- */
  const datedIsos = dated.map((a) => a.occurred_on).sort();
  const firstContactDate = datedIsos[0] || null;
  const signedPhase = (dealPhases || []).filter((p) => p.phase === 'signed').sort((a, b) => String(a.start_lo).localeCompare(String(b.start_lo)))[0];
  const signingDate = signedPhase ? signedPhase.start_lo || null : null;
  const announcedAction = liveActions.find((a) => a.action_type === 'transaction_announced' && a.occurred_on);
  const announcementDate = announcedAction ? announcedAction.occurred_on : deal.pm_announce_date || null;
  const daysFirstContactToSigning =
    firstContactDate && signingDate
      ? Math.round((Date.parse(signingDate) - Date.parse(firstContactDate)) / 86400000)
      : null;

  const currentPhase = (dealPhases || []).slice().sort((a, b) => String(a.start_lo).localeCompare(String(b.start_lo))).pop();
  const status = currentPhase ? humanize(currentPhase.phase) : null;

  /* -------------------------------- terms -------------------------------- */
  const latestPosition = (termKey, unit) =>
    livePositions
      .filter((p) => p.term_key === termKey && p.value_numeric !== null && (!unit || p.value_unit === unit) && p.stated_on)
      .sort((a, b) => String(a.stated_on).localeCompare(String(b.stated_on)))
      .pop() || null;

  const feePct = latestPosition('termination_fee', 'pct');
  const feeUsd = latestPosition('termination_fee', 'usd');
  const matching = latestPosition('matching_rights', 'business_days');

  const threadMap = new Map();
  for (const p of livePositions) {
    const counterparty = name(p.counterparty_actor_id) || 'Counterparty not resolved';
    const key = `${counterparty}|${p.term_key}`;
    if (!threadMap.has(key)) threadMap.set(key, { counterparty, termKey: p.term_key, positions: [] });
    threadMap.get(key).positions.push({
      value: p.value_text || (p.value_numeric !== null ? String(p.value_numeric) : '—'),
      valueNumeric: p.value_numeric,
      unit: p.value_unit || null,
      proposedBy: name(p.proposed_by_actor_id),
      directedAt: name(p.directed_at_actor_id),
      stance: p.stance || null,
      date: p.stated_on || null,
      dateKind: p.date_kind || null,
      isFinal: !!p.is_final,
      actionId: p.action_id || null,
      deepLink: null,
    });
  }
  const termThreads = [...threadMap.values()]
    .map((t) => ({
      ...t,
      positions: t.positions.sort((a, b) => String(a.date || '9999').localeCompare(String(b.date || '9999'))),
    }))
    .sort((a, b) => (a.counterparty === b.counterparty ? a.termKey.localeCompare(b.termKey) : a.counterparty.localeCompare(b.counterparty)));

  /* ------------------------------- parties ------------------------------- */
  const sidesByActor = new Map();
  for (const p of participants) {
    if (!p.party_id || !p.side) continue;
    if (!sidesByActor.has(p.party_id)) sidesByActor.set(p.party_id, new Set());
    sidesByActor.get(p.party_id).add(p.side);
  }
  const actorsOfType = (type, side) =>
    [...sidesByActor.entries()]
      .filter(([id, sides]) => sides.has(side) && (actorsById.get(id) || {}).actor_type === type)
      .map(([id]) => name(id))
      .filter(Boolean)
      .sort();

  const advisorFirm = (names) => (names.length ? { firm: names.join(' / '), people: [] } : null);

  const shareholders = liveHoldings
    .map((h) => ({
      name: name(h.holder_actor_id),
      subject: name(h.subject_actor_id),
      stakePct: h.stake_pct,
      stakeText: h.stake_text,
      kind: HOLDER_KINDS.has(h.holder_kind) ? h.holder_kind : 'other',
    }))
    .filter((s) => s.name);
  const seenHolder = new Set();
  const uniqueShareholders = shareholders.filter((s) => (seenHolder.has(s.name) ? false : seenHolder.add(s.name)));

  const parties = [];
  parties.push({
    name: deal.pm_target || 'Target',
    role: 'Target',
    financialAdvisor: advisorFirm(actorsOfType('financial_advisor', 'target')),
    legalCounsel: advisorFirm(actorsOfType('law_firm', 'target')),
    financing: [],
    shareholders: uniqueShareholders,
    individuals: actorsOfType('individual', 'target').map((n) => ({ name: n, title: null })),
  });
  // Which buyer-side actors actually bid: an F2 (IOI/counterproposal) or
  // approach_made action with them as the acting bidder. Everyone else on the
  // buyer side is a counterparty in the process, not a "competing bidder" —
  // calling Merger Sub or a party that declined a bidder would be an invention.
  const biddingActorIds = new Set();
  for (const a of liveActions) {
    const fam = familyByType.get(a.action_type) || null;
    if (fam !== 'F2' && a.action_type !== 'approach_made' && a.action_type !== 'match_right_exercised') continue;
    const b = sideActor(a.id, 'bidder', ['actor']);
    if (b) biddingActorIds.add(b.id);
  }
  const bidderActorIds = [...sidesByActor.entries()]
    .filter(([id, sides]) => sides.has('bidder') && (actorsById.get(id) || {}).actor_type === 'company')
    .map(([id]) => id);
  for (const id of bidderActorIds) {
    const n = name(id);
    if (!n) continue;
    const isWinner = looksLikeAcquirer(n);
    parties.push({
      name: isWinner ? deal.pm_acquirer || n : n,
      role: isWinner ? 'Acquirer (selected)' : biddingActorIds.has(id) ? 'Competing bidder' : 'Counterparty in process',
      // v5 records advisor engagement per SIDE (action_participants.side), not
      // per individual bidder, so counsel is NOT attributed to a named bidder
      // here — that would be an inference. Buyer-side advisors are listed with
      // their side in advisorCoverage under Conflicts instead.
      financialAdvisor: null,
      legalCounsel: null,
      financing: [],
      shareholders: [],
      individuals: [],
    });
  }
  parties.sort((a, b) => (a.role === 'Target' ? -1 : b.role === 'Target' ? 1 : a.role.localeCompare(b.role)));

  /* ---------------------- conflicts + advisor coverage ------------------- */
  const conflicts = liveInterests.map((i) => ({
    id: i.id,
    date: null, // v5 interests rows carry no date column
    status: humanize(i.status) || 'Unresolved',
    party: name(i.holder_actor_id) || 'Holder not resolved',
    counterparty: name(i.counterparty_actor_id),
    interestKindLabel: humanize(i.interest_kind),
    amountUsd: i.amount_usd,
    description: i.description || null,
    sources: [],
  }));

  const clearedByActor = new Map();
  for (const i of liveInterests) {
    if (!i.holder_actor_id) continue;
    clearedByActor.set(i.holder_actor_id, i.status);
  }
  const advisorCoverage = [...sidesByActor.entries()]
    .filter(([id]) => {
      const t = (actorsById.get(id) || {}).actor_type;
      return t === 'law_firm' || t === 'financial_advisor';
    })
    .map(([id, sides]) => {
      const a = actorsById.get(id) || {};
      const kind = a.actor_type === 'financial_advisor' ? 'financial_advisor' : 'counsel';
      const status = clearedByActor.get(id) || null;
      return {
        firm: a.canonical_name,
        fullName: a.canonical_name,
        kind,
        state: status ? 'conflict_cleared' : 'nothing_on_record',
        roles: [...sides].map((s) => `${s}_${kind}`),
        letters: 0,
        conflictsDisclosed: status ? 1 : 0,
        conflictsCleared: status === 'cleared' ? 1 : 0,
      };
    })
    .sort((a, b) => String(a.fullName).localeCompare(String(b.fullName)));

  /* ------------------------- documents / agreements ---------------------- */
  const versionsByAgreement = new Map();
  for (const v of agreementVersions) {
    if (!versionsByAgreement.has(v.agreement_id)) versionsByAgreement.set(v.agreement_id, []);
    versionsByAgreement.get(v.agreement_id).push(v);
  }
  const agreementViews = liveAgreements
    .map((ag) => {
      const versions = (versionsByAgreement.get(ag.id) || [])
        .slice()
        .sort((a, b) => (a.version_seq || 0) - (b.version_seq || 0))
        .map((v) => ({
          date: v.occurred_on || null,
          dateKind: v.date_kind || null,
          versionKind: v.version_kind || 'unknown',
          versionSeq: v.version_seq,
          kindLabel: VERSION_KIND_LABEL[v.version_kind] || VERSION_KIND_LABEL.unknown,
          from: name(v.sent_by_actor_id),
          to: name(v.received_by_actor_id),
          deepLink: null,
        }));
      return {
        agreementId: ag.id,
        type: AGREEMENT_TYPE_LABEL[ag.agreement_type] || humanize(ag.agreement_type),
        agreementType: ag.agreement_type,
        counterparty: name(ag.counterparty_actor_id),
        versions,
      };
    })
    .filter((ag) => ag.versions.length)
    .sort((a, b) => String(a.versions[0].date || '9999').localeCompare(String(b.versions[0].date || '9999')));

  const documents = [];
  for (const ag of agreementViews) {
    for (const v of ag.versions) {
      documents.push({
        id: `${ag.agreementId}:${v.versionSeq}`,
        date: v.date,
        dateKind: v.dateKind,
        name: `${ag.type}${ag.counterparty ? ` (${ag.counterparty})` : ''} — ${v.kindLabel}`,
        type: ag.type,
        from: v.from,
        to: v.to,
        openTerms: [],
        agreementId: ag.agreementId,
        agreementType: ag.agreementType,
        counterparty: ag.counterparty,
        versionKind: v.versionKind,
        versionSeq: v.versionSeq,
      });
    }
  }

  /* -------------------------------- funnel ------------------------------- */
  const ioiBidders = new Set();
  for (const a of liveActions) {
    if ((familyByType.get(a.action_type) || null) !== 'F2') continue;
    const b = bidderOf(a.id);
    if (b) ioiBidders.add(b.name);
  }
  const funnel = [
    { stage: 'Counterparties tracked in the process', count: liveTracks.length },
    { stage: 'Bidders submitting an indication of interest', count: ioiBidders.size },
    { stage: 'Bidders with a priced per-share offer', count: bidderNames.length },
    { stage: 'Bidders granted exclusivity', count: exclusivity.length },
    { stage: 'Signed', count: signingDate ? 1 : 0 },
  ].filter((f) => f.count > 0);

  /* --------------------------------- basis ------------------------------- */
  const _basis = {};
  if (signedPkg && finalPrice !== null) {
    const inputs = [];
    for (const c of signedPkg.components || []) {
      const posId = (c._basis && c._basis.inputs && c._basis.inputs[0]) || null;
      const pos = posId ? positionById.get(posId) : null;
      inputs.push({
        name: COMPONENT_FORM_LABEL[c.form] || c.form,
        value: c.range ? `up to ${usd(c.range.high)}` : usd(c.amount),
        source: pos ? { quote: excerpt(pos.value_text, 240), kind: 'positions', deepLink: null } : {},
      });
    }
    _basis.perSharePrice = {
      formula: (signedPkg.headline_basis && signedPkg.headline_basis.formula) || 'sum(firm_per_share_components)',
      inputs,
    };
  }
  if (daysFirstContactToSigning !== null) {
    _basis.daysFirstContactToSigning = {
      formula: 'signing_date (deal_phases[phase=signed].start_lo) − first recorded action date (min actions.occurred_on)',
      inputs: [
        { name: 'first recorded action', value: firstContactDate, source: { kind: 'actions' } },
        { name: 'signing date', value: signingDate, source: { kind: 'deal_phases' } },
      ],
    };
  }

  const _provenance = {
    premium: { nullReason: 'no unaffected-price or premium row in the v5 ledger — market data is not part of L2' },
    unaffectedPrice: { nullReason: 'no unaffected-price row in the v5 ledger (unaffected_price_established action absent for this deal)' },
    enterpriseValue: { nullReason: 'the v5 ledger records per-share consideration packages, not an enterprise value' },
    'metrics.premium': { nullReason: 'no unaffected-price or premium row in the v5 ledger' },
    'metrics.unaffectedPrice': { nullReason: 'no unaffected-price row in the v5 ledger' },
    'metrics.enterpriseValue': { nullReason: 'the v5 ledger records per-share consideration packages, not an enterprise value' },
  };
  if (!conflicts.length) {
    _provenance.conflicts = { nullReason: 'no interests row with an identified holder in the v5 ledger for this deal' };
  }
  if (!termThreads.length) {
    _provenance.termsEvolution = { nullReason: 'no positions rows in the v5 ledger for this deal' };
  }

  /* -------------------------------- output ------------------------------- */
  return {
    deal_id: deal.deal_id,
    source: 'v5_ledger',
    pmDealUrl: `${PM_DEAL_URL}${deal.deal_id}`,
    target: deal.pm_target || null,
    targetTicker: null, // not carried by L2
    acquirer: deal.pm_acquirer || null,
    acquirerTicker: null, // not carried by L2
    sector: deal.pm_sector || null,
    announcementDate: announcementDate,
    signingDate,
    firstContactDate,
    perSharePrice: finalPrice,
    enterpriseValue: null,
    unaffectedPrice: null,
    premium: null,
    status,
    bidders: bidderNames,
    cvrs: {
      present: cvrHigh !== null,
      maxValuePerShare: cvrHigh,
      impliedValueInclCvr: cvrHigh !== null && finalPrice !== null ? Math.round((finalPrice + cvrHigh) * 100) / 100 : null,
      triggerDescription: cvrTrigger,
    },
    metrics: {
      daysFirstContactToSigning,
      bidders: bidderNames.length || null,
      initialHighBid: bidHistory.length ? bidHistory[0].price : null,
      finalPrice,
      premium: null,
      unaffectedPrice: null,
      terminationFeePct: feePct ? feePct.value_numeric : null,
      terminationFeeValue: feeUsd ? Math.round(Number(feeUsd.value_numeric) / 1e6) : null,
      matchingPeriodDays: matching ? matching.value_numeric : null,
      enterpriseValue: null,
    },
    bidHistory,
    events,
    reviewTray,
    parties,
    conflicts,
    advisorCoverage,
    documents,
    agreements: agreementViews,
    funnel,
    termsEvolution: null, // v5 has no per-draft term matrix; positions are the truth
    termsSource: termThreads.length ? 'positions' : null,
    termThreads,
    priceChart,
    resolved: {
      source: 'v5_ledger',
      actions: liveActions.length,
      dated: dated.length,
      undated: undated.length,
      guardFlagged: liveActions.filter((a) => a.guard_passed === false).length,
      pendingAdjudication: pendingActions.length,
      positions: livePositions.length,
      packages: livePackages.length,
      packageSelection: selection.source,
    },
    _basis,
    _provenance,
  };
}

/* --------------------------------- loading --------------------------------- */

async function selectByIds(client, table, column, ids, select, extra) {
  const list = inList(ids);
  if (!list) return [];
  const chunks = [];
  const uniq = [...new Set(ids.filter(Boolean).map(String))];
  for (let i = 0; i < uniq.length; i += 150) {
    const sub = inList(uniq.slice(i, i + 150));
    if (!sub) continue;
    const q = `${column}=in.${sub}${select ? `&select=${select}` : ''}${extra ? `&${extra}` : ''}`;
    chunks.push(await client.selectAll(table, q));
  }
  return chunks.flat();
}

/**
 * Fetch every v5 row the Merger Brief needs for one deal and build the object.
 * Returns null when deals_local has no row for the id (the page 404s rather
 * than inventing a deal).
 */
async function loadMergerBrief(dealId, { client } = {}) {
  const c = client || getServerClient();

  const dealRows = await c.selectAll('deals_local', `deal_id=eq.${dealId}`);
  if (!dealRows.length) return null;
  const deal = dealRows[0];

  const [actions, positions, packages, dealFacts, tracks, dealPhases, agreements, holdings, interests, actionTypes] =
    await Promise.all([
      c.selectAll('actions', `deal_id=eq.${dealId}`),
      c.selectAll('positions', `deal_id=eq.${dealId}`),
      c.selectAll('consideration_packages', `deal_id=eq.${dealId}`),
      c.selectAll('deal_facts', `deal_id=eq.${dealId}`),
      c.selectAll('tracks', `deal_id=eq.${dealId}`),
      c.selectAll('deal_phases', `deal_id=eq.${dealId}&order=start_lo.asc.nullslast`),
      c.selectAll('agreements', `deal_id=eq.${dealId}`),
      c.selectAll('holdings', `deal_id=eq.${dealId}`),
      c.selectAll('interests', `deal_id=eq.${dealId}`),
      c.selectAll('action_types', 'select=key,family,family_name,display_label'),
    ]);

  const liveActionIds = actions.filter(isLive).map((a) => a.id);
  const liveAgreementIds = agreements.filter(isCurrent).map((a) => a.id);

  const [participants, links, agreementVersions] = await Promise.all([
    selectByIds(c, 'action_participants', 'action_id', liveActionIds, null, 'order=created_at.asc,id.asc'),
    selectByIds(c, 'action_links', 'to_action_id', liveActionIds),
    selectByIds(c, 'agreement_versions', 'agreement_id', liveAgreementIds),
  ]);

  const actorIds = [
    ...participants.map((p) => p.party_id),
    ...positions.flatMap((p) => [p.counterparty_actor_id, p.proposed_by_actor_id, p.directed_at_actor_id]),
    ...holdings.flatMap((h) => [h.holder_actor_id, h.subject_actor_id]),
    ...interests.flatMap((i) => [i.holder_actor_id, i.counterparty_actor_id]),
    ...agreements.map((a) => a.counterparty_actor_id),
    ...tracks.map((t) => t.counterparty_party_id),
    ...agreementVersions.flatMap((v) => [v.sent_by_actor_id, v.received_by_actor_id]),
  ].filter(Boolean);
  const actorRows = await selectByIds(c, 'actors', 'id', actorIds, 'id,canonical_name,actor_type,is_pseudonym');
  const actorsById = new Map(actorRows.map((a) => [a.id, a]));

  return buildMergerBrief({
    deal,
    actions,
    participants,
    actorsById,
    links,
    positions,
    packages,
    dealFacts,
    tracks,
    dealPhases,
    agreements,
    agreementVersions,
    holdings,
    interests,
    actionTypes,
  });
}

module.exports = {
  buildMergerBrief,
  loadMergerBrief,
  offerPricePerShare,
  contingentCeiling,
  considerationLine,
  firmPerShareComponents,
  usdScaled,
  FAMILY_CATEGORY,
};
