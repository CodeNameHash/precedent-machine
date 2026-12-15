// Event titles that don't bury the lede (Ben, 2026-07-26, verbatim): "Don't
// just say 'Document Executed' say 'Pfizer NDA signed' or similar - don't bury
// the lede. same with advisor engaged etc."
//
// WHAT THIS IS, AND WHY IT IS NOT INVENTED PROSE (IV.5 rule 2)
// -----------------------------------------------------------
// Every string this module can emit is a PRESENTATION LABEL for a combination
// of typed fields, in exactly the same category as `action_types.display_label`
// (which is itself a hand-written English rendering of a registry key). The
// module never reads the filing text, never paraphrases a span, and never
// consults a model. A title is a pure function of:
//
//   actions.action_type              (registry key)
//   action_types.family / display_label
//   actions.agreement_type, document_stage, channel, valence, publicity, cause
//   actions.attrs                    (registry-governed jsonb)
//   action_participants.role/side/cardinality  + actors.canonical_name/actor_type
//
// If a template's required field is absent, the rule declines and the next
// rule down (family default, then `display_label`) supplies the title. So the
// worst case is exactly today's behaviour, never a guess.
//
// Each rule returns `{ text, rule }`; the `rule` id is what tests/report
// against, so a title can always be traced to the fields that produced it.

'use strict';

/* ------------------------------------------------------------------ labels */

// Registry-derived display labels. Values come from db/seeds/vocab/
// attributes.json (`values[].display_label`); where a phrasing reads badly
// inside a sentence-shaped title, the title-voice variant is given here and
// the registry label is left untouched.
const AGREEMENT_LABEL = {
  nda: 'NDA',
  merger_agreement: 'Merger Agreement',
  exclusivity: 'Exclusivity Agreement',
  process_letter: 'Process letter',
  disclosure_letter: 'Disclosure letter',
  voting_support: 'Voting & Support Agreement',
  financing_commitment: 'Financing commitment',
  cvr_agreement: 'CVR Agreement',
  other: 'Agreement',
};

const DRAFT_STAGE_PREFIX = {
  initial_draft: 'First draft',
  revised_draft: 'Revised draft',
  markup: 'Mark-up',
  execution: 'Execution version',
};

const RESPONSE_VERB = {
  accept: 'accepts',
  reject: 'rejects',
  counter: 'counters',
  decline_to_respond: 'declines to respond to',
  defer: 'defers',
  conditional_accept: 'accepts, with conditions,',
  ignored: 'leaves unanswered',
};

const DETERMINATION_PHRASE = {
  could_reasonably_lead: 'Board finds the proposal could lead to a superior offer',
  superior: 'Board determines the proposal is superior',
  not_superior: 'Board determines the proposal is not superior',
  take_no_action: 'Board resolves to take no action',
};

const PROPOSAL_NATURE_WORD = {
  binding: 'binding',
  non_binding: 'non-binding',
  indicative: 'indicative',
  firm: 'firm',
  best_and_final_claimed: 'best-and-final',
  solicited: 'solicited',
  unsolicited: 'unsolicited',
};

const DILIGENCE_SCOPE_PHRASE = {
  full: 'full data-room access',
  limited: 'limited diligence access',
  specific_items: 'access to specific diligence items',
};

const DEADLINE_SUBJECT_PHRASE = {
  response: 'a response',
  final_bids: 'final bids',
  revised_proposal: 'a revised proposal',
  signing: 'signing',
  diligence: 'diligence',
  exclusivity: 'exclusivity',
  proposal: 'a proposal',
};

const CAUSE_LABEL = {
  price_disagreement: 'price',
  financing: 'financing',
  timeline: 'timeline',
  market_volatility: 'market volatility',
  regulatory: 'regulatory',
  capability: 'fit',
  partner_unavailable: 'partner unavailable',
};

const SESSION_KIND_PHRASE = {
  management_presentation: 'Management presentation',
  site_visit: 'Site visit',
  expert_session: 'Expert session',
  q_and_a: 'Diligence Q&A session',
  functional_session: 'Functional diligence session',
};

const CATALYST_LABEL = {
  clinical_data: 'clinical data readout',
  earnings: 'earnings release',
  guidance_change: 'guidance change',
  ceo_transition: 'CEO transition',
  financing: 'financing',
  board_election: 'board election',
  nomination_window: 'director nomination window',
  other: 'catalyst event',
};

const STATEMENT_SUBJECT_PHRASE = {
  earnings: 'earnings',
  financing: 'financing',
  clinical_results: 'clinical results',
  strategic_review_launched: 'the launch of a strategic review',
  strategic_review_concluded_no_deal: 'the strategic review concluding without a deal',
  director_nomination_window: 'the director nomination window',
  board_election: 'the board election',
  deal_rumor_response: 'the deal rumour',
  process_update: 'a process update',
  commercial_partnership: 'a commercial partnership',
  management_change: 'a management change',
  other: null,
};

const TERM_LABEL = {
  price_per_share: 'per-share price',
  aggregate_value: 'aggregate value',
  consideration_mix: 'consideration mix',
  cvr: 'the CVR',
  collar: 'the collar',
  premium: 'premium',
  termination_fee: 'the termination fee',
  reverse_termination_fee: 'the reverse termination fee',
  expense_reimbursement: 'expense reimbursement',
  ticking_fee: 'the ticking fee',
  no_shop: 'the no-shop',
  go_shop: 'the go-shop',
  matching_rights: 'matching rights',
  fiduciary_out: 'the fiduciary out',
  board_recommendation_change: 'change of recommendation',
  exclusivity: 'exclusivity',
  confidentiality_terms: 'confidentiality terms',
  nda_standstill: 'the standstill',
  dadw_waiver: "the don't-ask-don't-waive waiver",
  due_diligence_scope: 'diligence scope',
  reverse_due_diligence: 'reverse diligence',
  financing_condition: 'the financing condition',
  financing_commitment: 'financing commitments',
  guarantee: 'the guarantee',
  specific_performance: 'specific performance',
  antitrust_efforts: 'the antitrust efforts covenant',
  divestiture_cap: 'the divestiture cap',
  outside_date: 'the outside date',
  mac_definition: 'the MAC definition',
  closing_conditions: 'closing conditions',
  stockholder_approval_mechanics: 'approval mechanics',
  voting_support: 'voting support',
  rollover: 'equity rollover',
  management_retention: 'management retention',
  treatment_of_awards: 'treatment of equity awards',
  dividend_policy: 'dividend policy',
  interim_operating_covenants: 'interim operating covenants',
  governance_social_terms: 'governance terms',
  failed_deal_economic_interest: 'the failed-deal economic interest',
};

