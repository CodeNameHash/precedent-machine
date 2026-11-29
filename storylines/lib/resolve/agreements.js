// R3 — agreement lineages (docs/architecture/DATA-MODEL-V2.md §4.2 R3, D3).
// Groups documentation mentions by (agreement_type, counterparty thread),
// orders by resolved date -> version_seq, classifies version_kind from span
// language. Pure; optional LLM assist for version_kind only (§6), guarded to
// the enum and skipped to the review queue on null.
//
// Re-typing resilience (user review 2026-07-09): documentation events will be
// generalized later (draft_shared / comments_shared / document_agreed). Both
// classifiers therefore key off SPAN LANGUAGE first; event_type is only a
// fallback hint, so the re-typing does not break lineage assembly.

const DRAFT_RE =
  /\b(?:initial |first |revised |updated )?draft\b|\bmark-?up\b|\bexecution version/i;
const NDA_RE = /confidentiality agreement|non-?disclosure agreement|clean team agreement|\bNDA\b/i;
const EXCL_RE = /exclusivity (?:agreement|letter|period|extension)/i;
const PROCESS_LETTER_RE = /process letter/i;
const CVR_RE = /\bCVR agreement\b|contingent value rights? agreement/i;
const MERGER_AGMT_RE = /merger agreement|definitive (?:transaction )?agreement|transaction agreement/i;
const VOTING_RE = /voting (?:and support )?agreement|support agreement/i;
const DISCLOSURE_LETTER_RE = /(?:relationship )?disclosure letter/i;
const FINANCING_RE = /financing commitment|commitment letter|debt financing agreement/i;

// Event-type fallback hints (used only when span language is inconclusive).
// v0.4.0 documentation verbs (draft_shared/comments_shared/document_agreed)
// carry their own agreement_type from extraction; the old v0.3.0 document
// types are KEPT for back-compat and map as before.
const TYPE_HINTS = {
  nda_signed: 'nda',
  financial_advisor_disclosure_letter_delivered: 'disclosure_letter',
  exclusivity_granted: 'exclusivity',
  exclusivity_extended: 'exclusivity',
  contingent_financing_signed: 'financing_commitment',
  agreement_signed: 'merger_agreement',
};
const DOCUMENTATION_TYPES = new Set(['draft_shared', 'comments_shared', 'document_agreed']);

// Event types whose narration IS the executed/effective document.
const EXECUTED_TYPES = new Set([
  'agreement_signed',
  'document_agreed', // v0.4.0 generic execution verb
  'nda_signed',
  'exclusivity_granted',
  'exclusivity_extended', // an executed extension amends the exclusivity lineage
  'contingent_financing_signed',
  'financial_advisor_disclosure_letter_delivered',
  'related_party_agreement_disclosed',
]);

const VERSION_KIND_RES = [
  { kind: 'execution', re: /execution version|\bexecuted\b|entered into|was signed|executed and delivered/i },
  { kind: 'initial_draft', re: /\b(?:initial|first) draft\b/i },
  { kind: 'markup', re: /\bmark-?up\b|\bmarkup\b/i },
  { kind: 'revised_draft', re: /\brevised (?:draft|merger agreement|agreement)\b|\bupdated draft\b/i },
];

/** agreement_type from span language alone, or null. */
function agreementTypeFromSpan(span) {
  if (VOTING_RE.test(span)) return 'voting_support';
  if (DISCLOSURE_LETTER_RE.test(span)) return 'disclosure_letter';
  if (NDA_RE.test(span) && !MERGER_AGMT_RE.test(span)) return 'nda';
  if (EXCL_RE.test(span) && !MERGER_AGMT_RE.test(span)) return 'exclusivity';
  if (CVR_RE.test(span) && !MERGER_AGMT_RE.test(span)) return 'cvr_agreement';
  if (FINANCING_RE.test(span) && !MERGER_AGMT_RE.test(span)) return 'financing_commitment';
  if (MERGER_AGMT_RE.test(span)) return 'merger_agreement';
  if (PROCESS_LETTER_RE.test(span)) return 'process_letter';
  return null;
}

/** agreement_type for a documentation mention, or null when not a document. */
function agreementTypeOf(m) {
  const span = m.verbatim_span || '';
  const t = m.event_type;
  // v0.4.0 documentation verbs: the extractor's agreement_type (guarded at
  // parse time to the enum) wins; span language remains the fallback.
  if (DOCUMENTATION_TYPES.has(t)) {
    return m.agreement_type || agreementTypeFromSpan(span) || 'other';
  }
  const isDocumentType = t in TYPE_HINTS || t === 'related_party_agreement_disclosed';
  const isDraftExchange = DRAFT_RE.test(span);
  const isProcessLetter =
    PROCESS_LETTER_RE.test(span) && /\b(?:sent|delivered|distributed|circulated)\b/i.test(span);
  if (!isDocumentType && !isDraftExchange && !isProcessLetter) return null;

  const fromSpan = agreementTypeFromSpan(span);
  if (t === 'related_party_agreement_disclosed') {
    // Only the voting/support-agreement subset is a document lineage.
    return fromSpan === 'voting_support' ? 'voting_support' : null;
  }
  if (fromSpan) return fromSpan;
  if (t in TYPE_HINTS) return TYPE_HINTS[t];
  return null; // a bare "draft" with no agreement named is not a lineage entry
}

