// Deal-object exporter: maps a WP6 deal bundle (lib/ui/data.js getDealBundle)
// onto the Precedent IQ deal-object shape (merger-trace-flow
// src/data/dealData.js — the Halcyon sample). Deterministic mapping only;
// LLM-enriched fields (premium, unaffectedPrice, matchingPeriodDays, funnel
// stated counts, document openTerms, terms-evolution values) are merged in by
// lib/export/enrich.js with per-field provenance. Never fabricates: fields
// with no evidence stay null and carry a nullReason in _provenance.
//
// v2 (DATA-MODEL-V2.md §7 M3): when the bundle carries an L2 graph
// (bundle.l2, lib/export/l2.js), the projection reads the RESOLVED layer —
// timeline from occurrences (references folded, resolved dates overlaid),
// documents from agreement lineages, conflicts from interests, shareholders
// from holdings — and every computed metric ships a §4.3 basis object
// (lib/export/basis.js). All v2 fields are additive; without bundle.l2 the
// v1 raw-mention projection still runs (fixture tests, un-resolved deals).

const {
  buildDealView,
  buildPartiesMatrix,
  buildAdvisorCoverage,
  structuredBidComponents,
  parseBidComponents,
  flattenPriceSteps,
  eventBidderEntityIds,
  bidKind,
  docKind,
} = require('../ui/deal-view');
const { buildDeterministicBases, deepLink } = require('./basis');
const { buildTermThreads, buildPostureMarkers } = require('./positions-source');

/* ---------------- categories (Halcyon register) ---------------- */

const CONFLICT_TYPES = new Set([
  'director_conflict_disclosed',
  'director_conflict_cleared',
  'director_recusal',
  'director_ownership_disclosed',
  'family_member_relationship_disclosed',
  'management_side_agreement_signed',
  'contingent_payout_disclosed',
  '280g_analysis_delivered',
  'financial_advisor_conflict_disclosed',
  'financial_advisor_conflict_cleared',
  'legal_counsel_conflict_disclosed',
  'legal_counsel_conflict_cleared',
  'related_party_agreement_disclosed',
]);

const DOCUMENT_TYPES = new Set([
  'nda_signed',
  'agreement_signed',
  'financial_advisor_disclosure_letter_delivered',
  'management_projections_delivered',
  'fairness_opinion_delivered',
]);

const BOARD_TYPES = new Set([
  'board_meeting',
  'special_committee_meeting',
  'special_committee_formed',
]);

const CIM_RE = /confidential information (memorandum|presentation)|\bCIM\b/i;
const PROCESS_LETTER_RE = /process letter/i;
const MARKUP_RE = /mark-?up|markup/i;

/** Timeline category for an event (bid > exclusivity > conflict > document > board > other). */
function eventCategory(event) {
  const t = event.event_type;
  if (t === 'indication_received' || bidKind(event) === 'priced') return 'bid';
  if (t.startsWith('exclusivity_')) return 'exclusivity';
  if (CONFLICT_TYPES.has(t)) return 'conflict';
  if (DOCUMENT_TYPES.has(t) || docKind(event) === 'Draft exchange') return 'document';
  if (BOARD_TYPES.has(t)) return 'board';
  return 'other';
}

/* ---------------- names ---------------- */

const HONORIFIC_RE = /^(mr|ms|mrs|dr|prof)\.?\s+/i;

function shortName(name) {
  const toks = String(name || '')
    .replace(HONORIFIC_RE, '')
    .split(/[\s,]+/)
    .filter(Boolean);
  // Pseudonyms ("Party 2", "Company B", "Bidder A") keep their qualifier.
  if (toks.length >= 2 && /^([0-9]+|[A-Z])$/.test(toks[1])) return `${toks[0]} ${toks[1]}`;
  return toks[0] || String(name || '');
}

const FIRM_SUFFIX_RE = /\s*[,&]?\s*\b(llp|llc|l\.l\.p\.|lp|inc|co|corp|company|group|international|& co)\b\.?,?\s*$/i;

/** Display-short firm name: "Paul, Weiss", "Kirkland & Ellis", "Goldman Sachs". */
function firmShort(name) {
  let s = String(name || '').trim();
  for (let i = 0; i < 3; i += 1) s = s.replace(FIRM_SUFFIX_RE, '');
  const words = s.split(/\s+/).filter(Boolean);
  if (!words.length) return s;
  if (words[1] === '&' && words[2]) return words.slice(0, 3).join(' ');
  return words.slice(0, 2).join(' ').replace(/,$/, '');
}

function surname(name) {
  const toks = String(name || '')
    .replace(HONORIFIC_RE, '')
    .replace(/,.*$/, '')
    .split(/\s+/)
    .filter((t) => !/^(jr|sr|ii|iii|iv)\.?$/i.test(t));
  return (toks[toks.length - 1] || '').toLowerCase();
}

function truncate(s, n) {
  if (!s) return s;
  return s.length <= n ? s : `${s.slice(0, n - 1).trimEnd()}…`;
}

function fmtPrice(v) {
  const n = Number(v);
  return `$${n.toFixed(2).replace(/\.00$/, '')}`;
}

/* ---------------- bid rounds (Halcyon register) ---------------- */

/**
 * Cluster priced-bid dates: dates within 3 days collapse into one round
 * cluster (parallel second-round bids land on adjacent days).
 */
function bidClusters(points) {
  const dates = [...new Set(points.map((p) => p.date))].sort();
  const clusters = [];
  for (const d of dates) {
    const last = clusters[clusters.length - 1];
    if (last && Date.parse(d) - Date.parse(last[last.length - 1]) <= 3 * 24 * 3600 * 1000) last.push(d);
    else clusters.push([d]);
  }
  return clusters;
}

/**
 * Deterministic round label per bid, in the Halcyon register:
 * first bid by a bidder -> "First-round IOI"; a raise inside an exclusivity
 * window -> "Exclusivity raise"; a bidder's last bid -> "Final offer"
 * (when it has more than one bid); everything between -> "Revised offer".
 */
function roundLabel(point, index, bidderPoints, tints) {
  const inExclusivity = (tints || []).some(
    (t) => t.start && point.date >= t.start && (t.end === null || point.date <= t.end)
  );
  if (index === 0) return 'First-round IOI';
  if (inExclusivity) return 'Exclusivity raise';
  if (index === bidderPoints.length - 1) return 'Final offer';
  return 'Revised offer';
}

/** bidHistory[] rows from the WP6 price series (persons already rolled up). */
function buildBidHistory(view, acquirerName = null) {
  const rows = [];
  for (const s of view.priceSeries) {
    const priced = s.points.filter((p) => p.kind === 'priced' && p.value !== null && !p.offscale);
    priced.forEach((p, i) => {
      rows.push({
        bidder: s.bidder.isWinner && acquirerName ? acquirerName : s.bidder.name,
        round: roundLabel(p, i, priced, view.tints),
        date: p.date,
        price: p.value,
        eventId: p.eventId,
      });
    });
  }
  rows.sort((a, b) => a.date.localeCompare(b.date) || a.bidder.localeCompare(b.bidder));
  return rows;
}

/* ---------------- event titles (deterministic, ≤70 chars) ---------------- */

function actorNames(event, roles) {
  const out = [];
  for (const ea of event.event_actors || []) {
    if (!ea.actor) continue;
    if (roles && !roles.some((r) => (r.endsWith('*') ? ea.role.startsWith(r.slice(0, -1)) : ea.role === r))) continue;
    out.push(ea.actor.canonical_name);
  }
  return [...new Set(out)];
}