// attrs.kind on interest_disclosed / interest_cleared_or_recused. Not a
// registry dimension (open jsonb), so unknown values fall through to humanize.
const INTEREST_KIND_PHRASE = {
  related_party: 'a related-party interest',
  contingent_payout: 'a contingent payout',
  ownership: 'an ownership interest',
  director_conflict: 'a director conflict',
  family: 'a family relationship',
  employment: 'an employment interest',
};

const CHANNEL_SESSION_WORD = {
  call: 'call',
  videoconference: 'videoconference',
  meeting: 'meeting',
  email: 'exchange',
  letter: 'exchange',
};

/* ----------------------------------------------------------------- helpers */

function humanize(key) {
  if (!key) return null;
  const s = String(key).replace(/_/g, ' ').trim();
  return s ? s.charAt(0).toUpperCase() + s.slice(1) : null;
}

/**
 * Title-voice party name: strip trailing corporate designators from a stored
 * canonical name ("Metsera, Inc." -> "Metsera"). A deterministic presentation
 * transform of a stored field — same category as display_label rendering, no
 * new information. Applied repeatedly ("X Holding Corporation" -> "X").
 */
const CORP_SUFFIX = /(,\s*|\s+)(inc\.?|incorporated|corp\.?|corporation|company|co\.?|plc|llc|l\.l\.c\.|lp|l\.p\.|ltd\.?|limited|holdings?|group|n\.v\.|s\.a\.|a\/s|ag|se)\s*$/i;
function shortName(name) {
  if (!name) return name;
  let s = String(name).trim();
  for (let i = 0; i < 3; i += 1) {
    const next = s.replace(CORP_SUFFIX, '').trim();
    if (next === s) break;
    // "Goldman Sachs & Co. LLC" must stop at "Goldman Sachs & Co.", never
    // strand a trailing conjunction ("Goldman Sachs &").
    if (/(?:&|\+|\band)$/i.test(next)) break;
    s = next;
  }
  // Never shorten to nothing ("Company" alone stays as stored).
  return s || String(name).trim();
}

/**
 * The board, named for its company. v5's board actor rows are canonicalised
 * as "Board (<Target>)"; in title voice that reads "<Target> board". With no
 * target on record the bare institutional label stands.
 */
function boardLabel(targetName, kind = 'board') {
  const t = targetName ? shortName(targetName) : null;
  const noun = kind === 'committee' ? 'special committee' : 'board';
  return t ? `${t} ${noun}` : noun === 'board' ? 'Board' : 'Special committee';
}

/** "Board (Metsera)" -> "Metsera board"; any other name passes through shortName. */
function titleVoiceName(name) {
  if (!name) return name;
  const m = /^board\s*\((.+)\)\s*$/i.exec(String(name).trim());
  if (m) return `${shortName(m[1])} board`;
  const c = /^(?:special\s+)?committee\s*\((.+)\)\s*$/i.exec(String(name).trim());
  if (c) return `${shortName(c[1])} special committee`;
  return shortName(name);
}

/** Lower-case a humanised fragment for mid-sentence use. */
function lower(s) {
  return s ? String(s).charAt(0).toLowerCase() + String(s).slice(1) : s;
}

/** Join names the way a lawyer writes them: "A", "A and B", "A, B and C". */
function joinNames(names) {
  const list = names.filter(Boolean);
  if (!list.length) return null;
  if (list.length === 1) return list[0];
  if (list.length === 2) return `${list[0]} and ${list[1]}`;
  return `${list.slice(0, -1).join(', ')} and ${list[list.length - 1]}`;
}

/** Sentence-case the first character without touching the rest (names keep caps). */
function sentence(s) {
  if (!s) return s;
  return String(s).charAt(0).toUpperCase() + String(s).slice(1);
}

const ADVISOR_TYPES = new Set(['financial_advisor', 'law_firm']);

/**
 * Typed accessors over one action's rows. Every getter returns null when the
 * ledger does not carry the field — no getter ever infers.
 */