/** version_kind from span language; 'unknown' when no cue (review queue). */
function classifyVersionKind(m, assist) {
  const span = m.verbatim_span || '';
  for (const { kind, re } of VERSION_KIND_RES) {
    if (re.test(span)) return kind;
  }
  if (EXECUTED_TYPES.has(m.event_type)) return 'execution';
  if (m.event_type === 'comments_shared') return 'markup'; // v0.4.0 verb IS the cue
  // draft_shared with no span cue stays 'unknown' — initial vs revised is not
  // guessable from the verb alone (§5.6: review queue, never a guess).
  if (assist && assist.versionKind) {
    const kind = assist.versionKind(m);
    if (['initial_draft', 'markup', 'revised_draft', 'execution'].includes(kind)) return kind;
  }
  return 'unknown';
}

function firstBidderActor(m) {
  const bidder = (m.actors || []).find((a) => a.role === 'bidder');
  return bidder ? bidder.actor_id : null;
}

/** Sender/recipient for a draft exchange: the counsel the span names first sends. */
function draftSides(m) {
  const span = m.verbatim_span || '';
  const counsel = (m.actors || []).filter((a) => /_legal_counsel|_specialty_counsel/.test(a.role));
  if (counsel.length < 2) {
    return { sent_by: counsel[0] ? counsel[0].actor_id : null, received_by: null };
  }
  const positions = counsel
    .map((a) => ({ a, idx: span.indexOf(String(a.name || '').split(/[\s,]+/)[0]) }))
    .filter((x) => x.idx >= 0)
    .sort((x, y) => x.idx - y.idx);
  if (positions.length >= 2) {
    return { sent_by: positions[0].a.actor_id, received_by: positions[1].a.actor_id };
  }
  return { sent_by: counsel[0].actor_id, received_by: counsel[1].actor_id };
}

/**
 * Build agreement lineages for one deal.
 * @param {{mentions: object[], occurrenceOf: Map, assist?: object}} input
 *   occurrenceOf: mention id -> occurrence (from R1/R2) for resolved dates.
 * @returns {{agreements: object[], flags: object[]}}
 *   agreement: {agreement_type, counterparty_actor_id, versions: [{version_kind,
 *   version_seq, occurred_on, date_kind, sent_by_actor_id, received_by_actor_id,
 *   source_mention_id}]}
 */
function resolveAgreements({ mentions, occurrenceOf, assist }) {
  const flags = [];
  const groups = new Map();
  for (const m of mentions) {
    const type = agreementTypeOf(m);
    if (!type) continue;
    const counterparty = firstBidderActor(m);
    const key = `${type}|${counterparty || 'none'}`;
    if (!groups.has(key)) {
      groups.set(key, { agreement_type: type, counterparty_actor_id: counterparty, entries: [] });
    }
    const occ = occurrenceOf.get(m.id) || null;
    const kind = classifyVersionKind(m, assist);
    if (kind === 'unknown') {
      flags.push({
        flag: 'unclassified_version_kind',
        mention_id: m.id,
        note: `no version-kind cue in span for ${type} entry`,
      });
    }
    const sides = draftSides(m);
    groups.get(key).entries.push({
      mention: m,
      version_kind: kind,
      occurred_on:
        occ && (occ.date_kind === 'stated' || occ.date_kind === 'contained')
          ? occ.date_start
          : null,
      date_kind: occ ? occ.date_kind : 'unresolved',
      sort_date: occ && occ.date_start ? occ.date_start : null,
      sent_by_actor_id: sides.sent_by,
      received_by_actor_id: sides.received_by,
    });
  }

  const agreements = [];
  for (const group of groups.values()) {
    group.entries.sort((a, b) => {
      if (a.sort_date && b.sort_date && a.sort_date !== b.sort_date) {
        return a.sort_date < b.sort_date ? -1 : 1;
      }
      if (a.sort_date && !b.sort_date) return -1;
      if (!a.sort_date && b.sort_date) return 1;
      return (
        (a.mention.filing_seq || 0) - (b.mention.filing_seq || 0) ||
        a.mention.char_start - b.mention.char_start
      );
    });
    agreements.push({
      agreement_type: group.agreement_type,
      counterparty_actor_id: group.counterparty_actor_id,
      versions: group.entries.map((e, i) => ({
        version_kind: e.version_kind,
        version_seq: i + 1,
        occurred_on: e.occurred_on,
        date_kind: e.date_kind,
        sent_by_actor_id: e.sent_by_actor_id,
        received_by_actor_id: e.received_by_actor_id,
        source_mention_id: e.mention.id,
      })),
    });
  }
  return { agreements, flags };
}

module.exports = { resolveAgreements, agreementTypeOf, classifyVersionKind, DRAFT_RE };