function buildEventTitle(event, { targetShort = null, bidderName = null } = {}) {
  const t = event.event_type;
  const span = event.verbatim_span || '';
  const bidder = bidderName ? shortName(bidderName) : null;
  const priced = bidKind(event) === 'priced' ? structuredBidComponents(event) || parseBidComponents(span) : null;
  const priceSuffix = priced && priced.value !== null ? `: ${fmtPrice(priced.value)}/share` : '';

  const firmFor = (roles) => {
    const names = actorNames(event, roles);
    return names.length ? names[0] : null;
  };

  let title;
  switch (t) {
    case 'indication_received':
      title = bidder ? `${bidder} offer${priceSuffix || ': terms indicated'}` : `Indication of interest received${priceSuffix}`;
      break;
    case 'outreach_by_bidder':
      title = bidder ? `${bidder} contacts ${targetShort}` : `Bidder outreach to ${targetShort}`;
      break;
    case 'outreach_by_target':
      title = bidder ? `${targetShort} contacts ${bidder}` : `${targetShort} initiates outreach`;
      break;
    case 'nda_signed':
      title = bidder ? `Confidentiality agreement signed with ${bidder}` : 'Confidentiality agreement signed';
      break;
    case 'exclusivity_granted':
      title = bidder ? `Exclusivity granted to ${bidder}` : 'Exclusivity granted';
      break;
    case 'exclusivity_requested':
      title = bidder ? `${bidder} requests exclusivity` : 'Exclusivity requested';
      break;
    case 'exclusivity_terminated':
      title = 'Exclusivity ends';
      break;
    case 'negotiation_meeting':
      title = bidder ? `${targetShort} and ${bidder} meet${priceSuffix}` : `Negotiation meeting${priceSuffix}`;
      break;
    case 'board_meeting':
      title = `${targetShort} board meets`;
      break;
    case 'special_committee_meeting':
      title = 'Special committee meets';
      break;
    case 'special_committee_formed':
      title = 'Special committee formed';
      break;
    case 'process_paused':
      title = 'Process paused';
      break;
    case 'process_resumed':
      title = 'Process resumes';
      break;
    case 'management_projections_delivered':
      title = 'Management projections delivered';
      break;
    case 'fairness_opinion_delivered': {
      const fa = firmFor(['target_financial_advisor', 'bidder_financial_advisor']);
      title = fa ? `${firmShort(fa)} delivers fairness opinion` : 'Fairness opinion delivered';
      break;
    }
    case 'agreement_signed':
      title = `Definitive merger agreement executed${priceSuffix}`;
      break;
    case 'announcement':
      title = 'Transaction announced';
      break;
    case 'financial_advisor_engaged': {
      const fa = firmFor(['target_financial_advisor', 'bidder_financial_advisor']);
      title = fa ? `${firmShort(fa)} engaged as financial advisor` : 'Financial advisor engaged';
      break;
    }
    case 'legal_counsel_engaged': {
      const lc = firmFor(['target_legal_counsel', 'bidder_legal_counsel', 'target_specialty_counsel', 'bidder_specialty_counsel', 'conflicts_counsel']);
      title = lc ? `${firmShort(lc)} engaged as legal counsel` : 'Legal counsel engaged';
      break;
    }
    case 'legal_counsel_role_change':
      title = 'Legal counsel role change';
      break;
    case 'financial_advisor_conflict_disclosed': {
      const fa = firmFor(['target_financial_advisor', 'bidder_financial_advisor']);
      title = fa ? `${firmShort(fa)} conflict disclosed` : 'Financial advisor conflict disclosed';
      break;
    }
    case 'financial_advisor_conflict_cleared': {
      const fa = firmFor(['target_financial_advisor', 'bidder_financial_advisor']);
      title = fa ? `${firmShort(fa)} conflict cleared` : 'Financial advisor conflict cleared';
      break;
    }
    case 'financial_advisor_disclosure_letter_delivered': {
      const fa = firmFor(['target_financial_advisor', 'bidder_financial_advisor']);
      title = fa ? `${firmShort(fa)} delivers relationship disclosure letter` : 'Relationship disclosure letter delivered';
      break;
    }
    case 'legal_counsel_conflict_disclosed':
      title = 'Legal counsel conflict disclosed';
      break;
    case 'legal_counsel_conflict_cleared':
      title = 'Legal counsel conflict cleared';
      break;
    case 'director_conflict_disclosed':
      title = 'Director conflict disclosed';
      break;
    case 'director_conflict_cleared':
      title = 'Director conflict cleared';
      break;
    case 'director_recusal': {
      const who = actorNames(event, ['director', 'special_committee_member', 'management'])[0];
      title = who ? `${who} recuses` : 'Director recusal';
      break;
    }
    case 'director_ownership_disclosed':
      title = 'Director ownership disclosed';
      break;
    case 'family_member_relationship_disclosed':
      title = 'Family relationship disclosed';
      break;
    case 'management_side_agreement_signed':
      title = 'Management side agreement signed';
      break;
    case '280g_analysis_delivered':
      title = '280G analysis delivered';
      break;
    case 'contingent_payout_disclosed':
      title = 'Contingent payout disclosed';
      break;
    case 'activist_position_disclosed':
      title = 'Activist position disclosed';
      break;
    case 'activist_opposition_filed':
      title = 'Activist opposition filed';
      break;
    case 'counter_proxy_filed':
      title = 'Counter-proxy filed';
      break;
    case 'litigation_filed':
      title = 'Litigation filed';
      break;
    case 'related_party_agreement_disclosed':
      title = 'Related-party agreement disclosed';
      break;
    case 'contingent_financing_signed':
      title = 'Committed financing signed';
      break;
    default:
      title = t.replace(/_/g, ' ').replace(/^\w/, (c) => c.toUpperCase());
  }
  if (docKind(event) === 'Draft exchange' && !/draft|mark-?up/i.test(title)) {
    title = MARKUP_RE.test(span) ? 'Merger agreement mark-up exchanged' : 'Merger agreement draft exchanged';
  }
  return truncate(title, 70);
}

/* ---------------- events[] ---------------- */

function sortEvents(events) {
  return [...events].sort(
    (a, b) =>
      (a.date_start || '9999-12-31').localeCompare(b.date_start || '9999-12-31') ||
      (a.char_start || 0) - (b.char_start || 0)
  );
}

/** Bidder-entity display name for an event (winner shown as the PM acquirer). */
function eventBidderName(event, view, acquirerName) {
  const bidderById = new Map(view.bidders.map((b) => [b.id, b]));
  const affiliations = new Map(Object.entries(view.affiliations || {}));
  for (const ea of event.event_actors || []) {
    if (ea.role !== 'bidder' && !ea.role.startsWith('bidder_')) continue;
    if (!ea.actor) continue;
    const id = affiliations.get(ea.actor.id) || ea.actor.id;
    const b = bidderById.get(id);
    if (b) return b.isWinner && acquirerName ? acquirerName : b.name;
  }
  return null;
}

function buildEvents(bundle, view) {
  const targetShort = shortName(bundle.deal.pm_target);

  return sortEvents(bundle.events).map((e, i) => {
    const bidderName = eventBidderName(e, view, bundle.deal.pm_acquirer);
    const priced =
      bidKind(e) === 'priced' ? structuredBidComponents(e) || parseBidComponents(e.verbatim_span || '') : null;
    const out = {
      id: i + 1,
      date: e.date_start || null,
      category: eventCategory(e),
      title: buildEventTitle(e, { targetShort, bidderName }),
      description: e.narrative_summary || truncate(e.verbatim_span || '', 200),
      disclosure: e.verbatim_span || '',
    };
    if (out.category === 'bid' && bidderName) out.bidder = bidderName;
    if (out.category === 'bid' && priced && priced.value !== null) out.price = priced.value;
    return { event: e, exported: out };
  });
}

/* ---------------- parties[] ---------------- */

function bestFullName(names) {
  // Prefer the longest multi-word name without an honorific.
  const ranked = [...names].sort((a, b) => {
    const score = (n) => (HONORIFIC_RE.test(n) ? 0 : 2) + (/\s/.test(n.trim()) ? 1 : 0) + n.length / 100;
    return score(b) - score(a);
  });
  return ranked[0];
}