function makeContext(input) {
  const {
    actionType = null,
    family = null,
    displayLabel = null,
    agreementType = null,
    documentStage = null,
    channel = null,
    valence = null,
    publicity = null,
    cause = null,
    attrs = {},
    participants = [],
    targetName = null,
    acquirerName = null,
    // Typed offer economics from the action's own consideration package
    // (lib/server/merger-brief-adapter.js): {price: number, allCash: boolean}.
    // Stored fields, not read from prose.
    offer = null,
  } = input || {};

  const a = attrs && typeof attrs === 'object' ? attrs : {};
  const named = participants.filter((p) => p && p.name);

  const bySide = (side) => named.filter((p) => p.side === side);
  const companies = (list) => list.filter((p) => p.actorType === 'company');

  /** The single acting party, or null when the ledger records 0 or 2+. */
  const soleActor = () => {
    const actors = named.filter((p) => p.role === 'actor');
    return actors.length === 1 ? actors[0] : null;
  };

  /**
   * Bidder-side companies, in rank order (acting first). SYSTEMIC RULE
   * (Ben, 2026-07-27, issue 5 — "renew discussions with Pfizer and Party 1"
   * was titled with one name): when the ledger records TWO bidder-side
   * companies, a title never silently picks one — it names them all, or the
   * rule declines. Sort-and-take-first was a guess dressed as a rule.
   */
  const bidderCompanies = () => {
    const pool = companies(bySide('bidder'));
    const rank = (p) => (p.role === 'actor' ? 0 : p.role === 'counterparty' ? 1 : 2);
    const ranked = pool.slice().sort((x, y) => rank(x) - rank(y) || String(x.name).localeCompare(String(y.name)));
    const seen = new Set();
    return ranked.filter((p) => (seen.has(p.name) ? false : seen.add(p.name)));
  };
  const bidder = () => bidderCompanies()[0] || null;

  /** Target-side company (usually the target itself). */
  const targetSide = () => {
    const pool = companies(bySide('target'));
    if (!pool.length) return null;
    const rank = (p) => (p.role === 'actor' ? 0 : 1);
    return pool.slice().sort((x, y) => rank(x) - rank(y))[0];
  };

  const advisors = () => named.filter((p) => ADVISOR_TYPES.has(p.actorType));

  /**
   * The other side of a two-sided action, named. Prefers the bidder-side
   * company (that is the party a reader is tracking), falling back to any
   * company that is not the deal target.
   */
  const counterparty = () => {
    const b = bidder();
    if (b) return b;
    const others = companies(named).filter((p) => !targetName || p.name !== targetName);
    return others.length === 1 ? others[0] : null;
  };

  /**
   * Who acted on the target's behalf, per the typed on_behalf_of attribute.
   * NOTE (Ben, 2026-07-27): on_behalf_of records whose DIRECTION the act
   * carried, not who performed it — the recorded actor participant performs.
   * Callers that want the performer must prefer soleActor()/targetSide().
   */
  const principal = () => {
    if (a.on_behalf_of === 'board') return boardLabel(targetName, 'board');
    if (a.on_behalf_of === 'committee') return boardLabel(targetName, 'committee');
    const t = targetSide();
    return t ? titleVoiceName(t.name) : null;
  };

  /** Largest recorded participant cardinality (aggregate actors, II.2). */
  const cardinality = () => {
    const n = Math.max(0, ...participants.map((p) => Number(p && p.cardinality) || 0));
    return n > 1 ? n : null;
  };

  return {
    actionType,
    family,
    displayLabel,
    agreementType,
    documentStage,
    channel,
    valence,
    publicity,
    cause,
    attrs: a,
    targetName,
    acquirerName,
    soleActor,
    bidder,
    targetSide,
    advisors,
    counterparty,
    principal,
    cardinality,
    offer: offer && Number.isFinite(Number(offer.price)) ? { price: Number(offer.price), allCash: Boolean(offer.allCash) } : null,
    boardLabel: (kind) => boardLabel(targetName, kind),
    participantsAll: () => named,
    actorName: () => {
      const s = soleActor();
      return s ? titleVoiceName(s.name) : null;
    },
    bidderName: () => {
      const all = bidderCompanies();
      if (!all.length) return null;
      return joinNames(all.map((p) => titleVoiceName(p.name)));
    },
    /** True when the row records more than one bidder-side company. */
    bidderPlural: () => bidderCompanies().length > 1,
    counterpartyName: () => {
      const c = counterparty();
      return c ? titleVoiceName(c.name) : null;
    },
    advisorNames: () => advisors().map((p) => p.name),
    advisorSide: () => {
      const list = advisors();
      const side = list.find((p) => p.side);
      return side ? side.side : null;
    },
    agreementLabel: () => (agreementType ? AGREEMENT_LABEL[agreementType] || humanize(agreementType) : null),
  };
}

/* ------------------------------------------------------------------- rules */

/** `document_executed` — the rule Ben named: "Pfizer NDA signed". */
function documentExecuted(c) {
  const label = c.agreementLabel();
  if (!label) return null;
  // An NDA/exclusivity/voting agreement is *with* somebody — name them, that
  // is the lede. The Merger Agreement is the deal itself and needs no party.
  const partyBearing = new Set(['nda', 'exclusivity', 'voting_support', 'process_letter', 'financing_commitment']);
  const cp = partyBearing.has(c.agreementType) ? c.counterpartyName() : null;
  if (cp) return { text: `${cp} ${label} signed`, rule: 'document_executed:agreement_type+counterparty' };
  return { text: `${label} signed`, rule: 'document_executed:agreement_type' };
}

function draftExchanged(c) {
  const label = c.agreementLabel();
  const stage = c.documentStage ? DRAFT_STAGE_PREFIX[c.documentStage] : null;
  if (label && stage) {
    return { text: `${stage} of the ${label} exchanged`, rule: 'draft_exchanged:agreement_type+document_stage' };
  }
  if (label) return { text: `${label} draft exchanged`, rule: 'draft_exchanged:agreement_type' };
  return null;
}

function advisorEngaged(c) {
  const names = joinNames(c.advisorNames());
  if (!names) return null;
  const side = c.advisorSide();
  return {
    text: side ? `${names} engaged (${side})` : `${names} engaged`,
    rule: side ? 'advisor_engaged:advisor+side' : 'advisor_engaged:advisor',
  };
}

function advisorPhrase(c, verb, ruleBase) {
  const names = joinNames(c.advisorNames());
  if (!names) return null;
  return { text: `${names} ${verb}`, rule: `${ruleBase}:advisor` };
}

