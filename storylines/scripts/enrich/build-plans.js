#!/usr/bin/env node
/* eslint-disable no-console */
// step-6/7 enrichment — PLAN GENERATOR.
//
// Emits db/crosswalk/enrich/<slug>.json: the auditable patch plan for each
// deal. Two kinds of content, both text-grounded:
//
//   (a) PER-DEAL decisions, hand-derived from the filing text (the endgame
//       retypes, the F10 pause/resume recovery, the aggregate-actor cohorts).
//       Every entry names the span it rests on.
//   (b) CORPUS-WIDE rule passes over verbatim spans — attribute population,
//       participant side assignment, cohort_note de-misuse. A rule only fires
//       when its marker is IN THE SPAN: absence yields no attribute, never a
//       default (Ben's prelabel-pass instruction).
//
// Vocabulary is read from db/seeds/vocab/*.json and every emitted attribute
// key/value is validated against it (Principle 7). Anything the text needs
// that v1.4 does not carry is written to db/crosswalk/enrich/PENDING-VOCAB.json
// for Ben — never minted here.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { loadCache, filingText, PLAN_DIR } = require('./lib-plan');
const { sanitizeQuote, actionLineageKey, deterministicUuid } = require('../../lib/mapping/lineage');

function resolveByName(actors, dealId, name) {
  let c = actors.filter((a) => a.canonical_name === name);
  if (c.length > 1) { const s = c.filter((x) => x.deal_id === dealId); if (s.length === 1) c = s; }
  if (c.length !== 1) throw new Error(`party_name '${name}' resolves to ${c.length} actors`);
  return c[0].id;
}
function newActorIdFor(plan, name) {
  const a = (plan.new_actors || []).find((x) => x.canonical_name === name);
  return a ? deterministicUuid(`actor:${plan.deal_id}:${name}`) : null;
}

const VOCAB = path.join(__dirname, '..', '..', 'db', 'seeds', 'vocab');
const attrDoc = JSON.parse(fs.readFileSync(path.join(VOCAB, 'attributes.json'), 'utf8'));
const typeDoc = JSON.parse(fs.readFileSync(path.join(VOCAB, 'action_types.json'), 'utf8'));
const TYPES = new Set(typeDoc.action_types.map((t) => t.key));
const PROPOSED_TYPES = new Set(typeDoc.action_types.filter((t) => t.status === 'proposed').map((t) => t.key));
const DIMS = new Map();
for (const d of attrDoc.dimensions) DIMS.set(d.dimension, new Set((d.values || []).map((v) => String(v.key))));
// Free-text dimensions (registered with no closed value list).
const FREE_TEXT = new Set(['reengagement_timeline', 'board_impression', 'deadline_date']);
// Registered-by-the-committed-transition-seed / pre-registered-fixture keys that
// attributes.json v1.4 does not carry. Written, and reported as pending vocab.
const PENDING_KEYS = new Map([
  ['process', 'phase-transitions/tracks.js + tests/gold/phases/envestnet.expected.json key on attrs.process; attributes.json v1.4 registers process_scope instead'],
]);
const PENDING_VALUES = new Map([
  ['scope=process', 'db/seeds/vocab/phase-transitions.json discussions_terminated[scope=process] (OWNER REVIEW note: "the step-7 adjudication should stamp it on full-process rows"); attributes.json scope = {specific_items,limited,full} applies_to diligence_access_granted only'],
]);
const pendingHits = new Map();

function checkAttrs(where, attrs) {
  for (const [k, v] of Object.entries(attrs || {})) {
    if (k.startsWith('_')) continue;
    if (!DIMS.has(k)) {
      if (PENDING_KEYS.has(k)) { pendingHits.set(k, (pendingHits.get(k) || 0) + 1); continue; }
      throw new Error(`${where}: attribute dimension '${k}' is not in attributes.json v1.4 (Principle 7)`);
    }
    if (FREE_TEXT.has(k)) continue;
    if (!DIMS.get(k).has(String(v))) {
      const pk = `${k}=${v}`;
      if (PENDING_VALUES.has(pk)) { pendingHits.set(pk, (pendingHits.get(pk) || 0) + 1); continue; }
      throw new Error(`${where}: '${v}' is not a registered value of '${k}' (Principle 7)`);
    }
  }
}
function checkType(where, t) {
  if (!t) return;
  if (!TYPES.has(t)) throw new Error(`${where}: action_type '${t}' is not in the v1.4 registry (Principle 7)`);
  // status='proposed' types are REGISTERED (they carry phase-transition entries
  // and pre-registered fixture expectations) but await Ben's sign-off; using
  // one is reported, never treated as an invention.
  if (PROPOSED_TYPES.has(t)) pendingHits.set(`type:${t}`, (pendingHits.get(`type:${t}`) || 0) + 1);
}