const TITLE_POSSESSIVE_RE = /(?:'s|’s)\s+(.{3,60})$/;
const TITLE_OF_RE = /^(?:the\s+)?(.{3,60}?)\s+of\s+[A-Z]/;
const TITLE_WORD_RE = /(officer|director|chair|president|chief|founder|general counsel|secretary|treasurer|vice president|head of|partner|managing)/i;

function titleFromNotes(notes, roles) {
  for (const note of notes) {
    if (!note) continue;
    const m = TITLE_POSSESSIVE_RE.exec(note);
    if (m && TITLE_WORD_RE.test(m[1])) return m[1].trim();
    const m2 = TITLE_OF_RE.exec(note.trim());
    if (m2 && TITLE_WORD_RE.test(m2[1])) return m2[1].trim();
    if (TITLE_WORD_RE.test(note) && note.length <= 60 && !/counsel to|advisor/i.test(note)) return note.trim();
  }
  if (roles.includes('special_committee_member')) return 'Committee Member';
  if (roles.includes('director')) return 'Director';
  return null;
}

/**
 * parties[] via the WP6 parties matrix: one column per principal, rows for
 * advisors/counsel/people. Individuals are person-merged by surname (the
 * extractor stores "Mr. Buck" and "Robert Buck" as distinct actors).
 */
function buildParties(bundle, view) {
  const matrix = buildPartiesMatrix(bundle, view);
  const affiliations = new Map(Object.entries(view.affiliations || {}));
  const actorNameById = new Map();
  for (const e of bundle.events) {
    for (const ea of e.event_actors || []) if (ea.actor) actorNameById.set(ea.actor.id, ea.actor.canonical_name);
  }

  const cell = (row, col) => matrix.cells[`${row}|${col}`] || [];
  const advisorBlock = (row, col) => {
    const entries = cell(row, col);
    if (!entries.length) return null;
    // Firms in event-mention order are already deduped/merged by firmKey.
    const firms = entries.map((x) => x.name);
    const firmIds = new Set(entries.map((x) => x.actorId));
    const people = [];
    for (const [pid, eid] of affiliations) {
      if (firmIds.has(eid) && actorNameById.has(pid)) people.push(actorNameById.get(pid));
    }
    return { firm: firms.join(' / '), people: [...new Set(people)] };
  };

  // financing_source actors assigned to a bidder by event co-occurrence.
  const financingByBidder = new Map();
  const bidderIds = new Set(view.bidders.map((b) => b.id));
  for (const e of bundle.events) {
    const eventBidders = [];
    for (const ea of e.event_actors || []) {
      if (!ea.actor) continue;
      const id = affiliations.get(ea.actor.id) || ea.actor.id;
      if ((ea.role === 'bidder' || ea.role.startsWith('bidder_')) && bidderIds.has(id)) eventBidders.push(id);
    }
    for (const ea of e.event_actors || []) {
      if (ea.role !== 'financing_source' || !ea.actor) continue;
      const owners = eventBidders.length ? eventBidders : view.bidders.filter((b) => b.isWinner).map((b) => b.id);
      for (const id of owners) {
        if (!financingByBidder.has(id)) financingByBidder.set(id, new Set());
        financingByBidder.get(id).add(ea.actor.canonical_name);
      }
    }
  }

  // Surnames known to belong to a bidder side: people in bidder columns,
  // people affiliated to a bidder entity, and people whose role notes name a
  // bidder ("QXO's Chief Financial Officer"). Extraction stores name variants
  // ("Essaid" / "Mr. Essaid" / "Ihsan Essaid") as separate actors, and a
  // variant can leak into the target column via a management role.
  const bidderTokens = view.bidders.map((b) => shortName(b.name)).filter((t) => t.length > 2);
  const bidderSurnames = new Set();
  for (const b of view.bidders) {
    for (const p of cell('Key people', b.id)) bidderSurnames.add(surname(p.name));
    for (const [pid, eid] of affiliations) {
      if (eid === b.id && actorNameById.has(pid)) bidderSurnames.add(surname(actorNameById.get(pid)));
    }
  }
  for (const e of bundle.events) {
    for (const ea of e.event_actors || []) {
      if (!ea.actor || !ea.role_notes) continue;
      if (bidderTokens.some((t) => ea.role_notes.includes(t))) bidderSurnames.add(surname(ea.actor.canonical_name));
    }
  }
  bidderSurnames.delete('');

  // Target individuals: merge person variants by surname.
  const targetPeople = cell('Key people', 'target')
    .concat(cell('Board & committee', 'target'))
    .filter((p) => !bidderSurnames.has(surname(p.name)));
  const bySurname = new Map();
  for (const p of targetPeople) {
    const key = surname(p.name);
    if (!key) continue;
    if (!bySurname.has(key)) bySurname.set(key, { names: [], notes: [], roles: [] });
    const rec = bySurname.get(key);
    rec.names.push(p.name);
    rec.notes.push(...(p.notes || []));
    rec.roles.push(...Object.keys(p.votes || {}));
  }
  // roles per person come from the sides tally; recover from cells' notes only.
  const individuals = [];
  for (const rec of bySurname.values()) {
    const name = bestFullName(rec.names);
    if (!/\s/.test(name.replace(HONORIFIC_RE, '').trim())) {
      // surname-only actor with no fuller variant — still a person, keep as-is
    }
    individuals.push({ name, title: titleFromNotes(rec.notes, rec.roles) });
  }
  individuals.sort((a, b) => (b.title ? 1 : 0) - (a.title ? 1 : 0) || a.name.localeCompare(b.name));

  const parties = [];
  parties.push({
    name: bundle.deal.pm_target,
    role: 'Target',
    financialAdvisor: advisorBlock('Financial advisors', 'target'),
    legalCounsel: advisorBlock('Legal counsel', 'target'),
    individuals: individuals.slice(0, 10),
  });

  const orderedBidders = [...view.bidders].sort((a, b) => (b.isWinner ? 1 : 0) - (a.isWinner ? 1 : 0));
  for (const b of orderedBidders) {
    if (!b.isWinner && !b.madeBid) continue; // contacted-only parties are funnel data, not principals
    parties.push({
      name: b.isWinner ? bundle.deal.pm_acquirer : b.name,
      role: b.isWinner ? 'Acquirer (Selected)' : 'Competing Bidder',
      financialAdvisor: advisorBlock('Financial advisors', b.id),
      legalCounsel: advisorBlock('Legal counsel', b.id),
      financing: [...(financingByBidder.get(b.id) || [])],
    });
  }
  return parties;
}

/* ---------------- conflicts[] ---------------- */

const CONFLICT_STATUS_BY_TYPE = {
  director_recusal: 'Recused',
  director_conflict_cleared: 'Cleared',
  financial_advisor_conflict_cleared: 'Cleared',
  legal_counsel_conflict_cleared: 'Cleared',
};
const WAIVER_RE = /\bwaiv(e|ed|er|ing)\b/i;

function conflictParty(event) {
  const rolePriority = [
    ['target_financial_advisor', 'bidder_financial_advisor'],
    ['target_legal_counsel', 'bidder_legal_counsel', 'target_specialty_counsel', 'bidder_specialty_counsel', 'conflicts_counsel'],
    ['director', 'special_committee_member', 'management'],
    ['financing_source'],
  ];
  for (const roles of rolePriority) {
    const names = actorNames(event, roles);
    if (names.length) return names.join(' / ');
  }
  const any = actorNames(event, null).filter((n) => n);
  return any.length ? any.join(' / ') : null;
}

function buildConflictRows(bundle, exportedEvents) {
  const rows = [];
  for (const { event, exported } of exportedEvents) {
    if (!CONFLICT_TYPES.has(event.event_type)) continue;
    let status = CONFLICT_STATUS_BY_TYPE[event.event_type] || 'Disclosed';
    if (status === 'Disclosed' && WAIVER_RE.test(event.verbatim_span || '')) status = 'Waived';
    rows.push({
      id: rows.length + 1,
      date: event.date_start || null,
      party: conflictParty(event) || '—',
      status,
      description: event.narrative_summary || truncate(event.verbatim_span || '', 300),
      eventId: exported.id,
    });
  }
  return rows;
}

/* ---------------- documents[] ---------------- */

function documentTypeAndName(event) {
  const span = event.verbatim_span || '';
  const t = event.event_type;
  if (t === 'agreement_signed') return { type: 'Definitive Agreement', name: 'Definitive Merger Agreement' };
  if (t === 'financial_advisor_disclosure_letter_delivered') {
    const fa = actorNames(event, ['target_financial_advisor', 'bidder_financial_advisor'])[0];
    return { type: 'Disclosure Letter', name: fa ? `Relationship Disclosure Letter (${firmShort(fa)})` : 'Relationship Disclosure Letter' };
  }
  if (t === 'nda_signed') return { type: 'NDA', name: 'Confidentiality Agreement' };
  if (CIM_RE.test(span)) return { type: 'CIM', name: 'Confidential Information Memorandum (CIM)' };
  if (PROCESS_LETTER_RE.test(span)) return { type: 'Process Letter', name: 'Process Letter' };
  if (docKind(event) === 'Draft exchange') {
    if (MARKUP_RE.test(span)) return { type: 'Mark-up', name: 'Merger Agreement Mark-up' };
    return { type: 'Draft', name: /initial draft/i.test(span) ? 'Initial Merger Agreement Draft' : 'Merger Agreement Draft' };
  }
  if (docKind(event) === 'NDA') return { type: 'NDA', name: 'Confidentiality Agreement' };
  return null;
}

function documentSides(event, bundle, view, bidderName) {
  const t = event.event_type;
  const target = shortName(bundle.deal.pm_target);
  const targetCounsel = actorNames(event, ['target_legal_counsel'])[0];
  const bidderCounsel = actorNames(event, ['bidder_legal_counsel'])[0];
  const other = bidderName ? shortName(bidderName) : null;
  if (t === 'agreement_signed') return { from: 'All parties', to: 'Executed' };
  if (t === 'financial_advisor_disclosure_letter_delivered') {
    const fa = actorNames(event, ['target_financial_advisor', 'bidder_financial_advisor'])[0];
    return { from: fa ? firmShort(fa) : null, to: target };
  }
  if (t === 'nda_signed') return { from: target, to: other };
  if (bidderCounsel && targetCounsel) {
    // Both sides' counsel on the event: the firm the span names first is the sender.
    const span0 = event.verbatim_span || '';
    const bi = span0.indexOf(shortName(bidderCounsel));
    const ti = span0.indexOf(shortName(targetCounsel));
    const bidderSends = bi !== -1 && (ti === -1 || bi <= ti);
    return bidderSends
      ? { from: `${firmShort(bidderCounsel)}${other ? ` (${other})` : ''}`, to: target }
      : { from: `${firmShort(targetCounsel)} (${target})`, to: other };
  }
  if (bidderCounsel) return { from: `${firmShort(bidderCounsel)}${other ? ` (${other})` : ''}`, to: target };
  if (targetCounsel) return { from: `${firmShort(targetCounsel)} (${target})`, to: other };
  const span = event.verbatim_span || '';
  if (CIM_RE.test(span)) return { from: target, to: 'Prospective bidders' };
  if (PROCESS_LETTER_RE.test(span)) return { from: target, to: other || 'Bidders' };
  return { from: null, to: null };
}

function buildDocuments(bundle, view, exportedEvents) {
  const docs = [];
  for (const { event, exported } of exportedEvents) {
    const tn = documentTypeAndName(event);
    if (!tn) continue;
    const bidderName = eventBidderName(event, view, bundle.deal.pm_acquirer);
    const sides = documentSides(event, bundle, view, bidderName);
    docs.push({
      id: docs.length + 1,
      date: event.date_start || null,
      name: tn.name,
      type: tn.type,
      from: sides.from,
      to: sides.to,
      openTerms: [], // ENRICH fills; empty means "none stated"
      eventId: exported.id,
      _eventUuid: event.id,
    });
  }
  // First merger-agreement draft reads "Initial…", later ones "Revised…",
  // unless the span itself said otherwise (Mark-up keeps its own name).
  let draftSeen = 0;
  for (const d of docs) {
    if (d.type !== 'Draft') continue;
    draftSeen += 1;
    d.name = draftSeen === 1 ? 'Initial Merger Agreement Draft' : 'Revised Merger Agreement Draft';
  }
  return docs;
}

/* ---------------- metrics / prices ---------------- */

function isoDaysBetween(a, b) {
  return Math.round((Date.parse(b) - Date.parse(a)) / (24 * 3600 * 1000));
}

function fmtEnterpriseValue(usd) {
  if (!usd) return null;
  const v = Number(usd);
  if (v >= 1e9) {
    const b = v / 1e9;
    return `${b >= 10 ? Math.round(b) : Math.round(b * 10) / 10}B`;
  }
  return `${Math.round(v / 1e6)}M`;
}

function latestFee(terminationFees, events, direction) {
  const eventById = new Map(events.map((e) => [e.id, e]));
  const dated = (terminationFees || [])
    .filter((f) => f.direction === direction && (f.amount_usd || f.amount_pct_of_equity))
    .map((f) => {
      const e = f.source_event_id ? eventById.get(f.source_event_id) : null;
      return { fee: f, date: (e && e.date_start) || '0000' };
    })
    .sort((a, b) => a.date.localeCompare(b.date));
  // "latest signed": prefer the last full-tier fee; fall back to last of any tier
  const full = dated.filter((d) => d.fee.tier === 'full');
  const pick = (full.length ? full : dated).slice(-1)[0];
  return pick ? pick.fee : null;
}

function buildMetrics({ bundle, view, bidHistory, firstContactDate, signingDate, finalPrice, enterpriseValue }) {
  const pricedPoints = view.priceSteps.filter((s) => !s.final && s.value !== null && !s.offscale);
  const clusters = bidClusters(pricedPoints);
  const firstCluster = clusters[0] || [];
  const firstClusterBids = pricedPoints.filter((p) => firstCluster.includes(p.date));
  const initialHighBid = firstClusterBids.length ? Math.max(...firstClusterBids.map((p) => p.value)) : null;

  const fee = latestFee(bundle.terminationFees, bundle.events, 'target_pays');
  const priceIncrease =
    initialHighBid !== null && finalPrice !== null ? Math.round((finalPrice - initialHighBid) * 100) / 100 : null;

  return {
    daysFirstContactToSigning:
      firstContactDate && signingDate ? isoDaysBetween(firstContactDate, signingDate) : null,
    totalBidRounds: clusters.length || null,
    bidders: view.bidders.filter((b) => b.madeBid).length || null,
    initialHighBid,
    finalPrice,
    priceIncrease,
    priceIncreasePct:
      priceIncrease !== null && initialHighBid ? Math.round((priceIncrease / initialHighBid) * 1000) / 10 : null,
    premium: null, // ENRICH
    unaffectedPrice: null, // ENRICH
    terminationFeePct: fee && fee.amount_pct_of_equity !== null ? Number(fee.amount_pct_of_equity) : null,
    terminationFeeValue: fee && fee.amount_usd ? Math.round(Number(fee.amount_usd) / 1e6) : null, // $M (Halcyon units)
    matchingPeriodDays: null, // ENRICH
    enterpriseValue,
  };
}

/* ---------------- funnel[] (deterministic layer) ---------------- */

function buildFunnel(bundle, view, bidHistory) {
  const stages = [];
  const contacted = view.bidders.length; // entities that appear in the process
  const ndaParties = new Set();
  for (const e of bundle.events) {
    if (e.event_type !== 'nda_signed') continue;
    for (const ea of e.event_actors || []) {
      if (ea.actor && (ea.role === 'bidder' || ea.role.startsWith('bidder_'))) ndaParties.add(ea.actor.canonical_name);
    }
  }
  const ioiBidders = new Set(bidHistory.filter((b) => b.round === 'First-round IOI').map((b) => b.bidder));
  const allBidders = view.bidders.filter((b) => b.madeBid).length;
  const finalOffers = new Set(bidHistory.filter((b) => b.round === 'Final offer').map((b) => b.bidder));
  const winner = view.bidders.find((b) => b.isWinner);
  if (finalOffers.size === 0 && winner) finalOffers.add(winner.name);

  if (contacted > 0) stages.push({ stage: 'Parties in the process', count: contacted });
  if (ndaParties.size > 0) stages.push({ stage: 'Confidentiality agreements signed', count: ndaParties.size });
  if (ioiBidders.size > 0 || allBidders > 0)
    stages.push({ stage: 'Indications of interest received', count: Math.max(ioiBidders.size, allBidders) });
  if (finalOffers.size > 0) stages.push({ stage: 'Final offers submitted', count: finalOffers.size });
  if (winner) stages.push({ stage: 'Selected bidder', count: 1 });
  return stages;
}

/* ---------------- termsEvolution ---------------- */

function feeLabel(fee) {
  if (!fee) return null;
  const pct = fee.amount_pct_of_equity !== null && fee.amount_pct_of_equity !== undefined ? `${Number(fee.amount_pct_of_equity)}%` : null;
  const usd = fee.amount_usd ? `$${Math.round(Number(fee.amount_usd) / 1e6)}M` : null;
  if (pct && usd) return `${pct} (~${usd})`;
  return pct || usd;
}

function considerationLabel(priceTerms) {
  if (!priceTerms) return null;
  const parts = [];
  if (priceTerms.per_share_cash) parts.push(`${fmtPrice(priceTerms.per_share_cash)}/share cash`);
  if (priceTerms.per_share_stock_ratio) parts.push(`${Number(priceTerms.per_share_stock_ratio)}x stock`);
  if (priceTerms.cvr_present) parts.push(priceTerms.cvr_max_value ? `+CVR up to ${fmtPrice(priceTerms.cvr_max_value)}` : '+CVR');
  return parts.length ? parts.join(' + ') : null;
}

/**
 * Terms matrix (TermsTab contract): columns = draft exchanges (capped at 5
 * before the definitive column), rows = term trajectories. Values align
 * index-wise with drafts; "—" where a draft is silent. Deterministic rows
 * here; matching period / exclusivity / MAC rows come from enrichment.
 */
function buildTermsEvolution(bundle, view, exportedEvents, documents) {
  const eventById = new Map(bundle.events.map((e) => [e.id, e]));

  // v2 lineage rows carry versionKind/agreementType; v1 rows carry the old
  // Draft / Mark-up type register. Either way, columns = merger-agreement
  // draft exchanges.
  const isDraftCol = (d) =>
    d.versionKind
      ? d.agreementType === 'merger_agreement' && ['initial_draft', 'markup', 'revised_draft'].includes(d.versionKind)
      : d.type === 'Draft' || d.type === 'Mark-up';
  const draftDocs = documents.filter((d) => isDraftCol(d) && d.date);
  let columns = draftDocs.map((d) => ({
    date: d.date,
    label: null,
    eventUuid: d._eventUuid,
    isMarkup: d.versionKind ? d.versionKind === 'markup' : d.type === 'Mark-up',
  }));
  columns.sort((a, b) => a.date.localeCompare(b.date));
  // one column per exchange date (parallel same-day drafts collapse)
  const byDate = new Map();
  for (const c of columns) {
    const prev = byDate.get(c.date);
    if (!prev) byDate.set(c.date, c);
    else prev.isMarkup = prev.isMarkup || c.isMarkup;
  }
  columns = [...byDate.values()];
  if (columns.length > 5) columns = [columns[0], ...columns.slice(-4)];
  columns.forEach((c, i) => {
    c.label = i === 0 ? 'Initial draft' : c.isMarkup ? 'Mark-up' : 'Revised draft';
  });

  const signing = bundle.events.find((e) => e.event_type === 'agreement_signed' && e.date_start);
  const definitiveDate = (signing && signing.date_start) || bundle.deal.pm_announce_date;
  if (definitiveDate) columns.push({ date: definitiveDate, label: 'Definitive agreement', eventUuid: signing ? signing.id : null });
  if (!columns.length) return null;

  const feeAsOf = (direction, date, isLast) => {
    const dated = (bundle.terminationFees || [])
      .filter((f) => f.direction === direction && (f.amount_usd || f.amount_pct_of_equity !== null))
      .map((f) => {
        const e = f.source_event_id ? eventById.get(f.source_event_id) : null;
        return { fee: f, date: (e && e.date_start) || null };
      });
    if (isLast) {
      const pick = dated.filter((d) => d.fee.tier === 'full').slice(-1)[0] || dated.slice(-1)[0];
      return pick ? feeLabel(pick.fee) : null;
    }
    const eligible = dated.filter((d) => d.date && d.date <= date).sort((a, b) => a.date.localeCompare(b.date));
    const pick = eligible.slice(-1)[0];
    return pick ? feeLabel(pick.fee) : null;
  };

  const pricedSteps = view.priceSteps.filter((s) => !s.final && s.value !== null && !s.offscale);
  const considerationAsOf = (date, isLast) => {
    if (isLast) {
      const label = considerationLabel(bundle.priceTerms);
      if (label) return label;
    }
    const eligible = pricedSteps.filter((p) => p.date <= date);
    const pick = eligible.slice(-1)[0];
    return pick ? `${pick.label}/share` : null;
  };

  const last = columns.length - 1;
  const rowDefs = [
    { term: 'Termination fee', value: (c, i) => feeAsOf('target_pays', c.date, i === last) },
    { term: 'Reverse termination fee', value: (c, i) => feeAsOf('buyer_pays', c.date, i === last) },
    { term: 'Consideration', value: (c, i) => considerationAsOf(c.date, i === last) },
  ];
  const terms = [];
  for (const def of rowDefs) {
    const values = columns.map((c, i) => def.value(c, i) || '—');
    if (values.some((v) => v !== '—')) terms.push({ term: def.term, values });
  }

  return {
    dates: columns.map((c) => c.date),
    drafts: columns.map((c) => c.label),
    terms,
  };
}

/* ---------------- v2: L2-resolved projections ---------------- */

/**
 * Overlay resolved dates onto primary mentions and drop reference mentions.
 * Occurrences with an exact resolved date ('stated'/'contained') date their
 * primary mention; 'interval'/'unresolved' mentions stay undated for the
 * point-based views (chart, milestones) — intervals render as ranges on the
 * timeline, never as invented points (invariant §5.2).
 */
function applyL2ToEvents(bundle, l2) {
  const refMentionIds = new Set(l2.references.map((r) => r.mention_id));
  const resolvedDateByMention = new Map();
  for (const occ of l2.occurrences) {
    if ((occ.date_kind === 'stated' || occ.date_kind === 'contained') && occ.date_start) {
      resolvedDateByMention.set(occ.primary_mention_id, occ.date_start);
    }
  }
  const events = bundle.events
    .filter((e) => !refMentionIds.has(e.id))
    .map((e) => {
      const resolved = resolvedDateByMention.get(e.id);
      return resolved && !e.date_start ? { ...e, date_start: resolved, date_end: resolved } : e;
    });
  return { ...bundle, events };
}

function sortOccurrences(occs, eventById) {
  return [...occs].sort((a, b) => {
    const ka = a.date_start || '9999-12-31';
    const kb = b.date_start || '9999-12-31';
    if (ka !== kb) return ka.localeCompare(kb);
    const ea = eventById.get(a.primary_mention_id);
    const eb = eventById.get(b.primary_mention_id);
    return ((ea && ea.char_start) || 0) - ((eb && eb.char_start) || 0);
  });
}

/** events[] from occurrences (D1/D2): one entry per real-world happening. */
function buildEventsV2(bundle, view, l2) {
  const targetShort = shortName(bundle.deal.pm_target);
  const dealId = bundle.deal.deal_id;
  const eventById = new Map(bundle.events.map((e) => [e.id, e]));
  const occs = l2.occurrences.filter((o) => eventById.has(o.primary_mention_id));
  const sorted = sortOccurrences(occs, eventById);

  return sorted.map((occ, i) => {
    const e = eventById.get(occ.primary_mention_id);
    const bidderName = eventBidderName(e, view, bundle.deal.pm_acquirer);
    const priced =
      bidKind(e) === 'priced' ? structuredBidComponents(e) || parseBidComponents(e.verbatim_span || '') : null;
    const resolution = l2.dateResolutionByOccurrence[occ.id] || null;
    const retellings = (l2.referencesByOccurrence[occ.id] || []).filter((r) => r.reference_kind !== 'duplicate');

    const out = {
      id: i + 1,
      date: occ.date_kind === 'unresolved' ? null : occ.date_start,
      category: eventCategory(e),
      title: buildEventTitle(e, { targetShort, bidderName }),
      description: e.narrative_summary || truncate(e.verbatim_span || '', 200),
      disclosure: e.verbatim_span || '',
      dateKind: occ.date_kind,
      occurrenceId: occ.id,
      mentionId: e.id,
    };
    if (occ.date_kind === 'interval') {
      out.dateStart = occ.date_start;
      out.dateEnd = occ.date_end;
    }
    if (resolution) out.dateResolution = { method: resolution.method, note: resolution.note || null };
    if (retellings.length) {
      out.retellings = retellings.map((r) => {
        const m = eventById.get(r.mention_id);
        return {
          kind: r.reference_kind,
          quote: m ? truncate(m.verbatim_span || '', 300) : null,
          mentionId: r.mention_id,
          deepLink: deepLink(dealId, r.mention_id),
        };
      });
    }
    if (out.category === 'bid' && bidderName) out.bidder = bidderName;
    if (out.category === 'bid' && priced && priced.value !== null) out.price = priced.value;
    return { event: e, exported: out };
  });
}

/* ---- documents from agreement lineages (D3) ---- */

const AGREEMENT_TYPE_LABELS = {
  merger_agreement: 'Merger Agreement',
  nda: 'NDA',
  exclusivity: 'Exclusivity',
  process_letter: 'Process Letter',
  disclosure_letter: 'Disclosure Letter',
  voting_support: 'Voting & Support',
  financing_commitment: 'Financing Commitment',
  cvr_agreement: 'CVR Agreement',
  other: 'Other Agreement',
};
const VERSION_KIND_LABELS = {
  initial_draft: 'Initial draft',
  markup: 'Mark-up',
  revised_draft: 'Revised draft',
  execution: 'Execution version',
  unknown: 'Version (kind under review)',
};

/**
 * documents[] + agreements[] chains from L2. No bare "Draft" rows: every
 * version names its agreement, lineage position, sender and recipient.
 */
function buildDocumentsV2(bundle, l2) {
  const dealId = bundle.deal.deal_id;
  const eventById = new Map(bundle.events.map((e) => [e.id, e]));
  const actorName = (id) => (id && l2.actorsById[id] ? l2.actorsById[id].canonical_name : null);

  const ordered = [...l2.agreements].sort((a, b) => {
    const fa = ((a.agreement_versions[0] || {}).occurred_on) || '9999';
    const fb = ((b.agreement_versions[0] || {}).occurred_on) || '9999';
    return fa.localeCompare(fb);
  });

  const docs = [];
  const chains = [];
  for (const agr of ordered) {
    const typeLabel = AGREEMENT_TYPE_LABELS[agr.agreement_type] || 'Agreement';
    const counterparty = actorName(agr.counterparty_actor_id);
    const chain = {
      id: chains.length + 1,
      agreementId: agr.id,
      type: typeLabel,
      agreementType: agr.agreement_type,
      counterparty,
      versions: [],
    };
    for (const v of agr.agreement_versions) {
      const mention = eventById.get(v.source_mention_id) || null;
      const from = actorName(v.sent_by_actor_id);
      const to = actorName(v.received_by_actor_id);
      const version = {
        date: v.occurred_on || null,
        dateKind: v.date_kind,
        versionKind: v.version_kind,
        versionSeq: v.version_seq,
        kindLabel: VERSION_KIND_LABELS[v.version_kind] || v.version_kind,
        from: from ? firmShort(from) : null,
        to: to ? firmShort(to) : null,
        mentionId: v.source_mention_id,
        quote: mention ? truncate(mention.verbatim_span || '', 240) : null,
        deepLink: deepLink(dealId, v.source_mention_id),
      };
      chain.versions.push(version);
      docs.push({
        row: {
          id: 0, // assigned after chronological sort
          date: version.date,
          name: `${typeLabel}${counterparty ? ` (${shortName(counterparty)})` : ''} — ${version.kindLabel}`,
          type: typeLabel,
          from: version.from,
          to: version.to,
          openTerms: [],
          agreementId: agr.id,
          agreementType: agr.agreement_type,
          counterparty,
          versionKind: v.version_kind,
          versionSeq: v.version_seq,
          dateKind: v.date_kind,
          chainId: chain.id,
          chainLength: agr.agreement_versions.length,
          mentionId: v.source_mention_id,
          _eventUuid: v.source_mention_id,
        },
      });
    }
    chains.push(chain);
  }

  docs.sort(
    (a, b) =>
      ((a.row.date || '9999')).localeCompare(b.row.date || '9999') ||
      a.row.chainId - b.row.chainId ||
      a.row.versionSeq - b.row.versionSeq
  );
  const flat = docs.map((d, i) => ({ ...d.row, id: i + 1 }));
  return { documents: flat, agreements: chains };
}

/* ---- conflicts from interests (D5) ---- */

const INTEREST_KIND_LABELS = {
  advisor_prior_engagement: 'Advisor — prior engagement',
  advisor_concurrent_engagement: 'Advisor — concurrent engagement',
  advisor_ownership: 'Advisor — ownership interest',
  lender_overlap: 'Lender overlap',
  director_ownership: 'Director ownership',
  director_board_seat: 'Director board seat',
  family_relationship: 'Family relationship',
  management_coc_benefits: 'Management CoC benefits',
  rollover: 'Equity rollover',
  retention: 'Retention arrangement',
};

/** conflicts[] from the interests model: divided-loyalty facts only. */
function buildInterestRows(bundle, l2) {
  const dealId = bundle.deal.deal_id;
  const eventById = new Map(bundle.events.map((e) => [e.id, e]));
  const actorName = (id) => (id && l2.actorsById[id] ? l2.actorsById[id].canonical_name : null);
  // Resolved exact dates for source mentions whose spans are undated
  // (contained-in-occasion resolution, invariant §5.2-safe).
  const resolvedDate = new Map();
  for (const occ of l2.occurrences) {
    if ((occ.date_kind === 'stated' || occ.date_kind === 'contained') && occ.date_start) {
      resolvedDate.set(occ.primary_mention_id, occ.date_start);
    }
  }

  const rows = l2.interests.map((r) => {
    const sources = (r.source_mention_ids || []).map((id) => eventById.get(id)).filter(Boolean);
    const dates = sources
      .map((s) => s.date_start || resolvedDate.get(s.id) || null)
      .filter(Boolean)
      .sort();
    return {
      id: 0,
      date: dates[0] || null,
      party: actorName(r.holder_actor_id) || '—',
      status: r.status ? r.status.charAt(0).toUpperCase() + r.status.slice(1) : 'Disclosed',
      description:
        r.description ||
        (sources[0] ? sources[0].narrative_summary || truncate(sources[0].verbatim_span || '', 300) : ''),
      interestKind: r.interest_kind,
      interestKindLabel: INTEREST_KIND_LABELS[r.interest_kind] || r.interest_kind,
      counterparty: actorName(r.counterparty_actor_id),
      amountUsd: r.amount_usd !== null && r.amount_usd !== undefined ? Number(r.amount_usd) : null,
      sources: sources.map((s) => ({
        mentionId: s.id,
        date: s.date_start || resolvedDate.get(s.id) || null,
        quote: truncate(s.verbatim_span || '', 240),
        deepLink: deepLink(dealId, s.id),
      })),
    };
  });
  rows.sort((a, b) => (a.date || '9999').localeCompare(b.date || '9999') || a.party.localeCompare(b.party));
  rows.forEach((r, i) => {
    r.id = i + 1;
  });
  return rows;
}

/** Per-advisor conflict coverage (retained surface: absence is information). */
function buildAdvisorCoverageExport(bundle) {
  return buildAdvisorCoverage(bundle)
    .map((rec) => ({
      firm: firmShort(rec.actor.canonical_name),
      fullName: rec.actor.canonical_name,
      kind: rec.kind,
      state: rec.state,
      roles: rec.roles,
      letters: rec.letters.length,
      conflictsDisclosed: rec.conflictsDisclosed.length,
      conflictsCleared: rec.conflictsCleared.length,
    }))
    .sort((a, b) => a.kind.localeCompare(b.kind) || a.firm.localeCompare(b.firm));
}

/* ---- shareholders from holdings (D7) ---- */

function buildShareholders(bundle, l2) {
  const dealId = bundle.deal.deal_id;
  const actorName = (id) => (id && l2.actorsById[id] ? l2.actorsById[id].canonical_name : null);
  return l2.holdings
    .map((h) => ({
      name: actorName(h.holder_actor_id),
      subject: actorName(h.subject_actor_id),
      stakePct: h.stake_pct !== null && h.stake_pct !== undefined ? Number(h.stake_pct) : null,
      stakeText: h.stake_text || null,
      kind: h.holder_kind || null,
      sources: (h.source_mention_ids || []).slice(0, 2).map((id) => ({ mentionId: id, deepLink: deepLink(dealId, id) })),
    }))
    .filter((h) => h.name)
    .sort((a, b) => (b.stakePct || 0) - (a.stakePct || 0) || a.name.localeCompare(b.name));
}

/** Does `subjectName` name the same company as `partyName`? Token overlap. */
function sameCompany(subjectName, partyName) {
  if (!subjectName || !partyName) return false;
  const SUFFIX = /^(inc\.?|corp\.?|corporation|co\.?|company|ltd\.?|llc|llp|lp|plc|holdings?|holding|group|the)$/i;
  const tokens = (s) =>
    String(s)
      .toLowerCase()
      .split(/[\s,]+/)
      .filter((w) => w.length >= 3 && !SUFFIX.test(w));
  const a = tokens(subjectName);
  const b = new Set(tokens(partyName));
  return a.some((t) => b.has(t));
}

/* ---- price chart data (§9 chart rules) ---- */

/**
 * Per-bidder chart series with the §9 rules pre-computed: firm cash line
 * points, contingent risers (cvrTop/cvrLabel — CVRs and any earnout, for
 * EVERY bidder), bidder exits (X markers), and exclusivity windows tinted by
 * HOLDER.
 */
function buildPriceChart(bundle, view) {
  const displayName = (b) => (b.isWinner && bundle.deal.pm_acquirer ? bundle.deal.pm_acquirer : b.name);

  const series = view.priceSeries
    .map((s) => ({
      bidder: displayName(s.bidder),
      isWinner: Boolean(s.bidder.isWinner),
      points: s.points
        .filter((p) => (p.kind === 'priced' || p.kind === 'final') && p.value !== null && !p.offscale)
        .map((p) => ({
          date: p.date,
          kind: p.kind,
          cash: p.value,
          label: p.label,
          ...(p.cvrTop ? { cvrTop: p.cvrTop, cvrLabel: p.cvrLabel } : {}),
          ...(p.cvrUnsplit ? { cvrUnsplit: true } : {}),
        })),
    }))
    .filter((s) => s.points.length);
  if (!series.length) return null;

  const inSeries = new Set(series.map((s) => s.bidder));
  const exits = view.bidders
    .filter((b) => !b.isWinner && b.madeBid && b.end && inSeries.has(displayName(b)))
    .map((b) => ({ bidder: displayName(b), date: b.end, label: `${shortName(displayName(b))} exits` }));

  const eventById = new Map(bundle.events.map((e) => [e.id, e]));
  const affiliations = new Map(Object.entries(view.affiliations || {}));
  const bidderById = new Map(view.bidders.map((b) => [b.id, b]));
  const exclusivity = (view.tints || [])
    .filter((t) => t.kind === 'exclusivity' && t.start)
    .map((t) => {
      const grantEvent = eventById.get(t.eventId);
      let holder = null;
      if (grantEvent) {
        for (const id of eventBidderEntityIds(grantEvent, affiliations)) {
          const b = bidderById.get(id);
          if (b) {
            holder = displayName(b);
            break;
          }
        }
      }
      return {
        start: t.start,
        end: t.end,
        openEnded: Boolean(t.openEnded),
        holder,
        label: holder ? `${shortName(holder)} exclusivity` : 'Exclusivity',
      };
    });

  return { series, exits, exclusivity };
}

/* ---------------- top-level assembly ---------------- */

const PM_DEAL_URL = 'https://precedent-machine.vercel.app/deals/';
const STORYLINES_DEAL_URL = 'https://deal-storylines.vercel.app/deals/';

/**
 * Build the deterministic deal object for one bundle.
 * @param {object} bundle getDealBundle output
 * @param {object} opts {tickers: {target, acquirer}}
 * @returns {{dealObject: object, eventMap: Array<{event, exported}>, gaps: object}}
 */
/**
 * Restrict bidders to entities (companies / pseudonyms). Unrolled person
 * variants ("Mr. Behring") and advisor firms mis-tagged with a bidder role
 * are extraction noise, not principals.
 */
function filterBidderEntities(view, bundle) {
  const typeById = new Map();
  const advisoryIds = new Set(); // actors seen anywhere as counsel/advisor are firms, not bidders
  for (const e of bundle.events) {
    for (const ea of e.event_actors || []) {
      if (!ea.actor) continue;
      typeById.set(ea.actor.id, ea.actor.actor_type || null);
      if (/(_legal_counsel|_financial_advisor|_specialty_counsel|_regular_counsel|_accountant)$/.test(ea.role) || ea.role === 'conflicts_counsel') {
        advisoryIds.add(ea.actor.id);
      }
    }
  }
  const { isEntity } = require('../ui/affiliation');
  const allowed = new Set(
    view.bidders
      .filter((b) => {
        if (b.pseudonym) return true;
        if (advisoryIds.has(b.id)) return false;
        const t = typeById.get(b.id);
        if (t === 'individual' || t === 'law_firm' || t === 'financial_advisor') return false;
        // actor_type is extractor-assigned and noisy ("Rob Davis" stored as
        // company) — the name-shape check is the final gate.
        return isEntity({ canonical_name: b.name, is_pseudonym: b.pseudonym });
      })
      .map((b) => b.id)
  );
  return {
    ...view,
    bidders: view.bidders.filter((b) => allowed.has(b.id)),
    priceSeries: view.priceSeries.filter((s) => allowed.has(s.bidder.id)),
  };
}

/**
 * When no bidder name-matches the PM acquirer (PE shells: BCPE Pequod = Bain,
 * Antlia = Brookfield), infer the selected bidder: the entity whose last
 * priced bid equals the signed per-share cash, else the entity with the
 * latest priced bid.
 */
function inferWinner(view, bundle) {
  if (view.bidders.some((b) => b.isWinner)) return view;
  const cash = bundle.priceTerms && bundle.priceTerms.per_share_cash ? Number(bundle.priceTerms.per_share_cash) : null;
  let pick = null;
  if (cash !== null) {
    for (const s of view.priceSeries) {
      const lastPriced = s.points.filter((p) => p.kind === 'priced' && p.value !== null).slice(-1)[0];
      if (lastPriced && Math.abs(lastPriced.value - cash) < 0.005) pick = s.bidder.id;
    }
  }
  if (!pick) {
    let lastDate = '';
    for (const s of view.priceSeries) {
      const lastPriced = s.points.filter((p) => p.kind === 'priced' && p.value !== null).slice(-1)[0];
      if (lastPriced && lastPriced.date > lastDate) {
        lastDate = lastPriced.date;
        pick = s.bidder.id;
      }
    }
  }
  if (!pick) return view;
  return {
    ...view,
    bidders: view.bidders.map((b) => (b.id === pick ? { ...b, isWinner: true, inferredWinner: true } : b)),
    priceSeries: view.priceSeries.map((s) =>
      s.bidder.id === pick ? { ...s, bidder: { ...s.bidder, isWinner: true, inferredWinner: true } } : s
    ),
  };
}

function buildDealObject(bundle, opts = {}) {
  // v2: with an L2 graph on the bundle, project the RESOLVED layer. The
  // "core" bundle folds reference mentions away and overlays resolved exact
  // dates so every derived view (chart, milestones, parties) reads L2 truth.
  const l2 = bundle.l2 && Array.isArray(bundle.l2.occurrences) && bundle.l2.occurrences.length ? bundle.l2 : null;
  const coreBundle = l2 ? applyL2ToEvents(bundle, l2) : bundle;

  let view = buildDealView(coreBundle);
  view = filterBidderEntities(view, coreBundle);
  view = inferWinner(view, coreBundle);
  view = { ...view, priceSteps: flattenPriceSteps(view.priceSeries) };
  const gaps = {}; // field -> reason (null-field ledger for the report + _provenance nullReasons)

  const signing = coreBundle.events.find((e) => e.event_type === 'agreement_signed' && e.date_start);
  const announced = coreBundle.events.some((e) => e.event_type === 'announcement') || Boolean(bundle.deal.pm_announce_date);
  const firstOutreach = (view.milestones || []).find((m) => m.label === 'first outreach');

  const signingDate = signing ? signing.date_start : null;
  if (!signingDate) gaps.signingDate = 'no dated agreement_signed event extracted';
  const firstContactDate = firstOutreach ? firstOutreach.date : null;
  if (!firstContactDate) gaps.firstContactDate = 'no dated outreach event extracted';

  const status = signing ? (announced ? 'Signed — Announced' : 'Signed') : announced ? 'Announced' : null;

  // Final per-share price. All-cash deals: definitive price_terms cash.
  // Mixed cash+stock: the cash column alone understates the headline
  // per-share value, so use the last priced bid (extractors store per-share
  // USD values); price_terms cash is the fallback.
  const pt0 = bundle.priceTerms || null;
  const lastPriced = view.priceSteps.filter((s) => !s.final && s.value !== null && !s.offscale).slice(-1)[0] || null;
  let finalPrice = null;
  let finalPriceSource = null;
  if (pt0 && pt0.per_share_cash && !pt0.per_share_stock_ratio) {
    finalPrice = Number(pt0.per_share_cash);
    finalPriceSource = 'price_terms.per_share_cash';
  } else if (lastPriced) {
    finalPrice = lastPriced.value;
    finalPriceSource = 'last priced bid event (per-share value; consideration includes stock)';
  } else if (pt0 && pt0.per_share_cash) {
    finalPrice = Number(pt0.per_share_cash);
    finalPriceSource = 'price_terms.per_share_cash (cash component of mixed consideration)';
  }
  if (finalPrice === null) {
    gaps.perSharePrice =
      bundle.priceTerms && bundle.priceTerms.per_share_stock_ratio
        ? 'stock-for-stock consideration; no per-share cash price exists'
        : 'no per-share cash price in price_terms or any priced bid event';
  }

  const enterpriseValue = fmtEnterpriseValue(bundle.dealValueUsd);
  if (!enterpriseValue) gaps.enterpriseValue = 'PM deals.value_usd is null (WP6 deal-value source); enrichment may fill from a stated figure';

  const bidHistory = buildBidHistory(view, bundle.deal.pm_acquirer);
  const exportedEvents = l2 ? buildEventsV2(bundle, view, l2) : buildEvents(coreBundle, view);
  const parties = buildParties(coreBundle, view);
  const conflicts = l2 ? buildInterestRows(bundle, l2) : buildConflictRows(coreBundle, exportedEvents);
  if (l2 && !conflicts.length) {
    gaps.conflicts =
      'the v2 interests model resolved no divided-loyalty facts for this deal (deal-mechanic contingencies and voting/support agreements are excluded by design)';
  }

  let documents;
  let agreementChains = null;
  if (l2 && l2.agreements.length) {
    const built = buildDocumentsV2(bundle, l2);
    documents = built.documents;
    agreementChains = built.agreements;
  } else {
    documents = buildDocuments(coreBundle, view, exportedEvents);
  }

  const termsEvolution = buildTermsEvolution(coreBundle, view, exportedEvents, documents);
  const funnel = buildFunnel(coreBundle, view, bidHistory);
  const metrics = buildMetrics({ bundle: coreBundle, view, bidHistory, firstContactDate, signingDate, finalPrice, enterpriseValue });

  const winner = view.bidders.find((b) => b.isWinner);
  const bidders = [
    ...(winner ? [bundle.deal.pm_acquirer] : []),
    ...view.bidders.filter((b) => !b.isWinner && b.madeBid).map((b) => b.name),
  ];

  // CVR block: price_terms first; the winner's last CVR-decomposed bid point
  // and contingent_arrangements fill the gaps (Dyax has no price_terms row but
  // a fully decomposed $33.30 + $4.00 CVR final bid).
  const pt = bundle.priceTerms || {};
  const winnerForCvr = view.bidders.find((b) => b.isWinner);
  const winnerSeries = winnerForCvr ? view.priceSeries.find((s) => s.bidder.id === winnerForCvr.id) : null;
  const lastCvrPoint = winnerSeries
    ? winnerSeries.points.filter((p) => p.kind === 'priced' && p.cvrTop && p.value !== null).slice(-1)[0]
    : null;
  const cvrArrangement = (bundle.contingentArrangements || []).find(
    (a) => /cvr|contingent value right/i.test(`${a.payout_trigger || ''} ${a.verbatim_span || ''}`)
  );
  const cvrPresent = Boolean(pt.cvr_present) || Boolean(lastCvrPoint);
  const cvrs = {
    present: cvrPresent,
    maxValuePerShare: !cvrPresent
      ? null
      : pt.cvr_max_value
        ? Number(pt.cvr_max_value)
        : lastCvrPoint
          ? Math.round((lastCvrPoint.cvrTop - lastCvrPoint.value) * 100) / 100
          : null,
    impliedValueInclCvr: cvrPresent && pt.implied_value_incl_cvr ? Number(pt.implied_value_incl_cvr) : null,
    triggerDescription: !cvrPresent
      ? null
      : cvrArrangement && cvrArrangement.payout_trigger
        ? cvrArrangement.payout_trigger
        : pt.structure_notes && typeof pt.structure_notes.notes === 'string' && /cvr|contingent/i.test(pt.structure_notes.notes)
          ? pt.structure_notes.notes
          : null,
  };

  const competing = view.bidders.filter((b) => !b.isWinner && b.madeBid);

  // shareholders (D7): holdings attach to the party whose shares they hold.
  // Subject-matched rows first; a holder whose subject actor is noise
  // (upstream actor-merge issue, flagged holding_missing_subject) only lands
  // on the target if that holder is not already attributed elsewhere.
  if (l2 && l2.holdings.length) {
    const shareholders = buildShareholders(bundle, l2);
    const placed = new Set();
    const attach = (party, sh) => {
      if (!party) return;
      (party.shareholders = party.shareholders || []).push(sh);
      placed.add(sh.name);
    };
    const unmatched = [];
    for (const sh of shareholders) {
      /** @type {any} */
      const party = parties.find((p) => sameCompany(sh.subject, p.name));
      if (party) attach(party, sh);
      else unmatched.push(sh);
    }
    for (const sh of unmatched) {
      if (placed.has(sh.name)) continue; // already attributed via a subject-matched row
      attach(parties.find((p) => p.role === 'Target') || parties[0], sh);
    }
  }

  // §4.3 basis objects for computed metrics (premium/matching-period bases
  // are finalized post-enrichment in lib/export/basis.js finalizeBases).
  const bases = buildDeterministicBases({ bundle: coreBundle, view, metrics, finalPriceSource });

  // §9 chart rules data: per-bidder CVR risers, exits, holder-tinted exclusivity
  const priceChart = buildPriceChart(coreBundle, view);

  // Terms source: positions ledger when landed, projection fallback otherwise.
  let termsSource = 'fallback';
  let termThreads = null;
  let postureMarkers = null;
  if (bundle.positionsData && bundle.positionsData.source === 'positions') {
    termsSource = 'positions';
    const actorsById = { ...(bundle.actorsById || {}), ...(l2 ? l2.actorsById : {}) };
    termThreads = buildTermThreads({ positions: bundle.positionsData.positions, actorsById, dealId: bundle.deal.deal_id });
    postureMarkers = buildPostureMarkers({ postures: bundle.positionsData.postures, actorsById });
  }

  const dealObject = {
    deal_id: bundle.deal.deal_id,
    pmDealUrl: `${PM_DEAL_URL}${bundle.deal.deal_id}`,
    storylinesDealUrl: `${STORYLINES_DEAL_URL}${bundle.deal.deal_id}`,
    target: bundle.deal.pm_target,
    targetTicker: (opts.tickers && opts.tickers.target) || null,
    acquirer: bundle.deal.pm_acquirer,
    acquirerTicker: (opts.tickers && opts.tickers.acquirer) || null,
    competingBidder: competing.length ? competing[0].name : null,
    announcementDate: bundle.deal.pm_announce_date || null,
    sector: bundle.deal.pm_sector || null,
    signingDate,
    firstContactDate,
    perSharePrice: finalPrice,
    enterpriseValue,
    unaffectedPrice: null, // ENRICH
    premium: null, // ENRICH
    status,
    bidders,
    cvrs,
    metrics,
    bidHistory: bidHistory.map(({ eventId, ...row }) => row),
    events: exportedEvents.map((x) => x.exported),
    parties,
    conflicts: conflicts.map(({ eventId, ...row }) => row),
    documents: documents.map(({ _eventUuid, ...row }) => row),
    funnel,
    termsEvolution,
    // v2 additive fields (null / absent under the v1 raw-mention projection)
    agreements: agreementChains,
    advisorCoverage: l2 ? buildAdvisorCoverageExport(coreBundle) : null,
    priceChart,
    termsSource,
    termThreads,
    postureMarkers,
    resolved: l2
      ? {
          resolverVersion: l2.resolverVersion,
          occurrences: exportedEvents.length,
          references: l2.references.length,
          retellings: l2.references.filter((r) => r.reference_kind !== 'duplicate').length,
          dateKinds: exportedEvents.reduce((m, x) => {
            const k = x.exported.dateKind || 'stated';
            m[k] = (m[k] || 0) + 1;
            return m;
          }, {}),
        }
      : null,
    _basis: bases,
    _provenance: {},
  };
  if (finalPriceSource) dealObject._provenance.perSharePrice = { source: finalPriceSource };
  for (const [field, reason] of Object.entries(gaps)) {
    dealObject._provenance[field] = { ...(dealObject._provenance[field] || {}), nullReason: reason };
  }

  return { dealObject, view, exportedEvents, documents, gaps };
}

module.exports = {
  buildDealObject,
  buildEventTitle,
  buildBidHistory,
  buildEvents,
  buildEventsV2,
  buildParties,
  buildConflictRows,
  buildInterestRows,
  buildDocuments,
  buildDocumentsV2,
  buildShareholders,
  buildPriceChart,
  buildFunnel,
  buildMetrics,
  buildTermsEvolution,
  applyL2ToEvents,
  eventCategory,
  roundLabel,
  bidClusters,
  fmtEnterpriseValue,
  documentTypeAndName,
  CONFLICT_TYPES,
  AGREEMENT_TYPE_LABELS,
  VERSION_KIND_LABELS,
  INTEREST_KIND_LABELS,
};