function proposalResponse(c) {
  // Ben, 2026-07-27, on the Jan 23 Metsera row: "the board didn't respond to
  // Novo - see the text - representatives of Metsera did." The ledger agrees:
  // the actor participant is the company; on_behalf_of='board' records whose
  // DIRECTION the response carried. So the performer named in the title is
  // the recorded ACTOR, and the board appears only as the direction-giver.
  // The performer is the TARGET-SIDE acting participant only: v5 tags the
  // bidder role='actor' on response rows too (it is the party under
  // discussion), and the bidder cannot be the one responding.
  const targetActors = c.participantsAll().filter((p) => p.role === 'actor' && p.side !== 'bidder');
  const performer = targetActors.length === 1 ? titleVoiceName(targetActors[0].name) : null;
  const who = performer || c.principal();
  const whose = c.bidderName();
  const directed =
    performer && (c.attrs.on_behalf_of === 'board' || c.attrs.on_behalf_of === 'committee') && !/\b(board|committee)\b/i.test(performer)
      ? `, as directed by the ${c.attrs.on_behalf_of === 'board' ? 'board' : 'special committee'}`
      : '';
  const src = performer ? 'actor' : 'principal';
  const noun = c.bidderPlural() ? 'proposals' : 'proposal';
  const verb = c.valence ? RESPONSE_VERB[c.valence] : null;
  if (verb) {
    if (who && whose) {
      return { text: `${who} ${verb} ${whose} ${noun}${directed}`, rule: `proposal_response_given:valence+${src}+bidder` };
    }
    if (who) return { text: `${who} ${verb} the proposal${directed}`, rule: `proposal_response_given:valence+${src}` };
    if (whose) {
      return {
        text: `${whose} proposal ${c.valence === 'reject' ? 'rejected' : lower(humanize(c.valence))}`,
        rule: 'proposal_response_given:valence+bidder',
      };
    }
    return null;
  }
  // Valence is only recorded on 28 of the corpus's response rows, so the
  // no-valence path carries most of them. Naming who answered whom is still
  // the lede, and both names are stored fields.
  if (who && whose) return { text: `${who} responds to ${whose}${directed}`, rule: `proposal_response_given:${src}+bidder` };
  if (whose) return { text: `Response given to ${whose}`, rule: 'proposal_response_given:bidder' };
  return null;
}

function ioiSubmitted(c) {
  const who = c.bidderName() || c.actorName();
  if (!who) return null;
  const plural = c.bidderName() ? c.bidderPlural() : false;
  const revision = c.attrs.revision === 'revised' ? 'revised' : c.attrs.revision === 'initial' ? 'initial' : null;
  const nature = c.attrs.proposal_nature ? PROPOSAL_NATURE_WORD[c.attrs.proposal_nature] : null;
  if (c.attrs.context === 'topping') {
    // Ben, 2026-07-27: "should be 'Novo Nordisk makes a topping bid'".
    return {
      text:
        revision === 'revised'
          ? `${who} ${plural ? 'raise their' : 'raises its'} topping bid`
          : `${who} ${plural ? 'make' : 'makes'} a topping bid`,
      rule: 'ioi_submitted:context=topping',
    };
  }
  // One consistent voice (Ben, 2026-07-27): always an article, nature named
  // whenever the ledger records it — "submits a revised non-binding proposal",
  // never bare "submits non-binding proposal" next to "submits a proposal".
  const words = [revision === 'revised' ? 'revised' : null, nature].filter(Boolean).join(' ');
  // Two bidders on one row ("both Pfizer and Party 2 sent non-binding
  // proposals") conjugate and pluralise: "submit … proposals".
  const verb = plural ? 'submit' : 'submits';
  const noun = plural ? 'proposals' : 'proposal';
  const article = plural ? '' : /^[aeiou]/i.test(words) ? 'an ' : 'a ';
  return {
    text: words ? `${who} ${verb} ${article}${words} ${noun}` : `${who} ${verb} ${plural ? 'proposals' : 'a proposal'}`,
    rule: words ? 'ioi_submitted:bidder+revision/nature' : 'ioi_submitted:bidder',
  };
}

/** "$30.00" — local render so this module stays dependency-free. */
function usdTitle(n) {
  return `$${Number(n).toFixed(2)}`;
}

function approachMade(c) {
  const who = c.actorName() || c.bidderName();
  if (!who) return null;
  if (c.attrs.first_contact === true || c.attrs.first_contact === 'true') {
    return { text: `${who} makes first contact`, rule: 'approach_made:first_contact=true' };
  }
  // Ben, 2026-07-27: "'Pfizer makes an approach' is ambiguous - say Pfizer
  // makes an offer at $30 per share in cash". The price is the action's own
  // consideration package (typed), never parsed from the span.
  if (c.offer) {
    const cash = c.offer.allCash ? ' in cash' : '';
    return { text: `${who} makes an offer at ${usdTitle(c.offer.price)} per share${cash}`, rule: 'approach_made:offer_price' };
  }
  // terms_indicated=false: the approach signalled intent to bid, no terms.
  // Ben, 2026-07-27: "'Party 2 makes an approach' is too vague. we need to
  // say 'Party 2 indicates it will make an offer'".
  if (c.attrs.terms_indicated === false || c.attrs.terms_indicated === 'false') {
    return { text: `${who} indicates it will make an offer`, rule: 'approach_made:terms_indicated=false' };
  }
  if (c.attrs.first_contact === false || c.attrs.first_contact === 'false') {
    return { text: `${who} re-opens discussions`, rule: 'approach_made:first_contact=false' };
  }
  const other = c.counterpartyName();
  return other && other !== who
    ? { text: `${who} approaches ${other}`, rule: 'approach_made:actor+counterparty' }
    : { text: `${who} makes an approach`, rule: 'approach_made:actor' };
}

function negotiationSession(c) {
  const word = c.channel ? CHANNEL_SESSION_WORD[c.channel] : null;
  const other = c.counterpartyName();
  if (word && other) return { text: `Negotiation ${word} with ${other}`, rule: 'negotiation_session_held:channel+counterparty' };
  if (word) return { text: `Negotiation ${word}`, rule: 'negotiation_session_held:channel' };
  if (other) return { text: `Negotiation session with ${other}`, rule: 'negotiation_session_held:counterparty' };
  return null;
}

function exclusivityWith(c, phrase, rule) {
  const who = c.bidderName();
  return who ? { text: phrase(who), rule: `${rule}:bidder` } : null;
}