/* ------------------------------------------------------------------ */
/* corpus-wide: participant side + cohort_note de-misuse               */
/* ------------------------------------------------------------------ */

// cohort_note is being used as a party-ROLE label. Where the label names a
// side, the side is recoverable losslessly. (Verified: on the 2,511 rows that
// already carry a side the note->side mapping is 100% consistent.)
const NOTE_SIDE = {
  target: 'target', target_financial_advisor: 'target', target_legal_counsel: 'target',
  target_regular_counsel: 'target', target_specialty_counsel: 'target', target_shareholder: 'target',
  bidder: 'bidder', bidder_legal_counsel: 'bidder', bidder_financial_advisor: 'bidder',
  bidder_specialty_counsel: 'bidder', bidder_shareholder: 'bidder',
};
// cohort_note values that duplicate `side` exactly and carry nothing else:
// safe to clear once side is set. The advisor/role labels are NOT cleared —
// there is no column to move them to (see PENDING-VOCAB schema item).
const NOTE_REDUNDANT = new Set(['bidder', 'target']);

// Individuals/entities on the ACQUIRER side whose participant rows carry no
// side. Each was confirmed against an introducing sentence in the filing
// ("Richard Kramer ... of Goodyear", "Dr. Flemming Ornskov, Chief Executive
// Officer of Shire", ...). Everything else under management / director /
// special_committee_member is target-side by the same reading.
const BIDDER_SIDE_ACTORS = {
  'cooper-tire-rubber-company': ['6506cac9', 'e3756fb0', 'dfa7b4ef', '8042bc9e'],
  'covance-inc': ['77b56b31', 'fc6ff80f'],
  'dyax-corp': ['7a33d0c6', '1760581d', '23ce4396'],
  'kraft-foods-group-inc': ['b9ce04f1', '80b8dcf6', 'f4dc74c1', 'b0ccb79a', '2315c3f6', '1cd3942c', 'b36aaf43', '5e4c9710', '7f15eee9', '6539a2cc'],
  'prometheus-biosciences-inc': ['b97b7b87', '37860994'],
  'redfin-corporation': ['6bc50d96', '525489b0', 'bd023155', 'd611f441'],
  'skywater-technology-inc': ['01ebddc1', 'fdd5473a'],
  'topbuild-corp': ['2ea75e6d', '6c8b6d60', '460b35e5', 'ca01e91b', 'd20a5091', '9c76edf9', '712ace20', 'b4d75c75', '0910b275', '97de1b78', '7f8361ff'],
  'forest-city-realty-trust-inc': ['e60f9a6f', '64c6f232', 'baa86ca4'],
  'metsera-inc': ['30f2eb8c'],
};
// Third parties that belong to NEITHER side: no side is asserted (a null side
// here is a fact, not a hole).
const NO_SIDE_NOTES = new Set(['activist', 'regulator', 'litigant']);
const NO_SIDE_ACTORS = new Set(['86836e55', 'c5b973bf', '68bdaa64', 'b08ca5cc']);
// Internal-side notes: board/management/committee sit on the TARGET side
// unless the actor is listed above.
const INTERNAL_NOTES = new Set(['management', 'director', 'special_committee_member', 'other', 'financing_source']);

/* ------------------------------------------------------------------ */
/* corpus-wide: attribute rules over the verbatim span                 */
/* ------------------------------------------------------------------ */

const has = (s, re) => re.test(s);
const DATE_RE = /\b(January|February|March|April|May|June|July|August|September|October|November|December)\s+\d{1,2},\s+\d{4}\b/;