function diligenceAccess(c) {
  const scope = c.attrs.scope ? DILIGENCE_SCOPE_PHRASE[c.attrs.scope] : null;
  const who = c.counterpartyName();
  if (scope && who) return { text: `${who} granted ${scope}`, rule: 'diligence_access_granted:scope+counterparty' };
  if (scope) return { text: `${sentence(scope)} granted`, rule: 'diligence_access_granted:scope' };
  if (who) return { text: `${who} granted diligence access`, rule: 'diligence_access_granted:counterparty' };
  return null;
}

function deadlineImposed(c) {
  // Ben, 2026-07-27: "'Deadline set for a response — November 6, 2025' by
  // who - to who?" Name the imposer and the party it binds whenever the
  // participant rows carry them; degrade a field at a time, never invent.
  const subject = c.attrs.deadline_subject ? DEADLINE_SUBJECT_PHRASE[c.attrs.deadline_subject] || lower(humanize(c.attrs.deadline_subject)) : null;
  const when = typeof c.attrs.deadline_date === 'string' && c.attrs.deadline_date.trim() ? c.attrs.deadline_date.trim() : null;
  const who = c.actorName();
  const other = c.counterpartyName();
  const tail = [subject ? ` for ${subject}` : '', when ? ` — ${when}` : ''].join('');
  if (who && other && other !== who) {
    return { text: `${who} sets ${other} a deadline${tail}`, rule: 'deadline_imposed:actor+counterparty' };
  }
  if (who) return { text: `${who} sets a deadline${tail}`, rule: 'deadline_imposed:actor' };
  if (subject && when) return { text: `Deadline set for ${subject} — ${when}`, rule: 'deadline_imposed:subject+date' };
  if (subject) return { text: `Deadline set for ${subject}`, rule: 'deadline_imposed:subject' };
  if (when) return { text: `Deadline set — ${when}`, rule: 'deadline_imposed:date' };
  return null;
}

function discussionsEvent(c, verbPhrase, rule) {
  const other = c.counterpartyName();
  const reason = c.cause ? CAUSE_LABEL[c.cause] || lower(humanize(c.cause)) : null;
  const head = other ? `${other} discussions ${verbPhrase}` : `Discussions ${verbPhrase}`;
  const text = reason ? `${head} over ${reason}` : head;
  return { text, rule: `${rule}:${[other && 'counterparty', reason && 'cause'].filter(Boolean).join('+') || 'default'}` };
}

function marketCheck(c) {
  const kind = c.attrs.check_type === 'soft' ? 'Soft market check' : c.attrs.check_type === 'hard' ? 'Hard market check' : null;
  const n = c.cardinality();
  const head = kind || 'Market-check outreach';
  if (n) return { text: `${head} — ${n} parties contacted`, rule: `market_check_outreach_made:${kind ? 'check_type+' : ''}cardinality` };
  return kind ? { text: kind, rule: 'market_check_outreach_made:check_type' } : null;
}

function termPosition(c) {
  const raw = c.attrs.term_keys;
  const keys = String(raw || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  if (!keys.length) return null;
  if (keys.length === 1) {
    const label = TERM_LABEL[keys[0]] || lower(humanize(keys[0]));
    return { text: `Position stated on ${label}`, rule: 'term_position_stated:term_keys[1]' };
  }
  return { text: `Position stated on ${keys.length} terms`, rule: 'term_position_stated:term_keys[n]' };
}

function interestDisclosure(c, verb, rule) {
  const who = c.actorName();
  const kind = c.attrs.kind ? INTEREST_KIND_PHRASE[c.attrs.kind] || lower(humanize(c.attrs.kind)) : null;
  if (who && kind) return { text: `${who} ${verb} ${kind}`, rule: `${rule}:actor+kind` };
  if (kind) return { text: `${sentence(kind)} ${verb === 'discloses' ? 'disclosed' : 'cleared'}`, rule: `${rule}:kind` };
  if (who) return { text: `${who} ${verb} an interest`, rule: `${rule}:actor` };
  return null;
}

/** Prefix a fixed phrase with the sole acting party when one is recorded. */
function actorPhrase(c, verbPhrase, rule, fallback) {
  const who = c.actorName();
  if (who) return { text: `${who} ${verbPhrase}`, rule: `${rule}:actor` };
  return fallback ? { text: fallback, rule: `${rule}:default` } : null;
}

/** Fixed phrase, no field required beyond the action type itself. */
const fixed = (text, rule) => () => ({ text, rule: `${rule}:type` });

/**
 * Per-action-type rules. Every one of the 84 registry keys appears here; a
 * rule returning null falls through to the family default and then to
 * `action_types.display_label`.
 */
const TYPE_RULES = {
  /* F1 — process initiation & outreach */
  approach_made: approachMade,
  meeting_requested: (c) => actorPhrase(c, 'requests a meeting', 'meeting_requested', 'Meeting requested'),
  process_letter_issued: (c) => actorPhrase(c, 'issues a process letter', 'process_letter_issued', 'Process letter issued'),
  market_check_outreach_made: marketCheck,
  interest_declined_at_outreach: (c) => actorPhrase(c, 'declines to engage', 'interest_declined_at_outreach', 'Approach declined'),
  strategic_review_initiated: fixed('Strategic review begins', 'strategic_review_initiated'),

  /* F2 — IOIs & bids */
  ioi_submitted: ioiSubmitted,
  counterproposal_made: (c) => actorPhrase(c, 'counters', 'counterproposal_made', 'Counterproposal made'),
  bid_withdrawn: (c) => {
    const who = c.bidderName() || c.actorName();
    if (!who) return { text: 'Bid withdrawn', rule: 'bid_withdrawn:default' };
    const plural = c.bidderName() ? c.bidderPlural() : false;
    return { text: `${who} ${plural ? 'withdraw their bids' : 'withdraws its bid'}`, rule: 'bid_withdrawn:bidder' };
  },

  /* F3 — responses & price negotiation */
  proposal_response_given: proposalResponse,
  negotiation_session_held: negotiationSession,
  term_position_stated: termPosition,
  improvement_demanded: (c) => actorPhrase(c, 'demands improved terms', 'improvement_demanded', 'Improved terms demanded'),
  deadline_imposed: deadlineImposed,
  terms_agreed_in_principle: fixed('Terms agreed in principle', 'terms_agreed_in_principle'),
  bid_guidance_given: (c) => {
    const other = c.counterpartyName();
    return other
      ? { text: `Bid guidance given to ${other}`, rule: 'bid_guidance_given:counterparty' }
      : { text: 'Bid guidance given', rule: 'bid_guidance_given:default' };
  },
  deadline_lapsed: fixed('Deadline passes', 'deadline_lapsed'),
  process_update_given: (c) => {
    const other = c.counterpartyName();
    return other
      ? { text: `Process update given to ${other}`, rule: 'process_update_given:counterparty' }
      : { text: 'Process update given', rule: 'process_update_given:default' };
  },
  bid_solicited: fixed('Bids solicited', 'bid_solicited'),

  /* F4 — exclusivity */
  exclusivity_requested: (c) => exclusivityWith(c, (w) => `${w} requests exclusivity`, 'exclusivity_requested'),
  exclusivity_granted: (c) => exclusivityWith(c, (w) => `${w} granted exclusivity`, 'exclusivity_granted'),
  exclusivity_declined: (c) => exclusivityWith(c, (w) => `Exclusivity declined to ${w}`, 'exclusivity_declined'),
  exclusivity_extended: (c) => exclusivityWith(c, (w) => `${w} exclusivity extended`, 'exclusivity_extended'),
  exclusivity_terminated: (c) => exclusivityWith(c, (w) => `${w} exclusivity ends`, 'exclusivity_terminated'),

  /* F6 — diligence */
  diligence_access_granted: diligenceAccess,
  diligence_session_held: (c) => {
    const kind = c.attrs.session_kind ? SESSION_KIND_PHRASE[c.attrs.session_kind] || humanize(c.attrs.session_kind) : null;
    if (!kind) return null;
    // Ben, 2026-07-27 (global): "it needs to be clear who gave the management
    // presentation to who - so Party 3 receives management presentation".
    const other = c.counterpartyName();
    if (other && c.attrs.session_kind === 'management_presentation') {
      return { text: `${other} receives management presentation`, rule: 'diligence_session_held:session_kind+counterparty' };
    }
    if (other) return { text: `${kind} with ${other}`, rule: 'diligence_session_held:session_kind+counterparty' };
    return { text: kind, rule: 'diligence_session_held:session_kind' };
  },
  diligence_request_issued: (c) =>
    c.attrs.reverse === true || c.attrs.reverse === 'true'
      ? { text: 'Reverse diligence request issued', rule: 'diligence_request_issued:reverse' }
      : null,
  information_withheld: (c) => {
    const other = c.counterpartyName();
    return other
      ? { text: `Information withheld from ${other}`, rule: 'information_withheld:counterparty' }
      : { text: 'Information withheld', rule: 'information_withheld:default' };
  },
  projections_delivered: (c) => {
    // Ben, 2026-07-27: "'projection delivered' needs to be 'Metsera Board
    // meets; Management presents projections'". Typed basis: the row's own
    // participant list carries the board actor ("Board (X)") and a management
    // actor — when both are recorded, the delivery IS the board sitting.
    const named = c.participantsAll();
    const hasBoard = named.some((p) => /^board\s*\(/i.test(p.name) || p.name === 'Board');
    const hasMgmt = named.some((p) => /\bmanagement\b/i.test(p.name));
    if (hasBoard && hasMgmt) {
      return {
        text: `${sentence(c.boardLabel('board'))} meets; management presents projections`,
        rule: 'projections_delivered:board+management_present',
      };
    }
    if (hasBoard) {
      return { text: `Projections presented to the ${c.boardLabel('board')}`, rule: 'projections_delivered:board_present' };
    }
    const other = c.counterpartyName();
    return other
      ? { text: `${other} receives projections`, rule: 'projections_delivered:counterparty' }
      : { text: 'Projections delivered', rule: 'projections_delivered:default' };
  },
  reverse_diligence_conducted: fixed('Reverse diligence on the buyer', 'reverse_diligence_conducted'),
  diligence_information_provided: (c) => {
    const kind = typeof c.attrs.information_kind === 'string' ? c.attrs.information_kind.split(',')[0].trim() : null;
    return kind
      ? { text: `${sentence(lower(humanize(kind)))} provided in diligence`, rule: 'diligence_information_provided:information_kind' }
      : null;
  },

  /* F7 — board & committee. Ben, 2026-07-27: "'Board meets' needs to be
     'Metsera board meets'" — every board phrase names its company. */
  board_met: (c) => ({ text: `${sentence(c.boardLabel('board'))} meets`, rule: 'board_met:target' }),
  special_committee_met: (c) => ({ text: `${sentence(c.boardLabel('committee'))} meets`, rule: 'special_committee_met:target' }),
  special_committee_formed: fixed('Special committee formed', 'special_committee_formed'),
  board_authorized_action: (c) => ({ text: `${sentence(c.boardLabel('board'))} authorises action`, rule: 'board_authorized_action:target' }),
  board_determination_made: (c) =>
    c.valence && DETERMINATION_PHRASE[c.valence]
      ? { text: DETERMINATION_PHRASE[c.valence].replace(/^Board/, sentence(c.boardLabel('board'))), rule: 'board_determination_made:valence' }
      : null,
  board_recommendation_changed: (c) => ({
    text: `${sentence(c.boardLabel('board'))} changes its recommendation`,
    rule: 'board_recommendation_changed:target',
  }),
  director_recused: (c) => actorPhrase(c, 'recuses', 'director_recused', 'Director recuses'),
  board_reviewed_projections: (c) => {
    const b = sentence(c.boardLabel('board'));
    const d = c.attrs.disposition;
    if (d === 'approved') return { text: `${b} approves the projections`, rule: 'board_reviewed_projections:disposition' };
    if (d === 'directed_revisions') return { text: `${b} sends the projections back for revision`, rule: 'board_reviewed_projections:disposition' };
    if (d === 'reviewed') return { text: `${b} reviews the projections`, rule: 'board_reviewed_projections:disposition' };
    return null;
  },
  conflict_discussed_by_board: (c) => ({ text: `${sentence(c.boardLabel('board'))} discusses a conflict`, rule: 'conflict_discussed_by_board:target' }),

  /* F8 — advisors & conflicts */
  advisor_engaged: advisorEngaged,
  advisor_conflict_disclosed: (c) => advisorPhrase(c, 'discloses a conflict', 'advisor_conflict_disclosed'),
  advisor_conflict_cleared: (c) => advisorPhrase(c, 'conflict cleared', 'advisor_conflict_cleared'),
  advisor_disclosure_letter_delivered: (c) => advisorPhrase(c, 'delivers its disclosure letter', 'advisor_disclosure_letter_delivered'),
  advisor_role_changed: (c) => advisorPhrase(c, 'role changes', 'advisor_role_changed'),
  fairness_opinion_delivered: (c) => advisorPhrase(c, 'delivers its fairness opinion', 'fairness_opinion_delivered'),

  /* F9 — alternatives & go-shop */
  market_check_forgone: (c) => ({ text: `${sentence(c.boardLabel('board'))} forgoes a market check`, rule: 'market_check_forgone:target' }),
  go_shop_solicitation_conducted: fixed('Go-shop solicitation run', 'go_shop_solicitation_conducted'),
  alternative_transaction_considered: fixed('Alternative transaction considered', 'alternative_transaction_considered'),
  market_check_considered: fixed('Market check considered', 'market_check_considered'),
  consortium_permission_conveyed: (c) => {
    const o = c.attrs.permission_outcome;
    if (o === 'granted') return { text: 'Consortium permission granted', rule: 'consortium_permission_conveyed:permission_outcome' };
    if (o === 'denied') return { text: 'Consortium permission refused', rule: 'consortium_permission_conveyed:permission_outcome' };
    if (o === 'conditional') return { text: 'Consortium permission granted, conditionally', rule: 'consortium_permission_conveyed:permission_outcome' };
    return null;
  },

  /* F10 — interruption, termination & resumption */
  discussions_paused: (c) => discussionsEvent(c, 'pause', 'discussions_paused'),
  discussions_terminated: (c) => discussionsEvent(c, 'end', 'discussions_terminated'),
  discussions_resumed: (c) => discussionsEvent(c, 'resume', 'discussions_resumed'),
  party_withdrew_from_process: (c) => {
    const who = c.actorName() || c.bidderName();
    return who
      ? { text: `${who} walks away`, rule: 'party_withdrew_from_process:actor' }
      : { text: 'Party withdraws from the process', rule: 'party_withdrew_from_process:default' };
  },

  /* F11 — leaks & public */
  media_report_published: (c) =>
    c.attrs.report_kind === 'deal_rumor'
      ? { text: 'Deal rumour reported in the press', rule: 'media_report_published:report_kind' }
      : c.attrs.report_kind === 'process_detail'
        ? { text: 'Process details reported in the press', rule: 'media_report_published:report_kind' }
        : { text: 'Press report published', rule: 'media_report_published:default' },
  public_statement_issued: (c) => {
    const subj = c.attrs.statement_subject ? STATEMENT_SUBJECT_PHRASE[c.attrs.statement_subject] : undefined;
    if (subj) return { text: `Public statement on ${subj}`, rule: 'public_statement_issued:statement_subject' };
    if (subj === undefined && c.attrs.statement_subject) {
      return { text: `Public statement on ${lower(humanize(c.attrs.statement_subject))}`, rule: 'public_statement_issued:statement_subject' };
    }
    return { text: 'Public statement issued', rule: 'public_statement_issued:default' };
  },
  unaffected_price_established: fixed('Unaffected price set', 'unaffected_price_established'),
  catalyst_event_occurred: (c) => {
    const k = c.attrs.catalyst_kind ? CATALYST_LABEL[c.attrs.catalyst_kind] || lower(humanize(c.attrs.catalyst_kind)) : null;
    return k ? { text: sentence(k), rule: 'catalyst_event_occurred:catalyst_kind' } : null;
  },

  /* F12 — documentation, execution & announcement */
  draft_exchanged: draftExchanged,
  document_executed: documentExecuted,
  transaction_announced: fixed('Deal announced', 'transaction_announced'),

  /* F13 — post-signing */
  merger_agreement_amended: fixed('Merger Agreement amended', 'merger_agreement_amended'),
  superior_proposal_determined: (c) => ({
    text: `${sentence(c.boardLabel('board'))} determines a superior proposal`,
    rule: 'superior_proposal_determined:target',
  }),
  superior_proposal_notice_given: (c) => {
    const other = c.counterpartyName();
    return other
      ? { text: `Superior-proposal notice given to ${other}`, rule: 'superior_proposal_notice_given:counterparty' }
      : { text: 'Superior-proposal notice given', rule: 'superior_proposal_notice_given:default' };
  },
  match_right_exercised: (c) => {
    const who = c.bidderName() || c.actorName();
    if (!who) return { text: 'Match right exercised', rule: 'match_right_exercised:default' };
    const plural = c.bidderName() ? c.bidderPlural() : false;
    return { text: `${who} ${plural ? 'exercise their' : 'exercises its'} match right`, rule: 'match_right_exercised:bidder' };
  },
  merger_agreement_terminated: fixed('Merger Agreement terminated', 'merger_agreement_terminated'),
  retrade_attempted: (c) => {
    const who = c.bidderName() || c.actorName();
    if (!who) return { text: 'Retrade attempted', rule: 'retrade_attempted:default' };
    const plural = c.bidderName() ? c.bidderPlural() : false;
    return { text: `${who} ${plural ? 'try' : 'tries'} to retrade`, rule: 'retrade_attempted:bidder' };
  },

  /* F14 — financing */
  financing_commitment_delivered: (c) => actorPhrase(c, 'delivers a financing commitment', 'financing_commitment_delivered', 'Financing commitment delivered'),
  financing_arrangement_failed: fixed('Financing falls through', 'financing_arrangement_failed'),
  financing_introduction_facilitated: (c) => actorPhrase(c, 'introduces a financing source', 'financing_introduction_facilitated', 'Financing introduction made'),
  financing_support_provided: (c) => actorPhrase(c, 'provides financing support', 'financing_support_provided', 'Financing support provided'),

  /* F15 — regulatory & litigation */
  litigation_filed: (c) => actorPhrase(c, 'files suit', 'litigation_filed', 'Litigation filed'),
  litigation_threatened: (c) => actorPhrase(c, 'threatens litigation', 'litigation_threatened', 'Litigation threatened'),
  regulatory_filing_made: (c) => actorPhrase(c, 'makes a regulatory filing', 'regulatory_filing_made', 'Regulatory filing made'),
  regulatory_clearance_received: fixed('Regulatory clearance received', 'regulatory_clearance_received'),
  regulatory_request_issued: fixed('Regulator issues a request', 'regulatory_request_issued'),
  regulatory_resolution_agreed: fixed('Regulatory resolution agreed', 'regulatory_resolution_agreed'),

  /* F16 — shareholders, activists & interests */
  activist_position_disclosed: (c) => actorPhrase(c, 'discloses an activist stake', 'activist_position_disclosed', 'Activist stake disclosed'),
  proxy_contest_threatened: (c) => actorPhrase(c, 'threatens a proxy contest', 'proxy_contest_threatened', 'Proxy contest threatened'),
  shareholder_consent_delivered: fixed('Shareholder consent delivered', 'shareholder_consent_delivered'),
  interest_disclosed: (c) => interestDisclosure(c, 'discloses', 'interest_disclosed'),
  interest_cleared_or_recused: (c) => interestDisclosure(c, 'cleared of', 'interest_cleared_or_recused'),
  shareholder_engagement_conducted: (c) => actorPhrase(c, 'engages shareholders', 'shareholder_engagement_conducted', 'Shareholders engaged'),
};

/**
 * Family-level defaults. Reached only when the type rule declined (its fields
 * were absent) — they name the acting party where the ledger records exactly
 * one, which is still strictly more informative than the bare display label.
 * F7 is deliberately absent: "Board met" already names its own actor, and v5
 * records the bidder under discussion as role='actor' on board rows.
 */
const FAMILY_DEFAULTS = {
  F1: (c, label) => withActor(c, label, 'family:F1'),
  F2: (c, label) => withActor(c, label, 'family:F2'),
  F3: (c, label) => withActor(c, label, 'family:F3'),
  F4: (c, label) => withActor(c, label, 'family:F4'),
  F6: (c, label) => withActor(c, label, 'family:F6'),
  F8: (c, label) => withAdvisor(c, label, 'family:F8'),
  F9: (c, label) => withActor(c, label, 'family:F9'),
  F10: (c, label) => withActor(c, label, 'family:F10'),
  F12: (c, label) => withActor(c, label, 'family:F12'),
  F13: (c, label) => withActor(c, label, 'family:F13'),
  F14: (c, label) => withActor(c, label, 'family:F14'),
  F15: (c, label) => withActor(c, label, 'family:F15'),
  F16: (c, label) => withActor(c, label, 'family:F16'),
};

function withActor(c, label, rule) {
  const who = c.actorName();
  return who && label ? { text: `${who} — ${label}`, rule } : null;
}

function withAdvisor(c, label, rule) {
  const names = joinNames(c.advisorNames());
  return names && label ? { text: `${names} — ${label}`, rule } : null;
}

/* ------------------------------------------------------------------- entry */

/**
 * Build one event title from typed fields only.
 *
 * @param {object} input
 * @param {string} input.actionType        actions.action_type
 * @param {string|null} [input.family]     action_types.family (e.g. 'F12')
 * @param {string|null} [input.displayLabel] action_types.display_label (the floor)
 * @param {string|null} [input.agreementType] actions.agreement_type
 * @param {string|null} [input.documentStage] actions.document_stage
 * @param {string|null} [input.channel]    actions.channel
 * @param {string|null} [input.valence]    actions.valence
 * @param {string|null} [input.cause]      actions.cause
 * @param {object} [input.attrs]           actions.attrs (jsonb)
 * @param {Array<{name: string, role: string, side: string|null,
 *   actorType: string|null, cardinality?: number}>} [input.participants]
 * @param {string|null} [input.targetName] deals_local.pm_target
 * @returns {{title: string, rule: string}}
 */
function buildEventTitle(input) {
  const c = makeContext(input);
  const label = c.displayLabel || humanize(c.actionType) || 'Event';

  const typeRule = TYPE_RULES[c.actionType];
  if (typeRule) {
    let out = null;
    try {
      out = typeRule(c);
    } catch (_) {
      out = null;
    }
    if (out && out.text) return { title: out.text, rule: out.rule };
  }

  const familyRule = c.family ? FAMILY_DEFAULTS[c.family] : null;
  if (familyRule) {
    const out = familyRule(c, label);
    if (out && out.text) return { title: out.text, rule: out.rule };
  }

  return { title: label, rule: 'display_label' };
}

module.exports = {
  buildEventTitle,
  TYPE_RULES,
  FAMILY_DEFAULTS,
  AGREEMENT_LABEL,
  TERM_LABEL,
  joinNames,
  humanize,
  shortName,
  titleVoiceName,
};