/** @returns {object} attrs supported BY THE SPAN (never a default). */
function attrsFromSpan(type, span, row) {
  const s = span || '';
  const a = {};
  switch (type) {
    case 'ioi_submitted':
      if (has(s, /\brevised\b|\brevision\b|\bfurther revised\b|\bincreased its (offer|proposal)\b|\bimproved (its )?(offer|proposal)\b/i)) a.revision = 'revised';
      else if (has(s, /\binitial\b|\bRound 1 indication\b|\bfirst (written )?proposal\b/i)) a.revision = 'initial';
      if (has(s, /\bbest and final\b/i)) a.proposal_nature = 'best_and_final_claimed';
      else if (has(s, /\bnon-?binding\b/i)) a.proposal_nature = 'non_binding';
      else if (has(s, /\bbinding (proposal|offer)\b/i)) a.proposal_nature = 'binding';
      break;
    case 'approach_made':
      if (has(s, /\bre-?engage\b|\bre-?approach\b|\bresume\b|\bagain\b/i)) a.first_contact = 'false';
      if (has(s, /\$\d|\bper share\b|\bprice in the range\b/)) { a.terms_indicated = 'true'; a.substance = 'specific'; }
      else if (has(s, /\bgeneral in nature\b|\bintroductory\b|\bbecome (better )?acquainted\b/i)) { a.terms_indicated = 'false'; a.substance = 'generic'; }
      break;
    case 'discussions_paused':
      if (has(s, /\bat that time\b|\bat this time\b|\bfor the time being\b|\bnot prepared to proceed\b/i)) a.firmness = 'qualified';
      else if (has(s, /\bno further substantive contact\b|\bpetered out\b|\bdid not (further )?continue\b|\bfaded\b/i)) a.firmness = 'soft';
      else if (has(s, /\bwould not\b|\bwill not\b|\bceased\b/i)) a.firmness = 'definitive';
      break;
    case 'discussions_terminated':
      if (has(s, /\bterminat|\bceased\b|\bconcluded the\b|\bdeclining to participate\b|\bwould not be continuing\b|\bended without\b/i)) a.firmness = 'definitive';
      else if (has(s, /\bat that time\b|\bat this time\b/i)) a.firmness = 'qualified';
      break;
    case 'party_withdrew_from_process':
    case 'bid_withdrawn':
      if (has(s, /\bnotified\b|\binformed\b|\bsubmitted a letter\b|\bstated that\b|\bcommunicated\b|\bwithdrew\b|\bre-?affirmed\b/i)) a.withdrawal_mode = 'stated';
      if (type === 'party_withdrew_from_process' && has(s, /\bterminat|\bwould not be continuing\b|\bdid not wish to continue\b|\bwithdrew\b/i)) a.firmness = 'definitive';
      break;
    case 'interest_declined_at_outreach':
      if (has(s, /\bdeclin|\bnotified\b|\binformed\b|\bindicated (that )?it (was )?(not|un)/i)) a.decline_mode = 'stated';
      else if (has(s, /\bdid not respond\b|\bno response\b/i)) a.decline_mode = 'silent';
      break;
    case 'diligence_session_held':
      if (has(s, /\bmanagement presentation\b/i)) a.session_kind = 'management_presentation';
      else if (has(s, /\bsite visit\b|\bfacility tour\b|\bvisited the\b/i)) a.session_kind = 'site_visit';
      else if (has(s, /\bexpert\b/i)) a.session_kind = 'expert_session';
      break;
    case 'deadline_imposed':
    case 'deadline_lapsed': {
      if (has(s, /\bfinal bids?\b|\bfinal proposals?\b/i)) a.deadline_subject = 'final_bids';
      else if (has(s, /\brevised proposal\b/i)) a.deadline_subject = 'revised_proposal';
      else if (has(s, /\bindications? of interest\b/i)) a.deadline_subject = 'ioi';
      else if (has(s, /\bvoid if not accepted\b|\baccepted by\b|\bexpire\b/i)) a.deadline_subject = 'response';
      else if (has(s, /\bsign(ing|ed)?\b/i)) a.deadline_subject = 'signing';
      else if (has(s, /\bexclusivity\b/i)) a.deadline_subject = 'exclusivity_expiry';
      if (has(s, /\bvoid if not accepted\b|\bwould be due by\b|\bmust\b|\bfinal\b|\bwould expire\b/i)) a.deadline_bindingness = 'firm';
      const m = DATE_RE.exec(s);
      if (m && !row.attrs.deadline_date) a.deadline_date = m[0];
      break;
    }
    case 'diligence_access_granted':
      if (has(s, /\b(virtual|online) data room\b|\bdata room\b/i)) a.scope = 'full';
      else if (has(s, /\blimited\b/i)) a.scope = 'limited';
      break;
    case 'market_check_outreach_made':
      if (has(s, /\bbroad outreach\b|\bprocess letter\b|\bsolicit(ed)? their participation\b|\bstrategic process\b/i)) a.check_type = 'hard';
      else if (has(s, /\bhigh-level\b|\bconfidential(ly)? (high-level )?conversations\b|\binformal\b|\bgauge\b/i)) a.check_type = 'soft';
      break;
    case 'draft_exchanged':
      if (has(s, /\binitial draft\b|\bfirst draft\b/i)) a._document_stage = 'initial_draft';
      else if (has(s, /\bmark-?up\b/i)) a._document_stage = 'markup';
      else if (has(s, /\brevised draft\b|\bfurther revised\b/i)) a._document_stage = 'revised_draft';
      break;
    case 'document_executed':
      a._document_stage = 'execution';
      break;
    case 'public_statement_issued':
      if (has(s, /\bcommenced the strategic process\b|\bstrategic (review|process)\b.{0,40}\b(commenc|launch|initiat|explor)/i)) a.statement_subject = 'strategic_review_launched';
      else if (has(s, /\bconcluded the strategic process\b|\bstandalone basis\b/i)) a.statement_subject = 'strategic_review_concluded_no_deal';
      else if (has(s, /\bstep down\b|\bChief Executive Officer\b.{0,60}\beffective\b/i)) a.statement_subject = 'management_change';
      else if (has(s, /\bcommercial partnership\b/i)) a.statement_subject = 'commercial_partnership';
      else if (has(s, /\bearnings\b|\bfourth quarter\b|\bquarterly results\b/i)) a.statement_subject = 'earnings';
      else if (has(s, /\bNomination Window\b|\bnomination\b/i)) a.statement_subject = 'director_nomination_window';
      break;
    case 'media_report_published':
      if (has(s, /\bspeculation\b|\brumor\b|\breporting market speculation\b|\bexploring (a )?(possible )?sale\b/i)) a.report_kind = 'deal_rumor';
      break;
    case 'board_reviewed_projections':
      if (has(s, /\bdirected\b.{0,40}\brevis/i)) a.disposition = 'directed_revisions';
      else if (has(s, /\bapproved\b/i)) a.disposition = 'approved';
      else if (has(s, /\breviewed\b/i)) a.disposition = 'reviewed';
      break;
    case 'diligence_request_issued':
      if (has(s, /\breverse due diligence\b|\bdiligence on (QXO|the (acquir|buy))/i)) a.reverse = 'true';
      break;
    default:
      break;
  }
  return a;
}

/**
 * Derived attributes: facts the NARRATIVE STRUCTURE establishes rather than a
 * word in the span. Kept separate from attrsFromSpan so the provenance of each
 * assertion stays legible, and each carries its own `why`.
 *   context  {pre_signing}  — an IOI dated before the deal's own
 *     document_executed[agreement_type=merger_agreement] is by construction a
 *     pre-signing bid (context=topping is per-deal, from the text).
 *   revision {initial}      — the FIRST written proposal by a given actor set
 *     in a deal is that party's initial bid; later ones only get 'revised'
 *     when the span says so (the supersedes chain carries the round number).
 *   on_behalf_of            — "as directed by our Board" / "the committee
 *     directed" names the principal the conveyance was made for.
 */
function derivedAttrs(type, row, dealCtx) {
  const a = {};
  const s = row.span || '';
  if (type === 'ioi_submitted') {
    if (dealCtx.signedOn && row.on && row.on < dealCtx.signedOn) a.context = 'pre_signing';
    const key = (row.participants || []).filter((p) => p.role === 'actor').map((p) => p.pid).sort().join('|');
    if (key && dealCtx.firstIoiByActor.get(key) === row.id) a.revision = 'initial';
  }
  if (has(s, /\bas directed by (our|the) Board\b|\bthe Board directed\b|\bdirected by the Board\b|\bthe Board instructed\b|\bmessage directed by the Board\b|\bat the (instruction|direction) of the [A-Za-z ]*board\b/i)) a.on_behalf_of = 'board';
  else if (has(s, /\b(initial )?transaction committee (directed|instructed|approved)\b|\bas directed by the (initial )?transaction committee\b|\bthe committee directed\b/i)) a.on_behalf_of = 'committee';
  return a;
}

/** First-class column population (channel / valence / response disposition). */
function columnsFromSpan(type, span) {
  const s = span || '';
  const out = {};
  if (has(s, /\bpress release\b/i)) out.channel = 'press_release';
  else if (has(s, /\bby telephone\b|\bphone (call|conversation)\b|\bcalled\b|\bspoke (by|on the) (telephone|phone)\b|\bcall with\b/i)) out.channel = 'call';
  else if (has(s, /\bvideoconference\b|\bvia video\b|\bvideo conference\b/i)) out.channel = 'videoconference';
  else if (has(s, /\bmet in person\b|\bin-person meeting\b|\bin person\b/i)) out.channel = 'meeting';
  else if (has(s, /\bemailed\b|\bby email\b/i)) out.channel = 'email';
  else if (has(s, /\bsent a letter\b|\bletter to\b|\bsubmitted a letter\b/i)) out.channel = 'letter';
  if (type === 'public_statement_issued' || type === 'transaction_announced') out.publicity = 'public';
  return out;
}

/* ------------------------------------------------------------------ */
/* per-deal, text-grounded decisions                                   */
/* ------------------------------------------------------------------ */

const DEAL_PLANS = require('./deal-decisions');

/* ------------------------------------------------------------------ */

function main() {
  const { actors, deals } = loadCache();
  const actorById = new Map(actors.map((a) => [a.id, a]));
  fs.mkdirSync(PLAN_DIR, { recursive: true });
  const summary = [];

  for (const [slug, cache] of Object.entries(deals)) {
    const dealId = cache.deal.deal_id;
    const explicit = DEAL_PLANS[slug] ? DEAL_PLANS[slug]({ cache, slug, dealId, filingText, sanitizeQuote }) : {};
    const plan = {
      deal: slug,
      deal_id: dealId,
      target: cache.deal.pm_target,
      generated_by: 'scripts/enrich/build-plans.js',
      extractor_version: 'mapping-v1.4.0-enrich',
      new_actors: explicit.new_actors || [],
      updates: [],
      participant_updates: [],
      participant_inserts: explicit.participant_inserts || [],
      new_actions: explicit.new_actions || [],
    };
    const explicitUpdateIds = new Set((explicit.updates || []).map((u) => u.id));
    const explicitPartRows = new Set((explicit.participant_updates || []).map((p) => p.prow));

    // (a) explicit per-deal decisions come first and win.
    for (const u of explicit.updates || []) {
      checkType(`${slug}/${u.id}`, u.action_type);
      checkAttrs(`${slug}/${u.id}`, u.attrs_set);
      plan.updates.push(u);
    }
    for (const p of explicit.participant_updates || []) plan.participant_updates.push(p);
    for (const n of plan.new_actions) { checkType(`${slug}/new/${n.key}`, n.action_type); checkAttrs(`${slug}/new/${n.key}`, n.attrs); }

    // R7 tie-break discipline: lib/resolve/tracks.js sortActions() breaks
    // same-date ties on INPUT ORDER, and the live loader orders by actions.id.
    // A cohort CHILD row emitted from the same span+date as its ROOT must
    // therefore carry an id that sorts after the root's, or the 19-party split
    // would create the cohort and the 44-party outreach would become its child.
    // The emission ordinal is part of the lineage key, so we pick the smallest
    // ordinal that satisfies the constraint — deterministic and replayable.
    for (const n of plan.new_actions) {
      if (!n.sort_after) continue;
      const anchor = cache.actions.find((r) => r.id.startsWith(n.sort_after));
      if (!anchor) throw new Error(`${slug}/${n.key}: sort_after anchor ${n.sort_after} not found`);
      const parts = n.participants.map((p) => ({
        party_id: p.party_id || newActorIdFor(plan, p.party_name) || resolveByName(actors, dealId, p.party_name),
        role: p.role,
      }));
      let ord = n.ordinal || 0;
      for (; ord < n.ordinal + 200; ord += 1) {
        const lk = actionLineageKey({ filing_version_id: n.fv, char_start: n.cs, char_end: n.ce }, parts, ord);
        if (deterministicUuid(`action:${lk}`) > anchor.id) break;
      }
      if (ord >= n.ordinal + 200) throw new Error(`${slug}/${n.key}: no ordinal <${n.ordinal + 200} sorts after ${anchor.id}`);
      if (ord !== n.ordinal) {
        n._ordinal_note = `emission ordinal raised ${n.ordinal} -> ${ord} so the row id sorts after ${anchor.id} (R7 same-date tie-break; see build-plans.js)`;
        n.ordinal = ord;
      }
    }

    // (b) corpus-wide rule passes over every current row.
    const typeOf = (row) => (explicit.updates || []).find((u) => u.id === row.id.slice(0, 8) || u.id === row.id)?.action_type || row.type;
    const signedRow = cache.actions.find((r) => typeOf(r) === 'document_executed' && r.agreement_type === 'merger_agreement' && r.on);
    const dealCtx = { signedOn: signedRow ? signedRow.on : null, firstIoiByActor: new Map() };
    for (const row of [...cache.actions].sort((x, y) => String(x.on || '9999').localeCompare(String(y.on || '9999')))) {
      if (typeOf(row) !== 'ioi_submitted') continue;
      const key = row.participants.filter((p) => p.role === 'actor').map((p) => p.pid).sort().join('|');
      if (key && !dealCtx.firstIoiByActor.has(key)) dealCtx.firstIoiByActor.set(key, row.id);
    }
    for (const row of cache.actions) {
      const type = typeOf(row);
      const attrs = { ...derivedAttrs(type, row, dealCtx), ...attrsFromSpan(type, row.span, row) };
      const cols = columnsFromSpan(type, row.span);
      const docStage = attrs._document_stage; delete attrs._document_stage;
      const set = {};
      for (const [k, v] of Object.entries(attrs)) if (row.attrs[k] === undefined) set[k] = v;
      const colSet = {};
      if (docStage && !row.document_stage) colSet.document_stage = docStage;
      if (cols.channel && !row.channel) colSet.channel = cols.channel;
      if (cols.publicity && !row.publicity) colSet.publicity = cols.publicity;
      if (Object.keys(set).length || Object.keys(colSet).length) {
        checkAttrs(`${slug}/${row.id}`, set);
        const existing = plan.updates.find((u) => u.id === row.id.slice(0, 8) || u.id === row.id);
        if (existing) {
          existing.attrs_set = { ...set, ...(existing.attrs_set || {}) };
          for (const [k, v] of Object.entries(colSet)) if (existing[k] === undefined) existing[k] = v;
        } else {
          plan.updates.push({ id: row.id.slice(0, 8), attrs_set: set, ...colSet, why: 'span-rule attribute population (scripts/enrich/build-plans.js)' });
        }
      }

      // participant side + cohort_note
      for (const p of row.participants) {
        if (explicitPartRows.has(p.prow)) continue;
        const upd = {};
        if (!p.side) {
          const note = p.cohort_note;
          const short = p.pid.slice(0, 8);
          if (NO_SIDE_ACTORS.has(short) || NO_SIDE_NOTES.has(note)) {
            // deliberate: third parties get no side
          } else if (NOTE_SIDE[note]) {
            upd.side = NOTE_SIDE[note];
          } else if (INTERNAL_NOTES.has(note)) {
            upd.side = (BIDDER_SIDE_ACTORS[slug] || []).includes(short) ? 'bidder' : 'target';
          }
        }
        const finalSide = upd.side || p.side;
        if (p.cohort_note && NOTE_REDUNDANT.has(p.cohort_note) && finalSide === p.cohort_note && (p.card || 1) === 1) {
          upd.cohort_note = null;
        }
        if (Object.keys(upd).length) {
          plan.participant_updates.push({ prow: p.prow, ...upd, why: 'II.4 track membership: side from the deal-scoped party reading; cohort_note cleared where it merely restated the side' });
        }
      }
    }

    fs.writeFileSync(path.join(PLAN_DIR, `${slug}.json`), `${JSON.stringify(plan, null, 1)}\n`);
    summary.push({
      deal: slug, updates: plan.updates.length, participant_updates: plan.participant_updates.length,
      participant_inserts: plan.participant_inserts.length, new_actions: plan.new_actions.length,
      new_actors: plan.new_actors.length,
    });
  }

  console.table(summary);
  const totals = summary.reduce((m, r) => { for (const k of ['updates', 'participant_updates', 'participant_inserts', 'new_actions', 'new_actors']) m[k] = (m[k] || 0) + r[k]; return m; }, {});
  console.log('TOTALS', JSON.stringify(totals));
  if (pendingHits.size) {
    console.log('\npending-vocab keys used (reported for Ben, not minted):');
    for (const [k, n] of pendingHits) console.log(`  ${k} x${n} — ${PENDING_KEYS.get(k) || PENDING_VALUES.get(k)}`);
  }
  fs.writeFileSync(
    path.join(PLAN_DIR, 'PENDING-VOCAB.json'),
    `${JSON.stringify(require('./pending-vocab')(Object.fromEntries(pendingHits)), null, 1)}\n`
  );
}
main();
